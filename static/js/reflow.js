/* MuSheefacT — 換行工具：move measures between neighbouring .mst melody lines (pure: text in → {text} | {error}).
   A "line" here = one melody row plus everything attached to it: w:/w1: lyrics, wt:, v2:…v9: (+ v2w:), tab:, rh:/lh:/bass:,
   strum:/arp:. Moving a measure moves the same measure of every measure-aligned row (v2…, tab, rh, lh, bass) and the lyric
   syllables its notes sing (found through the parser's src positions). The note / lyric sequence of the song never changes —
   every result is re-parsed and compared with the original before it is returned.
   Operations (ln = 0-based text row of the melody line, as line.src):
     pullUp(text, ln)      ⤴ first measure of the next line → end of this line
     pushDown(text, ln)    ⤵ last measure of this line → start of the next line (a new line when this is the section's last)
     joinUp(text, ln)      ⤒ this whole line → end of the previous line
     splitAt(text, ln, mi) ✂ a new line starts at measure mi
   opts.fits(song, line) → {ok, scale, squeeze, min, view} (render.js MstRender._.lineFits) refuses results that the
   renderer would have to split; opts.viewName is used in that message. */
(function (global) {
  'use strict';
  const P = global.MstParser;
  const LOCK_HEAD_RE = /^(✓|✔|ok|done|確認|已確認)((?:[\s,]+\d+)*)(?=[\s,]|$)[\s,]*/i;
  const ALIGNED_NAME = { tab: 'tab:（六線譜）', rh: 'rh:（右手）', lh: 'lh:（左手）', bass: 'bass:（低音）' };
  const nameOf = k => ALIGNED_NAME[k] || (k + ':（第 ' + k.slice(1) + ' 聲部）');
  const VIEW_NAME = { staff: '五線譜', jianpu: '簡譜', chords: '和弦譜', arp: '分散和弦譜', tab: 'TAB', piano: '鋼琴譜', pianofull: '鋼琴大譜表', bass: '低音譜' };

  /* ---------------- bars at a seam ---------------- */
  /** the bar text between two measures → [end of the left line, start of the right line] */
  function splitBar(t) {
    t = (t || '').trim();
    if (!t) return ['', ''];
    const parts = t.split(/\s+/);
    if (parts.length > 1) return [parts[0], parts.slice(1).join(' ')]; // `|] |:`
    if (t === '|:') return ['|', '|:'];
    if (t === ':|:') return [':|', '|:'];
    return [t, '|'];
  }
  /** end bar of a line + start bar of the next → the one bar written between them when they become one line */
  function joinBars(L, R) {
    L = (L || '').trim(); R = (R || '').trim();
    if (!R || R === '|') return L || '|';
    if (!L) return R;
    if (L === '|' && R === '|:') return '|:';
    if (L === ':|' && R === '|:') return ':|:';
    return L + ' ' + R;
  }
  /** concatenate text pieces: one space where neither side has whitespace. Lyrics: none inside a hyphenated word
   *  (`Ho-` + `ly`) or between Chinese characters (a measure often starts mid-phrase: `靜靜` + `地開`) */
  const HAN_END = /[\u3400-\u9fff\uf900-\ufaff]$/, PUNCT_END = /[\u3000-\u303f\uff00-\uffef]$/, CJK_START = /^[\u3400-\u9fff\uf900-\ufaff]/;
  function cat(parts, lyric, tight) {
    let s = '';
    for (const p of parts) {
      if (!p) continue;
      if (s && !/\s$/.test(s) && !/^\s/.test(p) && !(lyric && ((/[A-Za-z]-$/.test(s) && /^[A-Za-z]/.test(p)) || (tight && CJK_START.test(p) && ((tight.han && HAN_END.test(s)) || (tight.punct && PUNCT_END.test(s))))))) s += ' ';
      s += p;
    }
    return s;
  }

  /* ---------------- row models ---------------- */
  function bodyEndOf(raw) { const sc = P.splitComment(raw); return (sc.comment ? sc.body : raw).replace(/\s+$/, '').length; }
  /** a measure-aligned row (melody, v2…, rh/lh/bass, tab): label + bars[0](open) c0 bars[1] c1 … close + tail */
  function alignedRow(rows, obj) {
    const raw = rows[obj.src], end = bodyEndOf(raw), ms = obj.measures || [];
    const col0 = obj.col0 || 0;
    const r = { ln: obj.src, label: raw.slice(0, col0), cs: [], bars: [], close: '', tail: raw.slice(end), hadOpen: false };
    if (!ms.length) return r;
    r.bars.push(raw.slice(col0, ms[0].src.a).trim());
    ms.forEach((m, i) => { if (i) r.bars.push(raw.slice(ms[i - 1].src.b, m.src.a).trim()); r.cs.push(raw.slice(m.src.a, m.src.b)); });
    r.close = raw.slice(ms[ms.length - 1].src.b, end).trim();
    r.hadOpen = !!r.bars[0];
    return r;
  }
  function composeAligned(r) {
    const seq = [];
    r.cs.forEach((c, i) => { seq.push(r.bars[i]); seq.push(c); });
    seq.push(r.close);
    return (r.label + cat(seq)).replace(/\s+$/, '') + r.tail;
  }
  /** cut an aligned row before measure i; keepOpen = write a plain `|` at the start of the right part */
  function cutAligned(r, i, keepOpen) {
    const n = r.cs.length;
    const empty = { label: r.label, cs: [], bars: [], close: '', tail: '' };
    if (i <= 0) return [Object.assign({}, empty, { tail: r.tail }), Object.assign({}, r, { tail: '' })];
    if (i >= n) return [r, empty];
    const [L, R] = splitBar(r.bars[i]);
    const left = { label: r.label, cs: r.cs.slice(0, i), bars: r.bars.slice(0, i), close: L, tail: r.tail };
    const right = { label: r.label, cs: r.cs.slice(i), bars: [R === '|' && !keepOpen ? '' : R].concat(r.bars.slice(i + 1)), close: r.close, tail: '' };
    return [left, right];
  }
  function joinAligned(X, Y) {
    if (!Y || !Y.cs.length) return X;
    if (!X.cs.length) return Object.assign({}, Y, { label: X.label, tail: X.tail });
    return { label: X.label, cs: X.cs.concat(Y.cs), bars: X.bars.concat([joinBars(X.close, Y.bars[0])], Y.bars.slice(1)), close: Y.close, tail: X.tail };
  }

  /** how this lyric row writes Chinese: characters together (`清晨的風`, han) rather than spaced (`清 晨 的 風`);
   *  full-width punctuation followed directly by the next word (`老虎，兩隻`, punct) rather than by a space */
  const HAN = '㐀-鿿豈-﫿', FWP = '　-〿＀-￯';
  function tightRow(body) {
    const count = re => (body.match(new RegExp(re, 'g')) || []).length;
    return {
      han: count('[' + HAN + '](?=[' + HAN + '])') > count('[' + HAN + '][ \\t]+(?=[' + HAN + '])'),
      punct: count('[' + FWP + '](?=[' + HAN + '])') > count('[' + FWP + '][ \\t]+(?=[' + HAN + '])'),
    };
  }
  const singableEmpty =(n, vi) => n.kind === 'note' && !n.tiedFrom && !n.slurCont && !(n.lyric && n.lyric[vi] && n.lyric[vi].src);
  /** a lyric row split into per-measure pieces (raw text, so spacing inside a measure is kept) + missing syllables per measure */
  function lyricRow(rows, owner, verse, vi) {
    const raw = rows[verse.src], end = bodyEndOf(raw);
    const ms = owner.measures, n = ms.length;
    const first = ms.map(m => {
      let best = -1;
      m.notes.forEach(nn => { const l = nn.lyric && nn.lyric[vi]; if (!l || !l.src) return; const k = verse.syl.findIndex(s => s.a === l.src.a); if (k >= 0 && (best < 0 || k < best)) best = k; });
      return best;
    });
    const cuts = new Array(n + 1); cuts[n] = end;
    for (let k = n - 1; k >= 0; k--) cuts[k] = first[k] >= 0 ? verse.syl[first[k]].a : cuts[k + 1];
    cuts[0] = Math.min(verse.base, cuts[0]);
    return {
      ln: verse.src, label: raw.slice(0, verse.base), tail: raw.slice(end),
      parts: ms.map((m, k) => raw.slice(cuts[k], cuts[k + 1])),
      missing: ms.map(m => m.notes.filter(nn => singableEmpty(nn, vi)).length),
      seams: ms.map(() => false), // true = this piece came from another row than the piece before it
      tights: ms.map(() => tightRow(raw.slice(verse.base, end))),
    };
  }
  /** r.padded = how many `_` were written: only where a measure's notes have no syllable in this verse AND a later
   *  measure of the same composed row has words (without them those words would slide onto the wordless notes) */
  function composeLyric(r) {
    r.padded = 0;
    const padAt = new Set();
    const pieces = r.parts.map((p, k) => {
      if (!r.missing[k] || !r.parts.slice(k + 1).some(q => q.trim())) return p;
      r.padded += r.missing[k]; padAt.add(k);
      return cat([p.replace(/\s+$/, ''), Array(r.missing[k]).fill('_').join(' ')]) + ' '; // the row ran out of words here: keep later words on their notes
    });
    // pieces of one original row are raw slices (its spacing is kept); where two rows meet — or a `_` was added — cat()
    // puts one space (a raw `d` + `_ _` would otherwise read as the single word `d_`)
    let out = '', seam = false, lastTight = { han: true, punct: true };
    pieces.forEach((p, k) => { if (k && (r.seams[k] || padAt.has(k))) seam = true; if (!p) return; out = seam ? cat([out, p], true, { han: lastTight.han && r.tights[k].han, punct: lastTight.punct && r.tights[k].punct }) : out + p; seam = false; lastTight = r.tights[k]; });
    return (r.label + out).replace(/\s+$/, '') + r.tail;
  }
  function cutLyric(r, i) {
    return [{ ln: r.ln, label: r.label, tail: r.tail, parts: r.parts.slice(0, i), missing: r.missing.slice(0, i), seams: r.seams.slice(0, i), tights: r.tights.slice(0, i) },
      { ln: null, label: r.label, tail: '', parts: r.parts.slice(i), missing: r.missing.slice(i), seams: r.seams.slice(i), tights: r.tights.slice(i) }];
  }
  function joinLyric(X, Y) { return { ln: X.ln, label: X.label, tail: X.tail, parts: X.parts.concat(Y.parts), missing: X.missing.concat(Y.missing), seams: X.seams.concat(Y.seams.map((v, i) => v || i === 0)), tights: X.tights.concat(Y.tights) }; }

  /** everything that belongs to one melody line */
  function blockOf(rows, line) {
    const b = { line, mel: alignedRow(rows, line), aligned: {}, verses: [], vverses: {}, wt: [], pats: [], order: [] };
    const add = (ln, kind, key, vi) => b.order.push({ ln, kind, key, vi });
    add(line.src, 'mel');
    const voices = line.voices || {};
    Object.keys(voices).forEach(vk => {
      const v = voices[vk]; b.aligned[vk] = alignedRow(rows, v); add(v.src, 'aligned', vk);
      b.vverses[vk] = (v.lyrics || []).map((vv, vi) => { add(vv.src, 'vverse', vk, vi); return lyricRow(rows, v, vv, vi); });
    });
    ['rh', 'lh', 'bass'].forEach(k => { if (line[k] && line[k].measures) { b.aligned[k] = alignedRow(rows, line[k]); add(line[k].src, 'aligned', k); } });
    if (line.tab) { b.aligned.tab = alignedRow(rows, line.tab); add(line.tab.src, 'aligned', 'tab'); }
    b.verses = (line.lyrics || []).map((v, vi) => { add(v.src, 'verse', null, vi); return lyricRow(rows, line, v, vi); });
    (line.translations || []).forEach(t => { b.wt.push(t); add(t.src, 'wt'); });
    ['strum', 'arp'].forEach(k => { if (line[k + 'Src'] != null) { b.pats.push({ k, ln: line[k + 'Src'], v: line[k] }); add(line[k + 'Src'], 'pat', k); } });
    b.order.sort((x, y) => x.ln - y.ln);
    b.end = b.order[b.order.length - 1].ln;
    b.n = line.measures.length;
    return b;
  }
  const alignedKeys = b => Object.keys(b.aligned).filter(k => b.aligned[k].cs.length).sort();

  /* ---------------- locks (# ✓ 1 3) ---------------- */
  function commentOf(tail) { const sc = P.splitComment(tail || ''); return sc.comment; }
  function lockNums(line) { return line.lockedMeasures ? line.lockedMeasures.slice() : []; }
  /** tail of a melody row with its lock list replaced by nums ([] = no lock); other comment text is kept */
  function tailWithLocks(tail, nums) {
    const c = commentOf(tail);
    let rest = '';
    if (c) {
      if (c.uncertain) { if (!nums.length) return tail; return null; } // `# ? …` and a lock cannot share one comment
      const m = LOCK_HEAD_RE.exec(c.text || ''); rest = m ? c.text.slice(m[0].length).trim() : (c.text || '').trim();
    }
    const lock = nums.length ? '✓ ' + nums.sort((a, b) => a - b).join(' ') : '';
    const body = [lock, rest].filter(Boolean).join('  ');
    if (!body) return '';
    const pad = c ? (/^\s*/.exec(tail)[0] || '   ') : '   ';
    return pad + '# ' + body;
  }
  /** merge the comment of a row that disappears into the row that stays → {tail, extra: standalone comment line or null} */
  function mergeTails(aTail, bTail) {
    const a = commentOf(aTail), b = commentOf(bTail);
    if (!b || !(b.text || b.uncertain)) return { tail: aTail, extra: null };
    const bLine = '# ' + (b.uncertain ? '? ' : '') + b.text;
    if (!a) return { tail: '   ' + bLine, extra: null };
    if (a.uncertain && b.uncertain) return { tail: aTail.replace(/\s+$/, '') + '；' + b.text, extra: null };
    return { tail: aTail, extra: bLine };
  }
  function stripLock(tail) {
    const c = commentOf(tail); if (!c || c.uncertain) return tail;
    const m = LOCK_HEAD_RE.exec(c.text || ''); if (!m) return tail;
    const rest = c.text.slice(m[0].length).trim();
    return rest ? '   # ' + rest : '';
  }

  /* ---------------- song helpers ---------------- */
  function locate(song, ln) {
    for (const sec of song.sections) { const i = sec.lines.findIndex(l => l.type === 'melody' && l.src === ln); if (i >= 0) return { sec, i, line: sec.lines[i] }; }
    return null;
  }
  const secLabel = sec => (sec && sec.name ? '［' + sec.name + '］' : '另一個段落');
  function nextSection(song, sec) { const i = song.sections.indexOf(sec); return song.sections[i + 1] || null; }
  function prevSection(song, sec) { const i = song.sections.indexOf(sec); return i > 0 ? song.sections[i - 1] : null; }
  function kindOfLine(l) { return l.type === 'chordlyric' ? '和弦歌詞行' : l.type === 'text' ? '說明文字' : l.type === 'ref' ? '段落引用（>>）' : l.type === 'raw' ? l.name + ': 行' : l.standalone ? '沒有旋律的聲部行' : '旋律行'; }
  /** why this line cannot take part at all */
  function lineProblem(line, what) {
    if (!line || line.type !== 'melody' || line.standalone) return (what || '這一行') + '不是旋律行（' + kindOfLine(line || { type: 'text' }) + '），只有旋律行能換行';
    if (line.locked) return (what || '這一行') + '已確認鎖定（# ✓），先解鎖再換行';
    return null;
  }
  /** syllables of a verse beyond its last note, as the parser found them (verse.extra) → 『天 上』 */
  const extraWords = v => '『' + v.extra.map(s => s.text || (s.ext ? '-' : '_')).join(' ') + '』';
  function extraProblem(b, what) {
    for (let vi = 0; vi < b.line.lyrics.length; vi++) {
      const v = b.line.lyrics[vi];
      if (v.extra && v.extra.length) return `${what}（文字第 ${v.src + 1} 行）第 ${vi + 1} 段歌詞多了 ${v.extra.length} 個字：${extraWords(v)}——這行的音符唱不到這些字。先把歌詞修好（刪掉、移到下一行，或用「↹ 跨行重排」）再搬`;
    }
    for (const vk of Object.keys(b.line.voices || {})) for (const v of b.line.voices[vk].lyrics || []) if (v.extra && v.extra.length) return `${what}（文字第 ${v.src + 1} 行）${vk}w: 的歌詞多了 ${v.extra.length} 個字：${extraWords(v)}，先修好再搬`;
    return null;
  }
  /** can lines A (above) and B (below) be joined / trade measures? */
  function compat(A, B) {
    let p = extraProblem(A, '上一行') || extraProblem(B, '下一行'); if (p) return p;
    if (A.verses.length !== B.verses.length) return `兩行的歌詞段數不同（上一行 ${A.verses.length} 段、下一行 ${B.verses.length} 段），搬過去字會對不上`;
    const ka = alignedKeys(A), kb = alignedKeys(B);
    const only = ka.filter(k => !kb.includes(k)).map(k => '上一行有 ' + nameOf(k)).concat(kb.filter(k => !ka.includes(k)).map(k => '下一行有 ' + nameOf(k)));
    if (only.length) return `兩行的聲部不一樣（${only.join('、')}），搬了會對不齊`;
    for (const k of ka) {
      if (A.aligned[k].cs.length !== A.n) return `上一行的 ${nameOf(k)} 只有 ${A.aligned[k].cs.length} 小節（旋律 ${A.n} 小節），接上去會對不齊`;
      const va = (A.vverses[k] || []).length, vb = (B.vverses[k] || []).length;
      if (va !== vb) return `兩行的 ${k}w: 歌詞段數不同，搬過去字會對不上`;
    }
    return null;
  }

  /* ---------------- core: re-cut the measures of A (+ B) at idx ---------------- */
  /** A, B: blocks (B null = A alone, the right part becomes a new line). Returns {text, map(oldLn)→newLn, newLn of the right line} */
  function recut(rows, A, B, idx) {
    const rep = {}, del = new Set(), insAfter = {}, insBefore = {};
    const push = (m, ln, t) => { (m[ln] = m[ln] || []).push(t); };
    const notes = [];
    // melody
    const melAll = B ? joinAligned(A.mel, B.mel) : A.mel;
    const [melL, melR] = cutAligned(melAll, idx, B ? B.mel.hadOpen : A.mel.hadOpen);
    // locks
    const nums = lockNums(A.line).concat(B ? lockNums(B.line).map(k => k + A.n) : []);
    const numsL = nums.filter(k => k <= idx), numsR = nums.filter(k => k > idx).map(k => k - idx);
    const lockChanged = JSON.stringify(numsL) !== JSON.stringify(lockNums(A.line)) || (B && JSON.stringify(numsR) !== JSON.stringify(lockNums(B.line))) || (!B && numsR.length);
    if (lockChanged) {
      notes.push('已一併更新 # ✓ 鎖定的小節編號');
      const tL = tailWithLocks(melL.tail, numsL); if (tL == null) return { error: '這行有 # ? 標記，已確認的小節搬不過來；先處理那個標記再搬' };
      melL.tail = tL;
      if (melR.cs.length) {
        const base = B ? B.mel.tail : '';
        const tR = tailWithLocks(base, numsR); if (tR == null) return { error: '下一行有 # ? 標記，已確認的小節搬不過去；先處理那個標記再搬' };
        melR.tail = tR;
      }
    } else if (B) melR.tail = B.mel.tail;
    rep[A.mel.ln] = composeAligned(melL);
    const rightRows = []; // rows of a new line (B == null), in A's row order
    const emptyRight = !melR.cs.length;
    if (B) {
      if (emptyRight) {
        B.order.forEach(o => del.add(o.ln));
        // comment rows written above the line that goes away (`# ? …` marks the next line) now belong to the joined line
        for (let ln = A.end + 1; ln < B.mel.ln; ln++) if (/^\s*#/.test(rows[ln])) { del.add(ln); push(insBefore, A.mel.ln, rows[ln].trim()); }
        const t = mergeTails(rep[A.mel.ln].slice(bodyEndOf(rep[A.mel.ln])), stripLock(B.mel.tail));
        rep[A.mel.ln] = rep[A.mel.ln].slice(0, bodyEndOf(rep[A.mel.ln])) + t.tail;
        if (t.extra) push(insBefore, A.mel.ln, t.extra);
      } else rep[B.mel.ln] = composeAligned(melR);
    }
    // aligned rows (v2…, rh, lh, bass, tab); a row that was already empty is left alone
    const keys = new Set(Object.keys(A.aligned).concat(B ? Object.keys(B.aligned) : []));
    const newRowText = {};
    const setTail = (ln, bTail) => { const t = mergeTails(rep[ln].slice(bodyEndOf(rep[ln])), bTail); rep[ln] = rep[ln].slice(0, bodyEndOf(rep[ln])) + t.tail; if (t.extra) push(insBefore, A.mel.ln, t.extra); };
    keys.forEach(k => {
      const ra = A.aligned[k] && A.aligned[k].cs.length ? A.aligned[k] : null;
      const rb = B && B.aligned[k] && B.aligned[k].cs.length ? B.aligned[k] : null;
      if (!ra && !rb) return;
      let L, R;
      if (ra && rb) [L, R] = cutAligned(joinAligned(ra, rb), idx, rb.hadOpen);
      else if (ra) [L, R] = cutAligned(ra, idx, ra.hadOpen);
      else [L, R] = cutAligned(rb, 0, rb.hadOpen); // only B has it (compat refuses that unless …): B keeps it
      if (ra) {
        if (L.cs.length) rep[ra.ln] = composeAligned(Object.assign(L, { tail: ra.tail }));
        else { del.add(ra.ln); (A.vverses[k] || []).forEach(v => del.add(v.ln)); }
      }
      if (rb) {
        if (emptyRight) { if (ra && rep[ra.ln] !== undefined) setTail(ra.ln, rb.tail); }
        else if (R.cs.length) rep[rb.ln] = composeAligned(Object.assign(R, { tail: rb.tail }));
        else { del.add(rb.ln); (B.vverses[k] || []).forEach(v => del.add(v.ln)); }
      } else if (!B && R.cs.length) newRowText[k] = composeAligned(R);
    });
    // lyrics (melody verses, then voice verses)
    const doVerses = (la, lb, newKey, what) => {
      la.forEach((ra, vi) => {
        const rb = lb ? lb[vi] : null;
        const all = rb ? joinLyric(ra, rb) : ra;
        const [L, R] = cutLyric(all, idx);
        let pads = 0;
        if (rep[ra.ln] === undefined && !del.has(ra.ln)) { rep[ra.ln] = composeLyric(L); pads += L.padded; }
        if (rb) {
          if (emptyRight) { if (rep[ra.ln] !== undefined) setTail(ra.ln, rb.tail); }
          else if (!del.has(rb.ln)) { rep[rb.ln] = composeLyric(Object.assign(R, { label: rb.label, tail: rb.tail })); pads += R.padded; }
        } else if (!B) { newRowText[newKey(vi)] = composeLyric(R); pads += R.padded; }
        if (pads) notes.push(`${what(vi)}在接縫補了 ${pads} 個「_」（這段的字在那幾個音之前就唱完了，補空位讓後面的字留在原來的音上）`);
      });
    };
    doVerses(A.verses, B ? B.verses : null, vi => 'verse' + vi, vi => `第 ${vi + 1} 段歌詞`);
    Object.keys(A.vverses).forEach(vk => doVerses(A.vverses[vk], B ? B.vverses[vk] : null, vi => 'vverse:' + vk + ':' + vi, () => vk + 'w: 歌詞'));
    if (B && emptyRight) {
      // wt: translations are joined line by line; strum:/arp: of the line that goes away must be the same (checked by the caller)
      B.wt.forEach((t, i) => {
        const a = A.wt[i];
        if (a) { const raw = rep[a.src] !== undefined ? rep[a.src] : rows[a.src]; const e = bodyEndOf(raw); rep[a.src] = raw.slice(0, e) + (t.text ? ' ' + t.text.trim() : '') + raw.slice(e); }
        else push(insAfter, A.wt.length ? A.wt[A.wt.length - 1].src : A.end, rows[t.src]);
      });
      if (B.wt.length && A.wt.length) notes.push('翻譯行（wt:）接在一起了');
    }
    if (!B && !emptyRight) {
      // the new line: A's rows in A's order (wt: stays with the first half, strum:/arp: are copied)
      rightRows.push(composeAligned(melR));
      A.order.forEach(o => {
        if (o.kind === 'aligned' && newRowText[o.key] != null) rightRows.push(newRowText[o.key]);
        else if (o.kind === 'verse') rightRows.push(newRowText['verse' + o.vi]);
        else if (o.kind === 'vverse' && newRowText[o.key] != null) rightRows.push(newRowText['vverse:' + o.key + ':' + o.vi]);
        else if (o.kind === 'pat') rightRows.push(o.key + ': ' + A.pats.find(p => p.k === o.key).v);
      });
      insAfter[A.end] = (insAfter[A.end] || []).concat(rightRows);
    }
    // assemble
    const out = [], map = {};
    rows.forEach((r, ln) => {
      (insBefore[ln] || []).forEach(t => out.push(t));
      if (!del.has(ln)) { map[ln] = out.length; out.push(rep[ln] !== undefined ? rep[ln] : r); }
      (insAfter[ln] || []).forEach(t => out.push(t));
    });
    const newLineLn = !B && !emptyRight ? map[A.end] + 1 : null;
    return { text: out.join('\n'), map, newLineLn, notes };
  }

  /* ---------------- sanity check: same notes, same words ---------------- */
  /** the music of the song with the line breaks taken out: main melody (measures, chords, notes, syllables) and each part */
  function signature(song) {
    const main = [], parts = {};
    const sig = n => [n.kind, n.degree, n.acc, n.oct, n.ticks, n.tie ? 1 : 0, n.tiedFrom ? 1 : 0, n.slurStart ? 1 : 0, n.slurEnd ? 1 : 0, Array.from(n.lyric || [], l => (l && l.text) || '').join('/').replace(/\/+$/, '')].join(',');
    const part = k => (parts[k] = parts[k] || []);
    song.sections.forEach((sec, si) => sec.lines.forEach(l => {
      if (l.type !== 'melody') return;
      const BE = { ':|': '}', ':|:': '}', '||': '||', '|]': '|]' };
      l.measures.forEach(m => { main.push(si + (m.barStart === '|:' ? '{' : '') + '|' + (m.volta || '') + '|' + (BE[m.barEnd] || '') + '|' +(m.chords || []).map(c => c.name + '@' + c.tick).join(' ')); m.notes.forEach(n => main.push(sig(n))); });
      Object.keys(l.voices || {}).forEach(vk => l.voices[vk].measures.forEach(m => { part(vk).push('|'); m.notes.forEach(n => part(vk).push(sig(n))); }));
      ['rh', 'lh', 'bass', 'tab'].forEach(k => { if (l[k] && l[k].measures) l[k].measures.forEach(m => part(k).push(m.notes.length + ':' + m.ticks)); });
    }));
    return { main: main.join('\n'), parts };
  }
  function sameMusic(a, b) {
    const sa = signature(a), sb = signature(b);
    if (sa.main !== sb.main) return false;
    const keys = new Set(Object.keys(sa.parts).concat(Object.keys(sb.parts)));
    for (const k of keys) if ((sa.parts[k] || []).join('\n') !== (sb.parts[k] || []).join('\n')) return false;
    return overflowSig(a) === overflowSig(b);
  }
  /** lyric overflow state: every syllable that no note sings (verse.extra), in song order — a move must not create,
   *  drop or change any (lines with overflow are refused before, so this stays equal unless something went wrong) */
  function overflowSig(song) {
    const out = [];
    song.sections.forEach(sec => sec.lines.forEach(l => {
      if (l.type !== 'melody') return;
      const vs = (l.lyrics || []).concat(...Object.keys(l.voices || {}).map(k => l.voices[k].lyrics || []));
      vs.forEach(v => { if (v.extra && v.extra.length) out.push(v.extra.map(s => s.text).join(' ')); });
    }));
    return out.join('|');
  }
  /** parser warnings that appear after the move and were not there before (numbers and line positions ignored):
   *  e.g. two incomplete measures that were allowed at a line's edges (pickups) and are now in the middle of a line */
  function newWarning(a, b) {
    const norm = w => String(w.msg || '').replace(/\d+(\.\d+)?/g, '#');
    const cnt = new Map();
    (a.warnings || []).forEach(w => cnt.set(norm(w), (cnt.get(norm(w)) || 0) + 1));
    for (const w of b.warnings || []) { const k = norm(w); const c = cnt.get(k) || 0; if (!c) return w; cnt.set(k, c - 1); }
    return null;
  }

  /* ---------------- public operations ---------------- */
  /** opts (all optional): fits(song, line, k?) → render's lineFits at engraving scale k (default: the current one);
   *  level {name} = the current 密度 (for messages); denser [{value, name, k}] = the denser 密度 choices, least dense first.
   *  → {text, sel, message, notes, grown}                  fits now
   *  → {offer: {value, name, k}, why, grown}               does not fit now, fits at that denser level (nothing applied:
   *                                                        the caller sets the density, then runs the op again with it)
   *  → {error}                                            refused (the reason has the numbers) */
  const STAFFISH = { staff: 1, piano: 1, pianofull: 1, bass: 1 };
  function finish(text, res, song, opts, grownLn, sel, msg) {
    if (res.error) return res;
    const song2 = P.parse(res.text);
    if (!sameMusic(song, song2)) return { error: '內部檢查失敗：搬完後音符或歌詞對不上，已取消（請回報這份譜）' };
    const nw = newWarning(song, song2);
    if (nw) return { error: `搬完後會多一個提醒：「${nw.msg}」（不完整的小節只能放在行頭或行尾）；已取消` };
    const grown = grownLn != null ? grownLn : null;
    if (grown != null && opts && opts.fits) {
      const loc = locate(song2, grown);
      if (loc) {
        const f = opts.fits(song2, loc.line);
        if (f && !f.ok) return densityAnswer(song2, loc.line, f, opts, grown);
      }
    }
    return { text: res.text, sel, message: msg, notes: res.notes || [], grown };
  }
  function densityAnswer(song2, line, f, opts, grown) {
    const n = line.measures.length, view = VIEW_NAME[f.view] || f.view || '目前的譜';
    const staffish = !!STAFFISH[f.view];
    const denser = staffish ? (opts.denser || []) : [];
    const cur = opts.level && opts.level.name ? '「' + opts.level.name + '」' : '目前的密度';
    const latin = f.word && /[A-Za-z]{2,}/.test(f.word.text) ? '英文歌詞較寬，' : '';
    for (const lv of denser) {
      const g = opts.fits(song2, line, lv.k);
      if (g && g.ok) return { offer: { value: lv.value, name: lv.name, k: lv.k }, grown, why: `${latin}${cur}放不下 ${n} 小節（最少要 ${f.need}px，一行只有 ${f.avail}px）；「${lv.name}」可以` };
    }
    const last = denser.length ? denser[denser.length - 1] : null;
    const fd = last ? opts.fits(song2, line, last.k) : f;
    const where = !staffish ? `${view}的寬度不受「密度」影響` : last ? `即使「${last.name}」也排不下` : opts.denser ? `${cur}已經是最緊的密度，還是排不下` : `${cur}排不下`;
    let detail = '';
    if (fd.widest) detail = `最寬的是第 ${fd.widest.mi + 1} 小節，至少 ${fd.widest.w}px`;
    if (fd.word && fd.word.w >= 40) detail += `${detail ? '；' : ''}最寬的字「${fd.word.text}」要 ${fd.word.w}px`;
    return { error: `這 ${n} 小節的音符和歌詞最少需要 ${fd.need}px，一行只有 ${fd.avail}px，${where}${detail ? '（' + detail + '）' : ''}。少放一小節${staffish ? '' : '，或換成五線譜再調密度'}。` };
  }
  function prep(text, ln) {
    const song = P.parse(text);
    const rows = text.replace(/\r/g, '').split('\n');
    const loc = locate(song, ln);
    return { song, rows, loc };
  }
  /** a section header must start its own line (.mst), so the layout tools never move a measure across one; the display
   *  option 每行 → 縮成一頁 draws sections on the same system without changing the text */
  const CROSS_SECTION = '段落開頭要另起一行，不能和上一段接在同一行；要整首擠在一起，請用「每行 → 縮成一頁」（不改文字）';
  function neighbour(song, loc, dir) {
    const j = loc.i + dir, l = loc.sec.lines[j];
    if (!l) {
      const s2 = dir > 0 ? nextSection(song, loc.sec) : prevSection(song, loc.sec);
      return { error: dir > 0 ? (s2 ? `下一行在${secLabel(s2)}。${CROSS_SECTION}` : '這是最後一行，下面沒有小節了') : (s2 ? `上一行在${secLabel(s2)}。${CROSS_SECTION}` : '這是第一行，上面沒有行可以併'), section: !!s2 };
    }
    const p = lineProblem(l, dir > 0 ? '下一行' : '上一行'); if (p) return { error: p };
    return { line: l };
  }
  function patsDiffer(A, B) {
    const pa = A.pats.map(p => p.k + '=' + p.v).sort().join(';'), pb = B.pats.map(p => p.k + '=' + p.v).sort().join(';');
    return pa !== pb && B.pats.length ? '兩行的伴奏型（strum:／arp:）不同，併成一行會少掉一個；先改成一樣再併' : null;
  }

  /** Lines with a different number of lyric verses (e.g. 2 verses before a repeat, 1 after): give the line with fewer
   *  verses extra verse rows of `_` (no word) for each of its sung notes, run the move, then drop the rows that are still
   *  only `_`. Every note keeps exactly the words it had — checked again against the original below. */
  function singableCount(line) { let c = 0; line.measures.forEach(m => m.notes.forEach(n => { if (n.kind === 'note' && !n.tiedFrom && !n.slurCont && !n.isExt) c++; })); return c; }
  function versesRetry(p, op, text, ln, rows, A, B, opts) {
    if (opts && opts._padded || String(p).indexOf('兩行的歌詞段數不同') !== 0) return { error: p };
    if (Object.keys(A.vverses).length || Object.keys(B.vverses).length) return { error: p }; // second-voice lyrics: keep it strict
    const T = A.verses.length < B.verses.length ? A : B, need = Math.abs(A.verses.length - B.verses.length);
    const k = singableCount(T.line);
    const pad = 'w: ' + (k ? Array(k).fill('_').join(' ') : '_');
    const at = (T.verses.length ? T.verses[T.verses.length - 1].ln : T.line.src) + 1; // insert after its last lyric row
    const rows2 = rows.slice(); for (let i = 0; i < need; i++) rows2.splice(at, 0, pad);
    const ln2 = ln >= at ? ln + need : ln;
    const r = op(rows2.join('\n'), ln2, Object.assign({}, opts || {}, { _padded: true }));
    if (r.error || r.offer && !r.text) return r;
    // drop the helper rows that stayed all `_` (only rows we added: count the all-`_` rows the original already had)
    const isPad = row => /^\s*w\d*:\s*(_\s*)+$/.test(row);
    const had = rows.filter(isPad).length;
    const out = r.text.replace(/\r/g, '').split('\n');
    let extra = out.filter(isPad).length - had;
    const removed = [];
    for (let i = out.length - 1; i >= 0 && extra > 0; i--) if (isPad(out[i])) { removed.push(i); out.splice(i, 1); extra--; }
    const text2 = out.join('\n');
    if (!sameMusic(P.parse(text), P.parse(text2))) return { error: '內部檢查失敗：補齊歌詞段數後音符或歌詞對不上，已取消（請回報這份譜）' };
    const shift = l => l - removed.filter(i => i < l).length;
    const sel = r.sel ? Object.assign({}, r.sel, { ln: shift(r.sel.ln) }) : r.sel;
    const notes = (r.notes || []).filter(x => !/補了 \d+ 個「_」/.test(x));
    notes.push(`兩行的歌詞段數不同（${A.verses.length} 段／${B.verses.length} 段）：沒有字的音維持不唱，每個音的字都沒變`);
    return Object.assign({}, r, { text: text2, sel, notes });
  }
  /** ⤴ first measure of the next line → end of this line (the next line's only measure = the whole line joins) */
  function pullUp(text, ln, opts) {
    const { song, rows, loc } = prep(text, ln);
    if (!loc) return { error: '找不到這一行' };
    let p = lineProblem(loc.line); if (p) return { error: p };
    const nb = neighbour(song, loc, 1); if (nb.error) return nb;
    const A = blockOf(rows, loc.line), B = blockOf(rows, nb.line);
    p = compat(A, B); if (p) return versesRetry(p, pullUp, text, ln, rows, A, B, opts);
    if (B.n === 1) { p = patsDiffer(A, B); if (p) return { error: p }; }
    const res = recut(rows, A, B, A.n + 1);
    if (res.error) return res;
    return finish(text, res, song, opts, res.map[ln], { ln: res.map[ln], mi: A.n }, B.n === 1 ? '下一行只有一小節：整行接上來了' : '已拉上來一小節');
  }
  /** ⤵ last measure of this line → start of the next line; a new line when there is no next line in this section */
  function pushDown(text, ln, opts) {
    const { song, rows, loc } = prep(text, ln);
    if (!loc) return { error: '找不到這一行' };
    let p = lineProblem(loc.line); if (p) return { error: p };
    const A = blockOf(rows, loc.line);
    if (!A.n) return { error: '這一行沒有小節' };
    const l2 = loc.sec.lines[loc.i + 1];
    if (!l2) {
      if (A.n === 1) return { error: '這行只有一小節，下面也沒有同段落的行可以推' };
      return splitAt(text, ln, A.n - 1, opts, '已推到新的一行');
    }
    const nb = neighbour(song, loc, 1); if (nb.error) return nb;
    const B = blockOf(rows, nb.line);
    p = compat(A, B); if (p) return versesRetry(p, pushDown, text, ln, rows, A, B, opts);
    if (A.n === 1) {
      p = patsDiffer(A, B); if (p) return { error: p };
      const res = recut(rows, A, B, A.n + B.n);
      if (res.error) return res;
      return finish(text, res, song, opts, res.map[ln], { ln: res.map[ln], mi: 0 }, '這行只有一小節：和下一行併成一行了');
    }
    const res = recut(rows, A, B, A.n - 1);
    if (res.error) return res;
    return finish(text, res, song, opts, res.map[B.line.src], { ln: res.map[B.line.src], mi: 0 }, '已推到下一行');
  }
  /** ⤒ this whole line → end of the previous line */
  function joinUp(text, ln, opts) {
    const { song, rows, loc } = prep(text, ln);
    if (!loc) return { error: '找不到這一行' };
    let p = lineProblem(loc.line); if (p) return { error: p };
    const nb = neighbour(song, loc, -1); if (nb.error) return nb;
    const A = blockOf(rows, nb.line), B = blockOf(rows, loc.line);
    p = compat(A, B); if (p) return versesRetry(p, joinUp, text, ln, rows, A, B, opts);
    p = patsDiffer(A, B); if (p) return { error: p };
    const res = recut(rows, A, B, A.n + B.n);
    if (res.error) return res;
    return finish(text, res, song, opts, res.map[A.line.src], { ln: res.map[A.line.src], mi: A.n }, '已併到上一行');
  }
  /** ✂ a new line starts at measure mi */
  function splitAt(text, ln, mi, opts, msg) {
    const { song, rows, loc } = prep(text, ln);
    if (!loc) return { error: '找不到這一行' };
    const p = lineProblem(loc.line); if (p) return { error: p };
    const A = blockOf(rows, loc.line);
    if (!(mi > 0)) return { error: '已經是這一行的第一小節' };
    if (mi >= A.n) return { error: '這一行沒有那麼多小節' };
    const ep = extraProblem(A, '這一行'); if (ep) return { error: ep };
    const res = recut(rows, A, null, mi);
    if (res.error) return res;
    const notes = res.notes.slice();
    if (A.wt.length) notes.push('翻譯行（wt:）留在上半行');
    return finish(text, Object.assign(res, { notes }), song, opts, null, { ln: res.newLineLn, mi: 0 }, msg || '已從這裡換行');
  }
  /** which buttons make sense for this line (for the UI; the operations themselves still check everything) */
  function canDo(song, ln) {
    const loc = locate(song, ln); if (!loc || lineProblem(loc.line)) return { pull: false, push: false, join: false };
    const nx = loc.sec.lines[loc.i + 1], pv = loc.sec.lines[loc.i - 1];
    const mel = l => l && l.type === 'melody' && !l.standalone;
    // crossPull / crossJoin: the neighbour is a melody line in the next / previous section → the button explains (CROSS_SECTION)
    const si = song.sections.indexOf(loc.sec), ns = song.sections[si + 1], ps = song.sections[si - 1];
    const crossPull = !nx && !!ns && mel(ns.lines[0]), crossJoin = !pv && !!ps && mel(ps.lines[ps.lines.length - 1]);
    return { pull: mel(nx), push: loc.line.measures.length > 1 || mel(nx), join: mel(pv), crossPull, crossJoin };
  }

  global.MstReflow = { pullUp, pushDown, joinUp, splitAt, canDo, CROSS_SECTION, _: { splitBar, joinBars, cat, tailWithLocks, mergeTails, sameMusic, overflowSig } };
})(typeof window !== 'undefined' ? window : globalThis);
