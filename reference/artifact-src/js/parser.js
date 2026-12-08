/* Mustisheet parser: .mst text → Song model */
(function (global) {
  'use strict';
  const T = global.MstTheory;
  const Q = 48; // ticks per quarter note
  const HEADER_KEYS = new Set(['title', 'subtitle', 'key', 'time', 'tempo', 'mood', 'composer', 'lyricist', 'arranger', 'scripture', 'copyright', 'source', 'capo', 'chord', 'lang', 'album', 'strum', 'arp', 'ccli']);
  const CJK = /[⺀-⿟　-〿㐀-䶿一-鿿豈-﫿＀-￯]/;
  const PUNCT = /^[，。、！？；：,.!?;:…「」『』()（）～~\-—–"'’”]+$/;

  /** tokens carry a/b = char range in the string (so edits can be made in the text) */
  function tokenizeMelody(s, base) {
    base = base || 0;
    const toks = [];
    let i = 0;
    const push = (tok, a, b) => { tok.a = base + a; tok.b = base + b; toks.push(tok); };
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '[') {
        const j = s.indexOf(']', i);
        if (j < 0) { push({ t: 'err', v: s.slice(i) }, i, s.length); break; }
        push({ t: 'chord', v: s.slice(i + 1, j).trim() }, i, j + 1); i = j + 1; continue;
      }
      if (ch === '<') {
        const j = s.indexOf('>', i);
        if (j < 0) { push({ t: 'err', v: s.slice(i) }, i, s.length); break; }
        push({ t: 'dir', v: s.slice(i + 1, j).trim() }, i, j + 1); i = j + 1; continue;
      }
      if (ch === '(' || ch === ')' || ch === '}') { push({ t: ch }, i, i + 1); i++; continue; }
      if (ch === '{') {
        const m = /^\{\s*(\d+)(?::(\d+))?/.exec(s.slice(i));
        if (m) { push({ t: '{', num: +m[1], den: m[2] ? +m[2] : null }, i, i + m[0].length); i += m[0].length; continue; }
        push({ t: 'err', v: '{' }, i, i + 1); i++; continue;
      }
      if (ch === '|' || ch === ':') {
        const m = /^(:\|:|:\||\|:|\|\||\|\]|\|)/.exec(s.slice(i));
        if (m) { push({ t: 'bar', v: m[1] }, i, i + m[1].length); i += m[1].length; continue; }
      }
      let j = i;
      while (j < s.length && !/[\s\[\]<>(){}|]/.test(s[j])) j++;
      if (j === i) j = i + 1;
      push({ t: 'raw', v: s.slice(i, j) }, i, j); i = j;
    }
    return toks;
  }
  /** split a trailing comment off a line: `... # note` / `... # ? doubt`. `#4` (accidental) is not a comment. */
  const COMMENT_RE = /(^|\s)#(?=\s|\?|$)/;
  function splitComment(raw) {
    const m = COMMENT_RE.exec(raw);
    if (!m) return { body: raw, comment: null };
    const at = m.index + m[1].length;
    const txt = raw.slice(at + 1);
    const q = /^\s*\?\s*/.exec(txt);
    return { body: raw.slice(0, at), comment: { a: at, b: raw.length, text: (q ? txt.slice(q[0].length) : txt).trim(), uncertain: !!q } };
  }

  const NOTE_RE = /^([#b]?)([0-7])('+|,+)?(_*)(\.*)(~?)$/;
  const EXT_RE = /^-(~?)$/;
  const SLASH_RE = /^\/(_*)(\.*)(~?)$/;
  const X_RE = /^[xX](_*)(\.*)$/;

  function headTicks(underscores, dots) {
    let t = Q / Math.pow(2, underscores.length);
    if (dots.length === 1) t *= 1.5; else if (dots.length >= 2) t *= 1.75;
    return t;
  }

  function parseTime(str) {
    const m = /^(\d+)\s*\/\s*(\d+)$/.exec((str || '4/4').trim());
    if (!m) return { num: 4, den: 4 };
    return { num: +m[1], den: +m[2] };
  }

  function measureTicks(time) { return time.num * (Q * 4 / time.den); }

  /** Split a lyric line into syllables */
  /** syllables with a/b = char range in the line (base = offset of str in the line) */
  function splitLyrics(str, base) {
    base = base || 0;
    const out = [];
    const re = /\S+/g; let wm;
    while ((wm = re.exec(str))) {
      const w = wm[0], off = base + wm.index;
      if (w === '-') { out.push({ text: '', ext: true, a: off, b: off + 1 }); continue; }
      if (w === '_') { out.push({ text: '', empty: true, a: off, b: off + 1 }); continue; }
      if (w.includes('+') && w.length > 1) { out.push({ text: w.replace(/\+/g, ''), raw: w, a: off, b: off + w.length, force: w.startsWith('=') }); continue; } // 放+手 = two characters on one note
      if (w.startsWith('=') && w.length > 1) { out.push({ text: w.slice(1), raw: w, a: off, b: off + w.length, force: true }); continue; }   // =字 = sing this on a tied / slurred note too
      // hyphenated latin syllables: Ho-ly → Ho- , ly
      if (/[A-Za-z]-[A-Za-z]/.test(w) && !CJK.test(w)) {
        const parts = w.split('-'); let p0 = off;
        parts.forEach((p, i) => { const last = i === parts.length - 1; out.push({ text: last ? p : p + '-', a: p0, b: p0 + p.length + (last ? 0 : 1) }); p0 += p.length + 1; });
        continue;
      }
      if (!CJK.test(w)) { out.push({ text: w, a: off, b: off + w.length }); continue; }
      // CJK: one char = one syllable; punctuation attaches to a neighbour; latin runs stay together
      const startLen = out.length;
      let buf = '', prefix = '', bufA = 0, prefixA = -1;
      const chars = Array.from(w);
      const isOpen = c => /[(（「『“‘\[]/.test(c);
      const isPunct = c => PUNCT.test(c) || (/[　-〿＀-￯]/.test(c) && !/[０-９Ａ-Ｚａ-ｚ]/.test(c));
      let pos = off;
      const flushBuf = () => { if (buf) { out.push({ text: prefix + buf, a: prefixA >= 0 ? prefixA : bufA, b: pos }); buf = ''; prefix = ''; prefixA = -1; } };
      for (let i = 0; i < chars.length; i++) {
        const c = chars[i], cl = c.length;
        if (isOpen(c)) { flushBuf(); if (prefixA < 0) prefixA = pos; prefix += c; pos += cl; continue; }
        if (isPunct(c)) {
          if (buf) buf += c;
          else if (out.length > startLen && !prefix) { out[out.length - 1].text += c; out[out.length - 1].b = pos + cl; }
          else { if (prefixA < 0) prefixA = pos; prefix += c; }
          pos += cl; continue;
        }
        if (CJK.test(c)) { flushBuf(); out.push({ text: prefix + c, a: prefixA >= 0 ? prefixA : pos, b: pos + cl }); prefix = ''; prefixA = -1; }
        else { if (!buf) bufA = pos; buf += c; }
        pos += cl;
      }
      flushBuf();
      if (prefix) { if (out.length > startLen) { out[out.length - 1].text += prefix; out[out.length - 1].b = pos; } else out.push({ text: prefix, a: prefixA, b: pos }); }
    }
    return out;
  }

  function parseChordLyricLine(s, base) {
    base = base || 0;
    const segs = [];
    const re = /\[([^\]]*)\]/g;
    let last = 0, m, chord = null, csrc = null;
    while ((m = re.exec(s))) {
      const text = s.slice(last, m.index);
      if (text || chord !== null) segs.push({ chord, text, src: csrc, textSrc: { a: base + last, b: base + m.index } });
      chord = m[1].trim(); csrc = { a: base + m.index, b: base + re.lastIndex }; last = re.lastIndex;
    }
    const tail = s.slice(last);
    segs.push({ chord, text: tail, src: csrc, textSrc: { a: base + last, b: base + s.length } });
    // drop a leading empty segment with no chord
    if (segs.length && segs[0].chord === null && segs[0].text === '') segs.shift();
    return segs;
  }

  function parse(text) {
    const song = { meta: { chords: {}, extra: {} }, sections: [], warnings: [], notesCount: 0 };
    const lines = text.replace(/\r/g, '').split('\n');
    let section = null;
    let state = { tiePending: false, inSlur: false, slurFirst: false, lastPitchNote: null, noteId: 0, uncertain: false, curTime: { num: 4, den: 4 } };
    let lastMelody = null;

    function warn(ln, msg, extra) { song.warnings.push(Object.assign({ line: ln + 1, msg }, extra || {})); }
    function ensureSection() {
      if (!section) { section = { name: '', repeat: 1, lines: [] }; song.sections.push(section); }
      return section;
    }

    song.issues = []; // { line (0-based), text, kind: 'uncertain'|'note', a, b }
    for (let ln = 0; ln < lines.length; ln++) {
      const raw0 = lines[ln];
      if (!raw0.trim()) continue;
      const sc = splitComment(raw0);
      const raw = sc.body;
      const line = raw.trim();
      const col0 = raw.indexOf(line);
      // `# ✓` locks the whole line; `# ✓ 1 3` locks measures 1 and 3 of this line (1-based)
      const lockM = sc.comment && !sc.comment.uncertain ? /^(✓|✔|ok|done|確認|已確認)\s*([\d\s,]*)$/i.exec(sc.comment.text) : null;
      const lockedLine = !!(lockM && !lockM[2].trim());
      const lockedMeasures = lockM && lockM[2].trim() ? lockM[2].split(/[\s,]+/).filter(Boolean).map(Number) : null;
      if (sc.comment) {
        if (sc.comment.uncertain) song.issues.push({ line: ln, text: sc.comment.text || '?', kind: 'uncertain', a: sc.comment.a, b: sc.comment.b, trailing: !!line });
        if (!line) { if (sc.comment.uncertain) state.uncertain = sc.comment.text || '?'; continue; }
      }
      let m;
      // section header
      if ((m = /^\[([^\[\]]+)\]$/.exec(line)) && !/\|/.test(line)) {
        let name = m[1].trim(), repeat = 1;
        const rm = /^(.*?)\s*[xX×]\s*(\d+)$/.exec(name);
        if (rm) { name = rm[1].trim(); repeat = +rm[2]; }
        // a lone chord token like [D] is ambiguous; treat as section only if not followed by more chord lines... keep simple: section.
        section = { name, repeat, lines: [] };
        song.sections.push(section);
        lastMelody = null;
        continue;
      }
      // lyrics
      if ((m = /^(w|w\d+)\s*:\s?(.*)$/.exec(line))) {
        if (!lastMelody) { warn(ln, '歌詞行 w: 前面沒有旋律行'); continue; }
        const base = col0 + m[0].length - m[2].length;
        lastMelody.lyrics.push({ syl: splitLyrics(m[2], base), src: ln, end: col0 + line.length, base });
        if (sc.comment && sc.comment.uncertain) lastMelody.uncertain = lastMelody.uncertain || sc.comment.text || '?';
        if (lockedLine) lastMelody.locked = true;
        continue;
      }
      if ((m = /^v2w\s*:\s?(.*)$/.exec(line))) {
        if (!lastMelody || !lastMelody.v2) { warn(ln, 'v2w: 前面沒有 v2 行'); continue; }
        lastMelody.v2.lyrics.push({ syl: splitLyrics(m[1], col0 + m[0].length - m[1].length), src: ln, end: col0 + line.length });
        continue;
      }
      if ((m = /^(v2|lh)\s*:\s?(.*)$/.exec(line))) {
        if (!lastMelody) { warn(ln, m[1] + ': 前面沒有旋律行'); continue; }
        const sub = parseMelodyLine(m[2], ln, song, { tiePending: false, inSlur: false, slurFirst: false, noteId: 0, curTime: state.curTime }, warn, true, col0 + m[0].length - m[2].length);
        sub.lyrics = [];
        lastMelody[m[1]] = sub;
        continue;
      }
      // header key: value
      if ((m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)) && !/\|/.test(line) && !/^\[/.test(line)) {
        const k = m[1].toLowerCase(), v = m[2].trim();
        if (HEADER_KEYS.has(k)) {
          if (k === 'chord') {
            const cm = /^([^=]+?)\s*=\s*([xX0-9\-\s]+?)(?:\s+(.*))?$/.exec(v);
            if (cm) {
              const spec = { frets: cm[2].replace(/[\s\-]/g, '').toLowerCase() };
              (cm[3] || '').split(/\s+/).forEach(opt => {
                const om = /^(f|b|fingers|base)=(\S+)$/.exec(opt);
                if (om) { if (om[1][0] === 'f') spec.fingers = om[2].toLowerCase(); else spec.base = +om[2]; }
              });
              song.meta.chords[cm[1].trim()] = spec;
            } else warn(ln, 'chord: 格式錯誤（例 chord: Bm7 = x24232）');
          } else { song.meta[k] = v; if (k === 'time') state.curTime = parseTime(v); }
          continue;
        } else if (!song.sections.length) { song.meta.extra[k] = v; continue; }
      }
      // melody line
      if (line.includes('|')) {
        const sec = ensureSection();
        const ml = parseMelodyLine(line, ln, song, state, warn, false, col0);
        if (state.uncertain) { ml.uncertain = state.uncertain; state.uncertain = false; }
        if (sc.comment && sc.comment.uncertain) ml.uncertain = sc.comment.text || '?';
        if (lockedLine) ml.locked = true;
        if (lockedMeasures) { ml.lockedMeasures = lockedMeasures; lockedMeasures.forEach(k => { if (ml.measures[k - 1]) ml.measures[k - 1].locked = true; }); }
        if (ml.uncertain) ml.measures.forEach(mm => { mm.uncertain = ml.uncertain; });
        sec.lines.push(ml);
        lastMelody = ml;
        continue;
      }
      // chord-lyric line
      if (/\[[^\]]*\]/.test(line)) {
        const sec = ensureSection();
        const cl = { type: 'chordlyric', segments: parseChordLyricLine(line, col0), src: ln };
        if (sc.comment && sc.comment.uncertain) cl.uncertain = sc.comment.text || '?';
        if (lockedLine) cl.locked = true;
        if (state.uncertain) { cl.uncertain = state.uncertain; state.uncertain = false; }
        sec.lines.push(cl);
        lastMelody = null;
        continue;
      }
      ensureSection().lines.push({ type: 'text', text: line, src: ln });
    }

    // meta post-processing
    song.key = T.parseKey(song.meta.key || 'C');
    song.time = parseTime(song.meta.time);
    song.meta.tempo = song.meta.tempo ? parseInt(song.meta.tempo, 10) : null;
    song.meta.capo = song.meta.capo ? parseInt(song.meta.capo, 10) : 0;
    finalize(song, warn);
    return song;
  }

  function parseMelodyLine(text, ln, song, state, warn, isSub, col0) {
    const toks = tokenizeMelody(text, col0 || 0);
    const lineObj = { type: 'melody', measures: [], lyrics: [], src: ln, text, col0: col0 || 0, end: (col0 || 0) + text.length };
    let cur = newMeasure();
    let pendingChords = [];
    let tick = 0;
    let lastNote = null; // last pitched/rest note in this line (for `-`)
    let tuplet = null;   // {num, den, id}
    let tupletId = 0;

    function newMeasure() { return { notes: [], chords: [], directions: [], volta: null, barStart: null, barEnd: null, ticks: 0, time: state.curTime }; }
    function hasContent(mm) { return mm.notes.length > 0 || mm.chords.length > 0 || mm.directions.length > 0 || mm.volta; }
    function flushChords(t, noteTicks) {
      if (!pendingChords.length) return;
      const n = pendingChords.length;
      pendingChords.forEach((c, i) => {
        cur.chords.push({ name: c.v, tick: t + (n > 1 ? Math.round(i * (noteTicks || Q) / n) : 0), parsed: T.parseChord(c.v), src: { ln, a: c.a, b: c.b } });
      });
      pendingChords = [];
    }
    let barTok = null;
    function closeMeasure(barEnd) {
      // trailing chords/directions attach to the end of the measure
      if (pendingChords.length) { pendingChords.forEach(c => cur.chords.push({ name: c.v, tick: tick, parsed: T.parseChord(c.v), atEnd: true, src: { ln, a: c.a, b: c.b } })); pendingChords = []; }
      cur.src = { ln, a: cur.srcA != null ? cur.srcA : (lineObj.measures.length ? lineObj.measures[lineObj.measures.length - 1].src.b : (col0 || 0)), b: barTok ? barTok.a : (col0 || 0) + text.length, barB: barTok ? barTok.b : null };
      cur.barEnd = barEnd;
      cur.ticks = tick;
      lineObj.measures.push(cur);
      cur = newMeasure();
      tick = 0;
      lastNote = null;
    }
    function addNote(n, tk) {
      if (tk) n.src = { ln, a: tk.a, b: tk.b };
      n.tick = tick;
      n.id = ++state.noteId;
      n.ticks = n.head + (n.ext || 0) * Q;
      n.ottava = state.ottava || 0;
      if (tuplet) { n.tuplet = tuplet; n.head = n.head * tuplet.den / tuplet.num; n.ticks = n.head; }
      if (n.kind === 'note') {
        n.tiedFrom = !!state.tiePending;
        state.tiePending = false;
        if (state.inSlur) { if (state.slurFirst) { n.slurStart = true; state.slurFirst = false; } else n.slurCont = true; }
        state.lastPitchNote = n;
      } else if (n.kind === 'slash') {
        if (state.inSlur) { if (state.slurFirst) { n.slurStart = true; state.slurFirst = false; } else n.slurCont = true; }
        state.tiePending = false;
      } else {
        // rest clears tie expectation
        state.tiePending = false;
      }
      flushChords(tick, n.ticks);
      cur.notes.push(n);
      tick += n.ticks;
      lastNote = n;
      if (n.tie) state.tiePending = true;
      song.notesCount++;
    }

    for (let i = 0; i < toks.length; i++) {
      const tk = toks[i];
      if (tk.t === 'bar') {
        if (!hasContent(cur) && cur.notes.length === 0 && tick === 0 && !cur.barStart && (lineObj.measures.length === 0 || !pendingChords.length)) {
          cur.barStart = tk.v; cur.srcA = tk.b;
          if (pendingChords.length) { /* chords before the bar at line start: keep pending */ }
        } else {
          barTok = tk;
          closeMeasure(tk.v);
          barTok = null;
          cur.srcA = tk.b;
          if (tk.v === '|:' || tk.v === ':|:') cur.barStart = '|:';
        }
        continue;
      }
      if (tk.t === 'chord') { pendingChords.push(tk); continue; }
      if (tk.t === 'dir') {
        if (/^(\d\.)+$/.test(tk.v) || /^\d\.\d\.$/.test(tk.v)) { cur.volta = tk.v; continue; }
        const ov = /^8v([ab])(?:\s*(end))?$/i.exec(tk.v);
        if (ov) { state.ottava = ov[2] ? 0 : (ov[1].toLowerCase() === 'a' ? 1 : -1); continue; }
        if (/^loco$/i.test(tk.v)) { state.ottava = 0; continue; }
        const tm = /^(\d+)\s*\/\s*(\d+)$/.exec(tk.v);
        if (tm) { state.curTime = { num: +tm[1], den: +tm[2] }; cur.time = state.curTime; cur.timeChange = true; continue; }
        const nextIsBar = (i + 1 >= toks.length) || toks[i + 1].t === 'bar';
        cur.directions.push({ text: tk.v, tick, atEnd: nextIsBar });
        continue;
      }
      if (tk.t === '(') { state.inSlur = true; state.slurFirst = true; continue; }
      if (tk.t === ')') { state.inSlur = false; state.slurFirst = false; if (state.lastPitchNote) state.lastPitchNote.slurEnd = true; continue; }
      if (tk.t === '{') { tuplet = { num: tk.num, den: tk.den || (tk.num === 3 ? 2 : (tk.num === 5 || tk.num === 6 || tk.num === 7 ? 4 : 2)), id: ++tupletId }; continue; }
      if (tk.t === '}') { tuplet = null; continue; }
      if (tk.t === 'err') { warn(ln, '無法解析：' + tk.v); continue; }
      const v = tk.v;
      let m;
      if ((m = EXT_RE.exec(v))) {
        if (!lastNote) {
          // extension at measure/line start: continuation of previous note (tied)
          const base = state.lastPitchNote;
          const n = base ? { kind: 'note', degree: base.degree, acc: base.acc, oct: base.oct, head: Q, ext: 0, dots: '', underscores: 0, tie: !!m[1], isExt: true } : { kind: 'rest', head: Q, ext: 0, dots: '', underscores: 0, isExt: true };
          if (base) { base.tie = true; state.tiePending = true; }
          addNote(n, tk);
        } else {
          flushChords(tick, Q);
          lastNote.ext = (lastNote.ext || 0) + 1;
          lastNote.ticks += Q;
          lastNote.extTicks = lastNote.extTicks || [];
          lastNote.extTicks.push(tick);
          lastNote.extSrc = lastNote.extSrc || []; lastNote.extSrc.push({ a: tk.a, b: tk.b });
          if (lastNote.src) lastNote.src.bExt = tk.b;
          tick += Q;
          if (m[1]) { lastNote.tie = true; state.tiePending = true; }
        }
        continue;
      }
      if ((m = NOTE_RE.exec(v))) {
        const deg = +m[2];
        const oct = m[3] ? (m[3][0] === "'" ? m[3].length : -m[3].length) : 0;
        const n = { kind: deg === 0 ? 'rest' : 'note', degree: deg, acc: m[1] || '', oct, head: headTicks(m[4], m[5]), dots: m[5], underscores: m[4].length, ext: 0, tie: !!m[6] };
        if (deg === 0 && n.tie) n.tie = false;
        addNote(n, tk);
        continue;
      }
      if ((m = SLASH_RE.exec(v))) {
        addNote({ kind: 'slash', head: headTicks(m[1], m[2]), dots: m[2], underscores: m[1].length, ext: 0, tie: !!m[3] }, tk);
        continue;
      }
      if ((m = X_RE.exec(v))) {
        addNote({ kind: 'x', head: headTicks(m[1], m[2]), dots: m[2], underscores: m[1].length, ext: 0 }, tk);
        continue;
      }
      warn(ln, '看不懂的記號：' + v);
      lineObj.badTokens = lineObj.badTokens || []; lineObj.badTokens.push({ v, a: tk.a, b: tk.b });
    }
    if (hasContent(cur) || pendingChords.length) closeMeasure(null);
    // chord-only measures → implicit slashes
    for (const mm of lineObj.measures) {
      const mt = measureTicks(mm.time || song.time || { num: 4, den: 4 });
      if (mm.notes.length === 0 && mm.chords.length) {
        const beats = mt / Q;
        const n = mm.chords.length;
        mm.chords.forEach((c, i) => { c.tick = Math.round(i * mt / n); c.atEnd = false; });
        for (let b = 0; b < beats; b++) mm.notes.push({ kind: 'slash', head: Q, ext: 0, dots: '', underscores: 0, tick: b * Q, ticks: Q, id: ++state.noteId, implicit: true });
        mm.ticks = mt;
        mm.implicit = true;
      }
    }
    return lineObj;
  }

  function finalize(song, warn) {
    let first = true;
    let lineIdx = 0;
    song.allNotes = [];
    for (const sec of song.sections) {
      for (const line of sec.lines) {
        if (line.type !== 'melody') continue;
        line.index = lineIdx++;
        // beat check
        line.measures.forEach((mm, mi) => {
          const isLast = (mi === line.measures.length - 1);
          const tsig = mm.time || song.time;
          const mt = measureTicks(tsig);
          if (mm.ticks !== mt && !(first && mi === 0) && !isLast && mm.notes.length) {
            warn(line.src, `這行第 ${mi + 1} 小節只有 ${fmtBeats(mm.ticks)} 拍（拍號 ${tsig.num}/${tsig.den}）`, { mi });
          }
          if (mm.ticks !== mt && mm.notes.length && (isLast || (first && mi === 0))) {
            mm.irregular = true;
          }
          for (const n of mm.notes) song.allNotes.push(n);
        });
        first = false;
        assignLyrics(line, warn);
        if (line.v2) assignLyrics(line.v2, warn);
      }
    }
    song.measureTicks = measureTicks(song.time);
  }

  function fmtBeats(ticks) { const b = ticks / Q; return Number.isInteger(b) ? String(b) : b.toFixed(2).replace(/0+$/, ''); }

  function assignLyrics(line, warn) {
    line.lyrics.forEach((verse, vi) => {
      let k = 0;
      const syl = verse.syl;
      for (const mm of line.measures) {
        for (const n of mm.notes) {
          if (n.kind !== 'note') continue;
          if (n.tiedFrom || n.slurCont) { if (!(k < syl.length && syl[k].force)) continue; } // a tied note only takes a forced (=) syllable
          if (k >= syl.length) { n.lyric = n.lyric || []; continue; }
          const s = syl[k++];
          n.lyric = n.lyric || [];
          n.lyric[vi] = s.ext ? { text: '', ext: true, src: { ln: verse.src, a: s.a, b: s.b } } : (s.empty ? { text: '', empty: true, src: { ln: verse.src, a: s.a, b: s.b } } : { text: s.text, src: { ln: verse.src, a: s.a, b: s.b } });
        }
      }
      if (k < syl.length) { warn(verse.src, `歌詞比音符多 ${syl.length - k} 個字：「${syl.slice(k).map(s => s.text).join('')}」`); verse.extra = syl.slice(k); }
      verse.used = k;
    });
  }

  /** Transpose the .mst text itself (key: line and all [chords]) */
  function transposeText(text, semis) {
    const km = /^(\s*key\s*:\s*)(\S+)/m.exec(text);
    const key = T.parseKey(km ? km[2] : 'C');
    const target = T.transposeKey(key, semis);
    let out = text;
    if (km) out = out.replace(/^(\s*key\s*:\s*)(\S+)/m, '$1' + target.name);
    else out = 'key: ' + target.name + '\n' + out;
    out = out.replace(/\[([^\]\n]*)\]/g, (m, inner) => {
      const c = T.parseChord(inner);
      if (c.nc || c.unparsed || !c.root) return m;
      return '[' + T.chordToString(T.transposeChord(c, semis, target, key)) + ']';
    });
    // chord: definitions are voicings → drop names that no longer match? keep as is.
    return out;
  }

  global.MstParser = { parse, splitLyrics, tokenizeMelody, splitComment, transposeText, Q, measureTicks };
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof module !== 'undefined') module.exports = globalThis.MstParser;
