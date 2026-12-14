/* MuSheefacT — 段落標題：add / rename / move / remove a section header ([Verse]) from the score (pure: text in →
   {text, sel, message} | {error}). A section header starts its own line (.mst), so adding one in the middle of a
   melody line first splits that line there (MstReflow.splitAt: lyrics, v2…, tab:, rh:/lh:/bass:, lock numbers follow).
   Moving = taking the header row out and putting the same row (name, ×N, @attrs) in at the new measure.
   Safety: every result is re-parsed and its music compared with the original — the notes, ties, chords, bars and every
   note's lyrics (in song order, section boundaries ignored) and, when MstPractice is loaded, the played timeline
   (repeats, ×N, >> references, @key / @time all count). A change that would make the song sound different is refused.
   Positions: ln = 0-based text row of a melody line (line.src), mi = measure index in that line; secLn = header row. */
(function (global) {
  'use strict';
  const P = global.MstParser, T = global.MstTheory;

  const rowsOf = text => String(text).replace(/\r/g, '').split('\n');
  /** a name the header syntax keeps as typed: no brackets / bars / comment marks / line breaks, no trailing ×N or @attr */
  function cleanName(name) {
    let s = String(name == null ? '' : name).replace(/[[\]|#\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.split(' ').filter(t => !/^@/.test(t)).join(' ');
    return s.replace(/\s+[xX×]\s*\d+$/, '').trim();
  }
  /** the header row with its name replaced; ×N and @attrs stay as written */
  function renameRow(row, name) {
    const m = /^(\s*)\[([^[\]]+)\](.*)$/.exec(row);
    if (!m) return null;
    const toks = m[2].trim().split(/\s+/);
    const attrs = toks.filter(t => /^@[A-Za-z][\w-]*=/.test(t));
    const rest = toks.filter(t => !/^@[A-Za-z][\w-]*=/.test(t)).join(' ');
    const rm = /\s+([xX×]\s*\d+)$/.exec(rest);
    return `${m[1]}[${[name + (rm ? ' ' + rm[1].replace(/\s+/g, '') : '')].concat(attrs).join(' ')}]${m[3]}`;
  }
  function locate(song, ln) {
    for (const sec of song.sections) { const i = sec.lines.findIndex(l => l.src === ln); if (i >= 0) return { sec, line: sec.lines[i], i }; }
    return null;
  }
  function sectionAt(song, secLn) { return song.sections.find(s => s.src === secLn) || null; }

  /* ---------------- the music must not change ---------------- */
  function noteSig(n) {
    return [n.kind, n.degree, n.acc, n.oct, n.ticks, n.tie ? 1 : 0, n.tiedFrom ? 1 : 0, n.slurStart ? 1 : 0, n.slurEnd ? 1 : 0,
      Array.from(n.lyric || [], l => (l && l.text) || '').join('/').replace(/\/+$/, '')].join(',');
  }
  const BAR_END = { ':|': '}', ':|:': '}', '||': '||', '|]': '|]' };
  /** notes, chords, bars and lyrics of every melody line in song order — section boundaries ignored */
  function scoreSig(song) {
    const out = [];
    song.sections.forEach(sec => sec.lines.forEach(l => {
      if (l.type === 'chordlyric') { out.push('CL:' + (l.segments || []).map(s => (s.chord || '') + '/' + (s.text || '')).join('|')); return; }
      if (l.type !== 'melody') return;
      l.measures.forEach(m => {
        // plain bars are layout (a split line gets one at both ends); repeat / double / final bars and voltas are music
        out.push(`${m.barStart === '|:' ? '{' : ''}|${m.volta || ''}|${BAR_END[m.barEnd] || ''}|` + (m.chords || []).map(c => c.name + '@' + c.tick).join(' '));
        m.notes.forEach(n => out.push(noteSig(n)));
      });
      Object.keys(l.voices || {}).forEach(vk => l.voices[vk].measures.forEach(m => { out.push(vk + '|'); m.notes.forEach(n => out.push(vk + noteSig(n))); }));
    }));
    return out.join('\n');
  }
  /** what the player plays (repeats expanded): pitch, onset and length of every note, every chord */
  function playSig(song) {
    const PR = global.MstPractice;
    if (!PR || !PR.buildTimeline) return '';
    try {
      const tl = PR.buildTimeline(song, { repeats: true });
      return tl.played.map(pm => pm.start + ':' + pm.ticks + ':' + pm.notes.map(n => n.midi + '@' + n.tick + '/' + n.dur).join(',') + ':'
        + (pm.chords || []).map(c => (c.parsed && T ? T.chordToString(c.parsed) : '') + '@' + c.tick).join(',')).join(';');
    } catch (e) { return 'error:' + e.message; }
  }
  function check(before, afterText) {
    let after;
    try { after = P.parse(afterText); } catch (e) { return '內部檢查失敗：改完後的文字讀不回來，已取消'; }
    if (scoreSig(before) !== scoreSig(after)) return '內部檢查失敗：改完後音符或歌詞對不上，已取消（請回報這份譜）';
    if (playSig(before) !== playSig(after)) return '這樣改會讓播放出來的音樂不一樣，已取消（段落標題不能放在 |: … :| 反覆的中間；段落有 ×2、@key／@time，或被 >> 引用時也不能動）；這種情況請直接改左邊的文字';
    return null;
  }

  /* ---------------- operations ---------------- */
  /** put header row `head` so that a section starts at measure mi of melody line ln (split the line when mi > 0) */
  function insertHeader(text, ln, mi, head) {
    const song = P.parse(text);
    const loc = locate(song, ln);
    if (!loc) return { error: '找不到這一行' };
    let target = ln;
    if (mi > 0) {
      if (loc.line.type !== 'melody') return { error: '只有旋律行可以從小節中間分段' };
      if (!global.MstReflow) return { error: '換行工具沒有載入，不能從小節中間分段' };
      const r = global.MstReflow.splitAt(text, ln, mi);
      if (r.error) return { error: '這裡不能分段：' + r.error };
      text = r.text; target = r.sel.ln;
    } else if (loc.i === 0 && !loc.sec.implicit) {
      return { error: `這裡已經是段落「${loc.sec.name || '（沒有名稱）'}」的開頭`, existing: loc.sec.src };
    }
    const rows = rowsOf(text);
    let at = target;
    // comment rows written right above a line that now starts a section go with it (they usually describe it)
    if (mi === 0) while (at > 0 && /^\s*#/.test(rows[at - 1]) && !/^\s*\[[^[\]]+\]\s*$/.test(rows[at - 1])) at--;
    const ins = [];
    if (at > 0 && rows[at - 1].trim() !== '') ins.push('');
    ins.push(head);
    rows.splice(at, 0, ...ins);
    return { text: rows.join('\n'), headLn: at + ins.length - 1 };
  }
  /** a new section [name] starting at measure mi of line ln */
  function addSection(text, ln, mi, name) {
    name = cleanName(name);
    if (!name) return { error: '請給段落一個名稱（例：主歌、副歌、Verse）' };
    const song = P.parse(text);
    const r = insertHeader(text, ln, mi, `[${name}]`);
    if (r.error) return r;
    const bad = check(song, r.text); if (bad) return { error: bad };
    return { text: r.text, sel: { ln: r.headLn }, message: `已加入段落「${name}」` };
  }
  function renameSection(text, secLn, name) {
    name = cleanName(name);
    if (!name) return { error: '段落名稱不能是空的' };
    const rows = rowsOf(text), song = P.parse(text), sec = sectionAt(song, secLn);
    if (!sec) return { error: '找不到這個段落標題' };
    if (sec.name === name) return { error: '名稱沒有變' };
    const row = renameRow(rows[secLn], name);
    if (row == null) return { error: '這一行不是段落標題' };
    // >> references to the old name follow it
    let refs = 0;
    const others = song.sections.filter(s => s !== sec && s.name === sec.name).length;
    if (sec.name && !others) {
      song.sections.forEach(s => s.lines.forEach(l => {
        if (l.type !== 'ref' || String(l.section).toLowerCase() !== sec.name.toLowerCase()) return;
        const rr = rows[l.src].replace(/^(\s*>>\s*)(.*?)(\s+[xX×]\s*\d+)?(\s*(#.*)?)$/, (all, a, nm, rep, tail) => (nm.trim().toLowerCase() === sec.name.toLowerCase() ? a + name + (rep || '') + (tail || '') : all));
        if (rr !== rows[l.src]) { rows[l.src] = rr; refs++; }
      }));
    }
    rows[secLn] = row;
    const out = rows.join('\n');
    const bad = check(song, out); if (bad) return { error: bad };
    return { text: out, sel: { ln: secLn }, message: `段落改名為「${name}」` + (refs ? `（${refs} 個 >> 引用跟著改）` : '') };
  }
  /** take a header row out: its lines join the section before (or the song's start) */
  function removeSection(text, secLn) {
    const rows = rowsOf(text), song = P.parse(text), sec = sectionAt(song, secLn);
    if (!sec) return { error: '找不到這個段落標題' };
    const cut = takeOut(rows, secLn);
    const out = cut.rows.join('\n');
    const bad = check(song, out); if (bad) return { error: bad };
    return { text: out, sel: null, message: `已拿掉段落標題「${sec.name}」，內容接到前一段` };
  }
  function takeOut(rows, secLn) {
    rows = rows.slice();
    rows.splice(secLn, 1);
    let n = 1;
    // the blank row that separated it from the section before goes too
    if (secLn > 0 && rows[secLn - 1].trim() === '') { rows.splice(secLn - 1, 1); n = 2; }
    return { rows, n };
  }
  /** move the section whose header is row secLn so that it starts at measure mi of line ln */
  function moveSection(text, secLn, ln, mi) {
    const rows = rowsOf(text), song = P.parse(text), sec = sectionAt(song, secLn);
    if (!sec) return { error: '找不到這個段落標題' };
    const first = sec.lines.find(l => l.type === 'melody' && l.measures.length);
    if (first && first.src === ln && mi === 0) return { error: '段落已經從這裡開始' };
    const head = rows[secLn];
    const cut = takeOut(rows, secLn);
    const ln2 = ln > secLn ? ln - cut.n : ln;
    const r = insertHeader(cut.rows.join('\n'), ln2, mi, head);
    if (r.error) return r;
    const bad = check(song, r.text); if (bad) return { error: bad };
    return { text: r.text, sel: { ln: r.headLn }, message: `段落「${sec.name}」移到新的位置` };
  }
  /** where a section starts: its first melody measure → {ln, mi} | null (sections that begin with chord-lyric lines …) */
  function startOf(sec) {
    const l = sec.lines.find(x => x.type === 'melody' && !x.standalone && x.measures.length);
    return l && sec.lines[0] === l ? { ln: l.src, mi: 0 } : null;
  }
  /** every melody measure of the song in order → [{ln, mi, sec}] */
  function measureList(song) {
    const out = [];
    song.sections.forEach(sec => sec.lines.forEach(l => { if (l.type === 'melody' && !l.standalone) l.measures.forEach((m, mi) => out.push({ ln: l.src, mi, sec })); }));
    return out;
  }
  /** the measure one step before / after the section's start (for ◀ ▶), or null */
  function stepTarget(song, sec, d) {
    const st = startOf(sec); if (!st) return null;
    const all = measureList(song), i = all.findIndex(x => x.ln === st.ln && x.mi === st.mi);
    if (i < 0) return null;
    const j = d < 0 ? i - 1 : i + 1;
    if (j < 0 || j >= all.length) return null;
    if (d > 0 && all[j].sec !== sec) return null; // a one-measure section cannot start later
    return { ln: all[j].ln, mi: all[j].mi };
  }

  global.MstSections = { addSection, renameSection, removeSection, moveSection, startOf, stepTarget, measureList, cleanName, _: { renameRow, scoreSig, playSig, check } };
})(typeof window !== 'undefined' ? window : globalThis);
