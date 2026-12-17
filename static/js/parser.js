/* MuSheefacT parser: .mst text (MST v1/v2, docs/MST-SPEC.md) → Song model (§9) */
(function (global) {
  'use strict';
  const T = global.MstTheory;
  const Q = 48; // ticks per quarter note
  // header keys of MST v1 + v2 (spec §2); unknown keys before the first section go to meta.extra
  const HEADER_KEYS = new Set(['title', 'subtitle', 'key', 'time', 'tempo', 'mood', 'composer', 'lyricist', 'arranger', 'scripture', 'copyright', 'source', 'capo', 'chord', 'lang', 'album', 'strum', 'arp', 'ccli',
    'mst', 'id', 'views', 'instrument', 'tuning', 'capo-mode', 'swing', 'transpose-display', 'tags']);
  const CJK = /[⺀-⿟　-〿㐀-䶿一-鿿豈-﫿＀-￯]/;
  const PUNCT = /^[，。、！？；：,.!?;:…「」『』()（）～~\-—–"'’”]+$/;
  const isLyricPunct = c => PUNCT.test(c) || (/[　-〿＀-￯]/.test(c) && !/[０-９Ａ-Ｚａ-ｚ]/.test(c));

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
        const g = /^\{\s*g(?=\s|$)/.exec(s.slice(i));
        if (g) { push({ t: '{g' }, i, i + g[0].length); i += g[0].length; continue; }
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
  // `# ✓` locks a line, `# ✓ 1 3` measures 1 and 3; free text may follow (`# ✓ 1  @src image=1`, `# ✓  note`).
  // [2] = measure numbers ('' = whole line), [3] = the rest. Same pattern as mst/grammar.py LOCK_RE.
  const LOCK_RE = /^(✓|✔|ok|done|確認|已確認)(?![A-Za-z_])\s*((?:\d[\d,]*(?:[\s,]+\d[\d,]*)*(?=\s|$))?)(.*)$/i;
  const COMMENT_RE = /(^|\s)#(?=\s|\?|$)/;
  function splitComment(raw) {
    const m = COMMENT_RE.exec(raw);
    if (!m) return { body: raw, comment: null };
    const at = m.index + m[1].length;
    const txt = raw.slice(at + 1);
    const q = /^\s*\?\s*/.exec(txt);
    return { body: raw.slice(0, at), comment: { a: at, b: raw.length, text: (q ? txt.slice(q[0].length) : txt).trim(), uncertain: !!q } };
  }

  // [acc][degree][octave][duration][dots][articulation ! * ^][tie ~][articulation]
  const NOTE_RE = /^([#b]?)([0-7])('+|,+)?(_*)(\.*)([!*^]*)(~?)([!*^]*)$/;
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
    if (!m || !timeValid(+m[1], +m[2])) return { num: 4, den: 4 };
    return { num: +m[1], den: +m[2] };
  }
  /** a usable time signature: at least one beat, denominator a power of two (`4/0` would divide by zero) */
  function timeValid(num, den) { return num >= 1 && den >= 1 && (den & (den - 1)) === 0; }
  /** `n/d` written with numbers timeValid rejects (parseTime falls back to 4/4) */
  function badTime(str) { const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(str || '').trim()); return !!m && !timeValid(+m[1], +m[2]); }
  const badTimeMsg = v => `拍號 ${v} 不合理（拍數至少 1、分母要是 2 的次方），當作 4/4`;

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
      // standalone punctuation (`我來 ， 了`, `love , joy`) belongs to the previous syllable
      const prev = out[out.length - 1];
      if (prev && !prev.ext && !prev.empty && Array.from(w).every(isLyricPunct) && !/[(（「『“‘\[]/.test(w)) { prev.text += w; prev.b = off + w.length; continue; }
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
    let last = 0, m, chord = null, csrc = null, opt = false;
    const seg = (text, a, b) => { const o = { chord, text, src: csrc, textSrc: { a: base + a, b: base + b } }; if (opt) o.optional = true; return o; };
    while ((m = re.exec(s))) {
      const text = s.slice(last, m.index);
      if (text || chord !== null) segs.push(seg(text, last, m.index));
      const info = chordTokenInfo(m[1].trim());
      chord = info.name; opt = info.optional; csrc = { a: base + m.index, b: base + re.lastIndex }; last = re.lastIndex;
    }
    segs.push(seg(s.slice(last), last, s.length));
    // drop a leading empty segment with no chord
    if (segs.length && segs[0].chord === null && segs[0].text === '') segs.shift();
    return segs;
  }

  /* ------------------------------------------------------------------ */
  /* v2 helpers                                                           */
  const SECTION_ATTRS = new Set(['key', 'time', 'tempo', 'strum', 'arp', 'capo', 'view', 'swing']);
  const VOICE_RE = /^(v[2-9]|rh|lh|bass)\s*:\s?(.*)$/;
  const VOICE_LYRIC_RE = /^(v[2-9])w\s*:\s?(.*)$/;
  const RAW_LINE_RE = /^(drum|uke)\s*:\s?(.*)$/;
  const DYN_RE = /^(ppp|pp|p|mp|mf|f|ff|fff|sfz|sf|fp|cresc\.?|crescendo|dim\.?|diminuendo|decresc\.?)$/i;
  const STRUCT_RE = /^(Fine|D\.S\.|D\.C\.|D\.S\. al Fine|D\.S\. al Coda|D\.C\. al Fine|D\.C\. al Coda|To Coda|Coda|Segno|To Chorus)$/i;
  const VIEW_ALIASES = { chart: 'chords', chords: 'chords', guitar: 'chords' };

  /** classify a <direction>: dynamic (incl. cresc/dim), tempo (<=80>), breath, structure, text — same kinds as mst/parser.py */
  function classifyDirection(v) {
    let m;
    if ((m = /^=\s*(\d+)$/.exec(v))) return { kind: 'tempo', bpm: +m[1] };
    if (DYN_RE.test(v)) return { kind: 'dynamic' };
    if (/^breath$/i.test(v)) return { kind: 'breath' };
    if (STRUCT_RE.test(v)) return { kind: 'structure' };
    return { kind: 'text' };
  }
  /** `@src image=1 line=2` / `@ai conf=0.7 model=x` in a comment → {origin:{…}} / {ai:{…}} */
  function commentTags(text) {
    const out = {};
    const re = /@(src|ai)\b((?:\s+[\w.-]+=\S+)*)/g; let m;
    while ((m = re.exec(text))) {
      const kv = {};
      (m[2].match(/[\w.-]+=\S+/g) || []).forEach(p => { const i = p.indexOf('='); let v = p.slice(i + 1); if (/^-?\d+$/.test(v)) v = +v; else if (/^-?\d*\.\d+$/.test(v)) v = +v; kv[p.slice(0, i)] = v; });
      out[m[1] === 'src' ? 'origin' : 'ai'] = kv;
    }
    return Object.keys(out).length ? out : null;
  }
  /** parse "[Name x2 @key=E @tempo=84]" body → {name, repeat, attrs} */
  function parseSectionHead(inner) {
    const attrs = {};
    const rest = [];
    inner.trim().split(/\s+/).forEach(tok => {
      const am = /^@([A-Za-z][\w-]*)=(.*)$/.exec(tok);
      if (am) {
        // numeric attributes are numbers, as in mst/parser.py (INT_ATTRS / FLOAT_ATTRS)
        const k = am[1].toLowerCase(), v = am[2];
        attrs[k] = (k === 'tempo' || k === 'capo') && /^-?\d+$/.test(v) ? +v : (k === 'swing' && /^-?\d*\.?\d+$/.test(v) ? +v : v);
      }
      else rest.push(tok);
    });
    let name = rest.join(' ').trim(), repeat = 1;
    const rm = /^(.*?)\s+[xX×]\s*(\d+)$/.exec(name);
    if (rm) { name = rm[1].trim(); repeat = +rm[2]; }
    return { name, repeat, attrs };
  }
  /** "[(G)]" → optional chord */
  function chordTokenInfo(v) {
    const om = /^\(\s*([^()]+?)\s*\)$/.exec(v);
    if (om && /^[A-G]|^N\.?C/i.test(om[1])) return { name: om[1], optional: true };
    return { name: v, optional: false };
  }
  const PITCH_RE = /^([#b]?)([1-7])('+|,+)?$/;
  /** stacked notes "1+3+5_" / "5,+1+3" → {pitches:[{degree,acc,oct}], under, dots, artic, tie} or null */
  function parseStacked(v) {
    if (v.indexOf('+') < 0) return null;
    const parts = v.split('+');
    if (parts.length < 2 || parts.some(p => !p)) return null;
    const last = parts[parts.length - 1];
    const lm = /^([#b]?[1-7](?:'+|,+)?)(_*)(\.*)([!*^]*)(~?)([!*^]*)$/.exec(last);
    if (!lm) return null;
    const heads = parts.slice(0, -1).concat([lm[1]]);
    const pitches = [];
    for (const h of heads) {
      const pm = PITCH_RE.exec(h); if (!pm) return null;
      pitches.push({ degree: +pm[2], acc: pm[1] || '', oct: pm[3] ? (pm[3][0] === "'" ? pm[3].length : -pm[3].length) : 0 });
    }
    return { pitches, under: lm[2], dots: lm[3], artic: lm[4] + lm[6], tie: !!lm[5] };
  }
  function articList(str) {
    const out = [];
    for (const ch of str || '') { const a = ch === '!' ? 'staccato' : ch === '*' ? 'accent' : ch === '^' ? 'fermata' : null; if (a && out.indexOf(a) < 0) out.push(a); }
    return out;
  }
  function splitList(v) { return String(v || '').split(/[,，]/).map(s => s.trim()).filter(Boolean); }

  function parse(text) {
    const song = { format: 1, meta: { chords: {}, extra: {} }, headerLines: [], sections: [], warnings: [], notesCount: 0, trivia: { comments: [], blank: [] } };
    const lines = text.replace(/\r/g, '').split('\n');
    let section = null;
    let state = { tiePending: false, inSlur: false, slurFirst: false, lastPitchNote: null, noteId: 0, uncertain: false, curTime: { num: 4, den: 4 }, headerTime: { num: 4, den: 4 }, pendingTimeChange: false };
    let lastMelody = null;
    let lastContent = null; // last melody / chord-lyric line of the current section (for line-level strum:/arp:)

    function warn(ln, msg, extra) { song.warnings.push(Object.assign({ line: ln + 1, msg }, extra || {})); }
    function ensureSection() {
      if (!section) { section = { name: '', repeat: 1, attrs: {}, lines: [], implicit: true }; song.sections.push(section); }
      return section;
    }
    /** melody-less holder for tab:/rh:/lh:/bass: lines in a section without melody (same shape as the Python parser) */
    function standalone(ln, col0) {
      const lm = { type: 'melody', standalone: true, measures: [], lyrics: [], voices: {}, src: ln, text: '', col0, end: col0 };
      ensureSection().lines.push(lm);
      lastMelody = lm; lastContent = lm;
      return lm;
    }
    function trailing(raw0, sc) {
      // raw comment text including the whitespace before it (kept for round-trip)
      if (!sc.comment) return null;
      const body = sc.body.replace(/\s+$/, '');
      return raw0.slice(body.length);
    }

    song.issues = []; // { line (0-based), text, kind: 'uncertain'|'note', a, b }
    for (let ln = 0; ln < lines.length; ln++) {
      const raw0 = lines[ln];
      if (!raw0.trim()) { song.trivia.blank.push(ln); continue; }
      const sc = splitComment(raw0);
      const raw = sc.body;
      const line = raw.trim();
      const col0 = raw.indexOf(line);
      const tail = trailing(raw0, sc);
      // `# ✓` locks the whole line; `# ✓ 1 3` locks measures 1 and 3 of this line (1-based)
      const lockM = sc.comment && !sc.comment.uncertain ? LOCK_RE.exec(sc.comment.text) : null;
      const lockedLine = !!(lockM && !lockM[2].trim());
      const lockedMeasures = lockM && lockM[2].trim() ? lockM[2].split(/[\s,]+/).filter(Boolean).map(Number) : null;
      if (sc.comment) {
        if (sc.comment.uncertain) song.issues.push({ line: ln, text: sc.comment.text || '?', kind: 'uncertain', a: sc.comment.a, b: sc.comment.b, trailing: !!line });
        const tags = commentTags(sc.comment.text || '');
        if (!line) {
          song.trivia.comments.push({ ln, text: raw0.trim() });
          if (sc.comment.uncertain) state.uncertain = sc.comment.text || '?';
          continue;
        }
        sc.tags = tags;
      }
      const decorate = (obj) => {
        if (tail) obj.comment = tail;
        if (sc.tags) Object.assign(obj, sc.tags);
        return obj;
      };
      let m;
      // section header  [Name x2 @key=E]
      if ((m = /^\[([^\[\]]+)\]$/.exec(line)) && !/\|/.test(line)) {
        const head = parseSectionHead(m[1]);
        section = decorate({ name: head.name, repeat: head.repeat, attrs: head.attrs, lines: [], src: ln });
        Object.keys(head.attrs).forEach(k => { if (!SECTION_ATTRS.has(k)) warn(ln, `段落屬性 @${k} 不認得（可用：key time tempo strum arp capo view swing）`); });
        song.sections.push(section);
        // section-local time signature; otherwise back to the header's
        if (head.attrs.time && badTime(head.attrs.time)) warn(ln, badTimeMsg(head.attrs.time));
        const newTime = head.attrs.time ? parseTime(head.attrs.time) : state.headerTime;
        if (newTime.num !== state.curTime.num || newTime.den !== state.curTime.den) state.pendingTimeChange = true;
        state.curTime = newTime;
        lastMelody = null; lastContent = null;
        continue;
      }
      // section reference  >> Chorus x2
      if ((m = /^>>\s*(.+?)\s*$/.exec(line))) {
        let name = m[1], repeat = 1;
        const rm = /^(.*?)\s+[xX×]\s*(\d+)$/.exec(name);
        if (rm) { name = rm[1].trim(); repeat = +rm[2]; }
        ensureSection().lines.push(decorate({ type: 'ref', section: name, repeat, src: ln }));
        lastMelody = null; lastContent = null;
        continue;
      }
      // lyrics
      if ((m = /^(w|w\d+)\s*:\s?(.*)$/.exec(line))) {
        if (!lastMelody) { warn(ln, '歌詞行 w: 前面沒有旋律行'); continue; }
        const base = col0 + m[0].length - m[2].length;
        lastMelody.lyrics.push(decorate({ syl: splitLyrics(m[2], base), src: ln, end: col0 + line.length, base, label: m[1] }));
        if (sc.comment && sc.comment.uncertain) lastMelody.uncertain = lastMelody.uncertain || sc.comment.text || '?';
        if (lockedLine) lastMelody.locked = true;
        continue;
      }
      // translation line (v2): not aligned to notes
      if ((m = /^wt\s*:\s?(.*)$/.exec(line))) {
        if (!lastContent) { warn(ln, 'wt: 前面沒有旋律行或和弦歌詞行'); continue; }
        (lastContent.translations = lastContent.translations || []).push(decorate({ text: m[1], src: ln }));
        continue;
      }
      // second-voice lyrics v2w: … v9w:
      if ((m = VOICE_LYRIC_RE.exec(line))) {
        const vk = m[1];
        const vl = lastMelody && lastMelody.voices && lastMelody.voices[vk];
        if (!vl) { warn(ln, `${vk}w: 前面沒有 ${vk} 行`); continue; }
        { const base = col0 + m[0].length - m[2].length; vl.lyrics.push(decorate({ syl: splitLyrics(m[2], base), src: ln, end: col0 + line.length, base, label: vk + 'w' })); }
        continue;
      }
      // explicit TAB (v2)
      if ((m = /^tab\s*:\s?(.*)$/.exec(line))) {
        const tl = decorate(parseTabLine(m[1], ln, col0 + m[0].length - m[1].length, state.curTime, warn));
        (lastMelody || standalone(ln, col0)).tab = tl;
        continue;
      }
      // voices / piano hands / bass (v2: v2..v9, rh, lh, bass)
      if ((m = VOICE_RE.exec(line))) {
        const vk = m[1];
        const sub = parseMelodyLine(m[2], ln, song, { tiePending: false, inSlur: false, slurFirst: false, noteId: 0, curTime: state.curTime }, warn, true, col0 + m[0].length - m[2].length);
        sub.lyrics = [];
        sub.name = vk;
        decorate(sub);
        if (!lastMelody) {
          if (/^v\d$/.test(vk)) { warn(ln, vk + ': 前面沒有旋律行'); continue; }
          standalone(ln, col0);
        }
        if (/^v\d$/.test(vk)) { lastMelody.voices[vk] = sub; if (vk === 'v2') lastMelody.v2 = sub; }
        else lastMelody[vk] = sub;
        continue;
      }
      // reserved raw lines (drum:, uke:) — kept, not rendered
      if ((m = RAW_LINE_RE.exec(line))) {
        ensureSection().lines.push(decorate({ type: 'raw', name: m[1], text: m[2], src: ln }));
        continue;
      }
      // line-level strum:/arp: override after a content line (v2)
      if ((m = /^(strum|arp)\s*:\s*(.*)$/.exec(line)) && song.sections.length && !/\|/.test(line)) {
        const k = m[1], v = m[2].trim();
        if (lastContent) { lastContent[k] = v; lastContent[k + 'Src'] = ln; if (tail) lastContent[k + 'Comment'] = tail; }
        else if (section) { section.attrs[k] = v; section.attrLines = section.attrLines || {}; section.attrLines[k] = { ln, comment: tail }; }
        continue;
      }
      // header key: value
      if ((m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)) && !/\|/.test(line) && !/^\[/.test(line)) {
        const k = m[1].toLowerCase(), v = m[2].trim();
        if (song.sections.length) { /* header keys only before the first section (spec §1) → text line */ }
        else if (HEADER_KEYS.has(k)) {
          const entry = { key: k, value: v, ln };
          if (tail) entry.comment = tail;
          song.headerLines.push(entry);
          if (k === 'chord') {
            const cm = /^([^=]+?)\s*=\s*([xX0-9\-\s]+?)(?:\s+(.*))?$/.exec(v);
            if (cm) {
              const spec = { frets: cm[2].replace(/[\s\-]/g, '').toLowerCase() };
              let instr = null;
              (cm[3] || '').split(/\s+/).forEach(opt => {
                const om = /^(f|b|fingers|base)=(\S+)$/.exec(opt);
                if (om) { if (om[1][0] === 'f') spec.fingers = om[2].toLowerCase(); else spec.base = +om[2]; }
                  const im = /^@(\S+)$/.exec(opt);
                if (im) instr = im[1];
              });
              entry.chord = cm[1].trim();
              if (instr) { spec.instrument = instr; const bk = '@' + instr; song.meta.chords[bk] = song.meta.chords[bk] || {}; song.meta.chords[bk][cm[1].trim()] = spec; }
              else song.meta.chords[cm[1].trim()] = spec;
            } else warn(ln, 'chord: 格式錯誤（例 chord: Bm7 = x24232）');
          } else {
            song.meta[k] = v;
            if (k === 'time') { if (badTime(v)) warn(ln, badTimeMsg(v)); state.headerTime = parseTime(v); state.curTime = state.headerTime; }
          }
          continue;
        } else if (!song.sections.length) { song.meta.extra[k] = v; song.headerLines.push(Object.assign({ key: k, value: v, ln, extra: true }, tail ? { comment: tail } : {})); continue; }
      }
      // chord-lyric line with bar hints (v2): has `|` but no note tokens
      if (line.includes('|') && isBarredChordLyric(line)) {
        const sec = ensureSection();
        const cl = decorate({ type: 'chordlyric', segments: parseChordLyricLine(line, col0), src: ln, barHints: true });
        if (sc.comment && sc.comment.uncertain) cl.uncertain = sc.comment.text || '?';
        if (lockedLine) cl.locked = true;
        if (state.uncertain) { cl.uncertain = state.uncertain; state.uncertain = false; }
        sec.lines.push(cl);
        lastMelody = null; lastContent = cl;
        continue;
      }
      // melody line
      if (line.includes('|')) {
        const sec = ensureSection();
        const ml = decorate(parseMelodyLine(line, ln, song, state, warn, false, col0));
        if (state.uncertain) { ml.uncertain = state.uncertain; state.uncertain = false; }
        if (sc.comment && sc.comment.uncertain) ml.uncertain = sc.comment.text || '?';
        if (lockedLine) ml.locked = true;
        if (lockedMeasures) { ml.lockedMeasures = lockedMeasures; lockedMeasures.forEach(k => { if (ml.measures[k - 1]) ml.measures[k - 1].locked = true; }); }
        if (ml.uncertain) ml.measures.forEach(mm => { mm.uncertain = ml.uncertain; });
        sec.lines.push(ml);
        lastMelody = ml; lastContent = ml;
        continue;
      }
      // chord-lyric line
      if (/\[[^\]]*\]/.test(line)) {
        const sec = ensureSection();
        const cl = decorate({ type: 'chordlyric', segments: parseChordLyricLine(line, col0), src: ln });
        if (sc.comment && sc.comment.uncertain) cl.uncertain = sc.comment.text || '?';
        if (lockedLine) cl.locked = true;
        if (state.uncertain) { cl.uncertain = state.uncertain; state.uncertain = false; }
        sec.lines.push(cl);
        lastMelody = null; lastContent = cl;
        continue;
      }
      ensureSection().lines.push(decorate({ type: 'text', text: line, src: ln }));
    }

    // meta post-processing
    song.format = song.meta.mst ? (parseInt(song.meta.mst, 10) || 1) : 1;
    if (song.meta.mst && (!parseInt(song.meta.mst, 10) || song.format > 2)) warn(0, `未知的格式版本 mst: ${song.meta.mst}（以 v2 規則解析）`);
    song.key = T.parseKey(song.meta.key || 'C');
    song.time = parseTime(song.meta.time);
    song.meta.tempo = song.meta.tempo ? parseInt(song.meta.tempo, 10) : null;
    song.meta.capo = song.meta.capo ? parseInt(song.meta.capo, 10) : 0;
    ['views', 'tags'].forEach(k => { if (typeof song.meta[k] === 'string') song.meta[k] = splitList(song.meta[k]); });
    if (typeof song.meta.tuning === 'string') song.meta.tuning = song.meta.tuning.trim().split(/[\s,]+/).filter(Boolean);
    if (typeof song.meta.swing === 'string') { const sv = parseFloat(song.meta.swing); if (isNaN(sv)) warn(0, 'swing 值無法解析：' + song.meta.swing); song.meta.swing = isNaN(sv) ? null : sv; }
    if (typeof song.meta['transpose-display'] === 'string') song.meta['transpose-display'] = parseInt(song.meta['transpose-display'], 10) || 0;
    song.views = (song.meta.views || []).map(v => VIEW_ALIASES[v.toLowerCase()] || v.toLowerCase());
    song.instrument = (song.meta.instrument || 'guitar').toLowerCase();
    if (song.instrument === 'uke') song.instrument = 'ukulele';
    song.tuning = song.meta.tuning && song.meta.tuning.length ? song.meta.tuning.slice() : null;
    song.capoMode = 'raise'; // one capo rule: the chords on the score are what you press, you hear key + capo
    song.swing = song.meta.swing != null ? song.meta.swing : null;
    song.tags = (song.meta.tags || []).slice();
    song.transposeDisplay = song.meta['transpose-display'] || 0;
    song.sections.forEach(sec => {
      if (sec.attrs && sec.attrs.key) sec.key = T.parseKey(sec.attrs.key);
      if (sec.attrs && sec.attrs.time) sec.time = parseTime(sec.attrs.time);
      if (sec.attrs && sec.attrs.tempo) sec.tempo = parseInt(sec.attrs.tempo, 10) || null;
      if (sec.attrs && sec.attrs.capo) sec.capo = parseInt(sec.attrs.capo, 10) || 0;
      if (sec.attrs && sec.attrs.swing) sec.swing = parseFloat(sec.attrs.swing);
      if (sec.attrs && sec.attrs.view) sec.view = VIEW_ALIASES[sec.attrs.view] || sec.attrs.view;
    });
    finalize(song, warn);
    return song;
  }

  /** v2 §5: a line with `|` but no note tokens and some lyric text is a chord-lyric line with bar hints */
  function isBarredChordLyric(line) {
    const toks = tokenizeMelody(line, 0);
    const raws = toks.filter(t => t.t === 'raw');
    if (!raws.length) return false;
    if (toks.some(t => t.t === '{' || t.t === '{g')) return false;
    return !raws.some(t => NOTE_RE.test(t.v) || EXT_RE.test(t.v) || SLASH_RE.test(t.v) || X_RE.test(t.v) || parseStacked(t.v));
  }

  function parseMelodyLine(text, ln, song, state, warn, isSub, col0) {
    const toks = tokenizeMelody(text, col0 || 0);
    const lineObj = { type: 'melody', measures: [], lyrics: [], src: ln, text, col0: col0 || 0, end: (col0 || 0) + text.length };
    if (!isSub) lineObj.voices = {};
    let cur = newMeasure();
    let pendingChords = [];
    let tick = 0;
    let lastNote = null; // last pitched/rest note in this line (for `-`)
    let tuplet = null;   // {num, den, id}
    let tupletId = 0;
    let grace = null;    // collecting {g ...} notes
    let pendingGrace = null;
    let slurOpenA = null; // column of a `(` written on this line

    function newMeasure() {
      const mm = { notes: [], chords: [], directions: [], volta: null, barStart: null, barEnd: null, ticks: 0, time: state.curTime };
      if (state.pendingTimeChange && !isSub) { mm.timeChange = true; mm.sectionTime = true; state.pendingTimeChange = false; }
      return mm;
    }
    function hasContent(mm) { return mm.notes.length > 0 || mm.chords.length > 0 || mm.directions.length > 0 || mm.volta || !!(mm.marks && mm.marks.length) || !!mm.timeSrc; }
    function chordEvent(c, t, extra) {
      const info = chordTokenInfo(c.v);
      const ev = Object.assign({ name: info.name, tick: t, parsed: T.parseChord(info.name), src: { ln, a: c.a, b: c.b } }, extra || {});
      if (info.optional) { ev.optional = true; ev.parsed.optional = true; } // renderers draw (G)
      return ev;
    }
    function flushChords(t, noteTicks) {
      if (!pendingChords.length) return;
      const n = pendingChords.length;
      pendingChords.forEach((c, i) => { cur.chords.push(chordEvent(c, t + (n > 1 ? Math.round(i * (noteTicks || Q) / n) : 0))); });
      pendingChords = [];
    }
    let barTok = null;
    function closeMeasure(barEnd) {
      // trailing chords/directions attach to the end of the measure
      if (pendingChords.length) { pendingChords.forEach(c => cur.chords.push(chordEvent(c, tick, { atEnd: true }))); pendingChords = []; }
      cur.src = { ln, a: cur.srcA != null ? cur.srcA : (lineObj.measures.length ? lineObj.measures[lineObj.measures.length - 1].src.b : (col0 || 0)), b: barTok ? barTok.a : (col0 || 0) + text.length, barB: barTok ? barTok.b : null };
      cur.barEnd = barEnd;
      cur.ticks = tick;
      lineObj.measures.push(cur);
      cur = newMeasure();
      tick = 0;
      lastNote = null;
    }
    let pendingBeam = null; // `=` / `;` suffix of the token being read
    function addNote(n, tk) {
      if (tk) n.src = { ln, a: tk.a, b: tk.b };
      if (pendingBeam) { n.beam = pendingBeam; pendingBeam = null; }
      if (grace) { // grace notes take no time; they attach to the next real note
        n.grace = true; n.tick = tick; n.ticks = 0; n.id = ++state.noteId;
        grace.push(n);
        return;
      }
      n.tick = tick;
      n.id = ++state.noteId;
      n.ticks = n.head + (n.ext || 0) * Q;
      n.ottava = state.ottava || 0;
      if (pendingGrace && pendingGrace.length) { n.grace = pendingGrace; pendingGrace = null; }
      if (tuplet) { n.tuplet = tuplet; n.head = n.head * tuplet.den / tuplet.num; n.ticks = n.head; }
      if (n.kind === 'note') {
        n.tiedFrom = !!state.tiePending;
        state.tiePending = false;
        if (state.inSlur) { if (state.slurFirst) { n.slurStart = true; state.slurFirst = false; if (slurOpenA == null) n.slurOpenPrev = true; } else n.slurCont = true; }
        state.lastPitchNote = n;
      } else if (n.kind === 'slash') {
        if (state.inSlur) { if (state.slurFirst) { n.slurStart = true; state.slurFirst = false; if (slurOpenA == null) n.slurOpenPrev = true; } else n.slurCont = true; }
        state.tiePending = false;
      } else {
        // rest clears tie expectation
        state.tiePending = false;
      }
      // a bar-initial `-` only continues the previous note when nothing (rest / slash / x) came after it
      state.extendable = n.kind === 'note';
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
        if (/^(\d\.)+$/.test(tk.v) || /^\d\.\d\.$/.test(tk.v)) { cur.volta = tk.v; cur.voltaSrc = { ln, a: tk.a, b: tk.b }; continue; }
        const ov = /^8v([ab])(?:\s*(end))?$/i.exec(tk.v);
        if (ov) { state.ottava = ov[2] ? 0 : (ov[1].toLowerCase() === 'a' ? 1 : -1); (cur.marks = cur.marks || []).push({ text: tk.v, tick, src: { ln, a: tk.a, b: tk.b } }); continue; }
        if (/^loco$/i.test(tk.v)) { state.ottava = 0; (cur.marks = cur.marks || []).push({ text: tk.v, tick, src: { ln, a: tk.a, b: tk.b } }); continue; }
        const tm = /^(\d+)\s*\/\s*(\d+)$/.exec(tk.v);
        if (tm) { if (badTime(tk.v)) warn(ln, badTimeMsg(tk.v)); state.curTime = parseTime(tk.v); cur.timeText = tk.v; cur.time = state.curTime; cur.timeChange = true; cur.timeSrc = { ln, a: tk.a, b: tk.b }; continue; }
        const nextIsBar = (i + 1 >= toks.length) || toks[i + 1].t === 'bar';
        const d = { text: tk.v, tick, atEnd: nextIsBar, src: { ln, a: tk.a, b: tk.b } };
        Object.assign(d, classifyDirection(tk.v));
        cur.directions.push(d);
        continue;
      }
      if (tk.t === '(') { state.inSlur = true; state.slurFirst = true; slurOpenA = tk.a; continue; }
      if (tk.t === ')') {
        state.inSlur = false; state.slurFirst = false;
        const last = state.lastPitchNote;
        if (last) { last.slurEnd = true; if (last.src && last.src.ln === ln) last.slurEndA = tk.a; } // where `)` was written (`3 ) - -` vs `3 - - )`)
        continue;
      }
      if (tk.t === '{g') { grace = []; continue; }
      if (tk.t === '{') { tuplet = { num: tk.num, den: tk.den || (tk.num === 3 ? 2 : (tk.num === 5 || tk.num === 6 || tk.num === 7 ? 4 : 2)), id: ++tupletId, explicitDen: !!tk.den }; continue; }
      if (tk.t === '}') { if (grace) { pendingGrace = (pendingGrace || []).concat(grace); grace = null; } else tuplet = null; continue; }
      if (tk.t === 'err') { warn(ln, '無法解析：' + tk.v); continue; }
      let v = tk.v;
      pendingBeam = null;
      // manual beaming: trailing `=` joins this note's beam to the next note, `;` breaks it after this note
      const bmk = /^(.+?)([=;])$/.exec(v);
      if (bmk) { v = bmk[1]; pendingBeam = bmk[2] === '=' ? 'join' : 'break'; }
      let m;
      if ((m = EXT_RE.exec(v))) {
        if (grace) { warn(ln, '裝飾音 {g …} 裡不能用延長 -'); continue; }
        if (!lastNote) {
          // extension at measure/line start: continuation of previous note (tied)
          const base = state.extendable ? state.lastPitchNote : null;
          const n = base ? { kind: 'note', degree: base.degree, acc: base.acc, oct: base.oct, head: Q, ext: 0, dots: '', underscores: 0, tie: !!m[1], isExt: true } : { kind: 'rest', head: Q, ext: 0, dots: '', underscores: 0, isExt: true };
          if (base && base.stacked) n.stacked = base.stacked.map(p => Object.assign({}, p));
          if (base) { if (!base.tie) base.tieImplicit = true; base.tie = true; state.tiePending = true; }
          addNote(n, tk);
        } else {
          flushChords(tick, Q);
          if (pendingBeam) { lastNote.beam = pendingBeam; pendingBeam = null; }
          lastNote.ext = (lastNote.ext || 0) + 1;
          lastNote.ticks += Q;
          lastNote.extTicks = lastNote.extTicks || [];
          lastNote.extTicks.push(tick);
          lastNote.extSrc = lastNote.extSrc || []; lastNote.extSrc.push({ a: tk.a, b: tk.b });
          if (lastNote.src) lastNote.src.bExt = tk.b;
          tick += Q;
          if (m[1]) { lastNote.tie = true; lastNote.tieOnExt = true; state.tiePending = true; }
        }
        continue;
      }
      if ((m = NOTE_RE.exec(v))) {
        const deg = +m[2];
        const oct = m[3] ? (m[3][0] === "'" ? m[3].length : -m[3].length) : 0;
        const n = { kind: deg === 0 ? 'rest' : 'note', degree: deg, acc: m[1] || '', oct, head: headTicks(m[4], m[5]), dots: m[5], underscores: m[4].length, ext: 0, tie: !!m[7] };
        const artic = articList(m[6] + m[8]);
        if (artic.length) n.artic = artic;
        if (deg === 0 && n.tie) n.tie = false;
        addNote(n, tk);
        continue;
      }
      const st = parseStacked(v);
      if (st) {
        const p0 = st.pitches[0];
        const n = { kind: 'note', degree: p0.degree, acc: p0.acc, oct: p0.oct, stacked: st.pitches.slice(1), head: headTicks(st.under, st.dots), dots: st.dots, underscores: st.under.length, ext: 0, tie: st.tie };
        const artic = articList(st.artic);
        if (artic.length) n.artic = artic;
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
    if (grace) { /* unclosed {g …: reported once below, like the Python parser */ pendingGrace = (pendingGrace || []).concat(grace); grace = null; }
    if (pendingGrace && pendingGrace.length) { warn(ln, '裝飾音 {g …} 後面沒有音符'); lineObj.danglingGrace = pendingGrace; }
    const danglingSlur = state.inSlur && state.slurFirst && slurOpenA != null;
    if (hasContent(cur) || pendingChords.length) closeMeasure(null);
    // `(` at the end of the line: the slur starts on the next line's first note
    if (danglingSlur && lineObj.measures.length) lineObj.measures[lineObj.measures.length - 1].slurOpen = { a: slurOpenA };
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

  /* ---------------- tab: lines ---------------- */
  // token: string:fret[_…][.…][h p / \ b v][~]  ·  6:3+1:3 (several strings)  ·  x:5 (muted)  ·  - (extend)  ·  0 / r (rest)
  const TAB_PART_RE = /^(\d+):(\d+|x)(_*)(\.*)([hp\/\\bv]*)(~?)$/i;
  const TAB_MUTE_RE = /^x:(\d+)(_*)(\.*)$/i;
  const TAB_REST_RE = /^(?:0|r)(_*)(\.*)$/i;
  function parseTabLine(text, ln, col0, time, warn) {
    const toks = tokenizeMelody(text, col0 || 0);
    const line = { type: 'tab', measures: [], src: ln, text, col0: col0 || 0 };
    let cur = null, tick = 0, last = null;
    const newM = () => ({ notes: [], ticks: 0, barStart: null, barEnd: null, time, chords: [] });
    cur = newM();
    const close = (barEnd, tk) => { cur.barEnd = barEnd; cur.ticks = tick; cur.src = { ln, a: cur.srcA != null ? cur.srcA : (col0 || 0), b: tk ? tk.a : (col0 || 0) + text.length }; line.measures.push(cur); cur = newM(); tick = 0; last = null; };
    const add = (n, tk) => { n.tick = tick; n.ticks = n.head + (n.ext || 0) * Q; n.src = { ln, a: tk.a, b: tk.b }; cur.notes.push(n); tick += n.ticks; last = n; };
    for (const tk of toks) {
      if (tk.t === 'bar') {
        if (!cur.notes.length && tick === 0 && !cur.barStart && !line.measures.length) { cur.barStart = tk.v; cur.srcA = tk.b; }
        else { close(tk.v, tk); cur.srcA = tk.b; if (tk.v === '|:' || tk.v === ':|:') cur.barStart = '|:'; }
        continue;
      }
      if (tk.t === 'chord') { cur.chords.push({ name: tk.v, tick, src: { ln, a: tk.a, b: tk.b } }); continue; }
      if (tk.t !== 'raw') continue;
      const v = tk.v; let m;
      if ((m = EXT_RE.exec(v))) {
        if (last) { last.ext = (last.ext || 0) + 1; last.ticks += Q; tick += Q; if (m[1]) { last.tie = true; last.tieOnExt = true; } (last.extSrc = last.extSrc || []).push({ a: tk.a, b: tk.b }); }
        else add({ kind: 'rest', head: Q, ext: 0, dots: '', underscores: 0, isExt: true }, tk);
        continue;
      }
      if ((m = TAB_REST_RE.exec(v))) { add({ kind: 'rest', head: headTicks(m[1], m[2]), dots: m[2], underscores: m[1].length, ext: 0, restTok: v[0] }, tk); continue; }
      if ((m = TAB_MUTE_RE.exec(v))) { add({ kind: 'mute', strings: [{ string: +m[1], fret: null, mute: true }], head: headTicks(m[2], m[3]), dots: m[3], underscores: m[2].length, ext: 0 }, tk); continue; }
      const parts = v.split('+');
      const strings = []; let under = '', dots = '', tie = false, ok = true;
      for (const p of parts) {
        const pm = TAB_PART_RE.exec(p);
        if (!pm) { const mm2 = TAB_MUTE_RE.exec(p); if (mm2) { strings.push({ string: +mm2[1], fret: null, mute: true }); if (mm2[2].length > under.length) under = mm2[2]; if (mm2[3]) dots = mm2[3]; continue; } ok = false; break; }
        const s = { string: +pm[1], fret: /x/i.test(pm[2]) ? null : +pm[2] };
        if (s.fret === null) s.mute = true;
        if (pm[5]) s.tech = pm[5].toLowerCase();
        strings.push(s);
        if (pm[3].length > under.length) under = pm[3];
        if (pm[4]) dots = pm[4];
        if (pm[6]) tie = true;
      }
      if (!ok || !strings.length) { warn(ln, 'tab: 看不懂的記號：' + v); continue; }
      add({ kind: 'note', strings, head: headTicks(under, dots), dots, underscores: under.length, ext: 0, tie }, tk);
    }
    if (cur.notes.length || cur.chords.length) close(null, null);
    return line;
  }

  function finalize(song, warn) {
    let lineIdx = 0;
    song.allNotes = [];
    // only the song's first (pickup) and last measure may be short (spec §4.2); an overfull measure is always wrong
    const allMs = [];
    song.sections.forEach(sec => sec.lines.forEach(l => { if (l.type === 'melody' && !l.standalone) allMs.push(...l.measures); }));
    const edges = new Set(allMs.length ? [allMs[0], allMs[allMs.length - 1]] : []);
    for (const sec of song.sections) {
      for (const line of sec.lines) {
        if (line.type !== 'melody') continue;
        line.index = lineIdx++;
        // beat check
        line.measures.forEach((mm, mi) => {
          const tsig = mm.time || song.time;
          const mt = measureTicks(tsig);
          if (mm.ticks !== mt && mm.notes.length) {
            if (mm.ticks > mt) warn(line.src, `這行第 ${mi + 1} 小節有 ${fmtBeats(mm.ticks)} 拍，超過拍號 ${tsig.num}/${tsig.den}`, { mi });
            else if (!edges.has(mm)) warn(line.src, `這行第 ${mi + 1} 小節只有 ${fmtBeats(mm.ticks)} 拍（拍號 ${tsig.num}/${tsig.den}）`, { mi });
            if (edges.has(mm)) mm.irregular = true;
          }
          for (const n of mm.notes) song.allNotes.push(n);
        });
        assignLyrics(line, warn);
        if (line.voices) Object.keys(line.voices).forEach(k => assignLyrics(line.voices[k], warn));
        else if (line.v2) assignLyrics(line.v2, warn);
      }
    }
    extendVoltas(allMs);
    song.measureTicks = measureTicks(song.time);
  }

  /** An ending bracket written once (<1.> on its first measure) covers every measure up to its :| — the filled-in
   *  measures get volta + voltaAuto (not written back). voltaCont: the previous measure carries the same, still-open
   *  ending → one bracket (no new hook or number); so a last ending written <2.> on two measures draws as one. */
  function extendVoltas(ms) {
    const REP = [':|', ':|:'], HARD = ['||', '|]'];
    ms.forEach((m, i) => {
      if (!m.volta || m.voltaAuto || REP.includes(m.barEnd) || HARD.includes(m.barEnd)) return;
      for (let j = i + 1; j < ms.length; j++) {
        const n = ms[j];
        if (n.volta || n.barStart === '|:') break;
        if (REP.includes(n.barEnd)) { for (let k = i + 1; k <= j; k++) { ms[k].volta = m.volta; ms[k].voltaAuto = true; } break; }
        if (HARD.includes(n.barEnd)) break;
      }
    });
    for (let i = 1; i < ms.length; i++) {
      const a = ms[i - 1], b = ms[i];
      if (b.volta && a.volta === b.volta && !REP.includes(a.barEnd) && !HARD.includes(a.barEnd)) b.voltaCont = true;
    }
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
  /** Old `capo-mode: shape` → the one capo rule (the chords on the score are what you press; you hear key + capo).
   *  A shape file wrote key / chords in the sounding key and showed them capo lower; the same music is now written
   *  in the shape key (text transposed down by the capo), so it still sounds the same. Any capo-mode line is dropped
   *  (no longer read). Mirrors mst/parser.py migrate_capo_text. → {text, changed} */
  function migrateCapoText(text) {
    const re = /^\s*capo-mode\s*:\s*(\S*)\s*(?:\n|$)/m;
    const mm = re.exec(text || '');
    if (!mm) return { text, changed: false };
    let out = text.replace(new RegExp(re.source, 'gm'), '');
    const cm = /^\s*capo\s*:\s*(\d+)\s*$/m.exec(out);
    const n = cm ? parseInt(cm[1], 10) : 0;
    if (mm[1].trim().toLowerCase() !== 'raise' && n) out = transposeText(out, -n);
    return { text: out, changed: true };
  }

  function transposeText(text, semis) {
    const km = /^(\s*key\s*:\s*)(\S+)/m.exec(text);
    const key = T.parseKey(km ? km[2] : 'C');
    const target = T.transposeKey(key, semis);
    let out = text;
    if (km) out = out.replace(/^(\s*key\s*:\s*)(\S+)/m, '$1' + target.name);
    else out = 'key: ' + target.name + '\n' + out;
    out = out.split('\n').map(ln => {
      // section header line [Chorus x2 @key=E]: not chords; only its @key= is transposed (v2)
      if (isSectionHeader(ln)) return ln.replace(/@key=([^\s\]]+)/, (mm, kv) => '@key=' + T.transposeKey(T.parseKey(kv), semis).name);
      return ln.replace(/\[([^\]\n]*)\]/g, (m, inner) => {
        const info = chordTokenInfo(inner.trim());
        const c = T.parseChord(info.name);
        if (c.nc || c.unparsed || !c.root) return m;
        const name = T.chordToString(T.transposeChord(c, semis, target, key));
        return '[' + (info.optional ? '(' + name + ')' : name) + ']';
      });
    }).join('\n');
    // chord: definitions are voicings → drop names that no longer match? keep as is.
    return out;
  }
  /** `[Chorus x2 @key=E]` alone on a line (a trailing `# comment` is ignored) — same rule as the parser */
  function isSectionHeader(line) { return /^\s*\[[^\[\]|]+\]\s*$/.test(splitComment(line).body); }

  global.MstParser = { parse, splitLyrics, tokenizeMelody, splitComment, transposeText, migrateCapoText, isSectionHeader, Q, measureTicks, parseTime, headTicks, parseSectionHead, chordTokenInfo, parseStacked, parseTabLine, classifyDirection, commentTags };
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof module !== 'undefined') module.exports = globalThis.MstParser;
