/* MuSheefacT — Song model → .mst text (round-trip of MstParser.parse; docs/MST-SPEC.md).
   Output is generated from the model; source positions (src.a / extSrc / syllable a,b) are only used to keep the
   original token order, lyric spacing and comment placement so that parse → serialize reproduces the file. */
(function (global) {
  'use strict';

  const NL = String.fromCharCode(10);
  const ART = { staccato: '!', accent: '*', fermata: '^' };
  const OCT = o => (o > 0 ? "'".repeat(o) : o < 0 ? ','.repeat(-o) : '');
  const pitchTxt = p => (p.acc || '') + p.degree + OCT(p.oct || 0);
  const durTxt = n => '_'.repeat(n.underscores || 0) + (n.dots || '');
  const articTxt = n => (n.artic || []).map(a => ART[a] || '').join('');

  /** text of one note head (without extensions) */
  function noteToken(n) {
    let t;
    if (n.kind === 'rest') t = '0' + durTxt(n) + articTxt(n); // a rest may carry a fermata: 0^
    else if (n.kind === 'slash') t = '/' + durTxt(n);
    else if (n.kind === 'x') t = 'x' + durTxt(n);
    else if (n.stacked && n.stacked.length) t = [n].concat(n.stacked).map(pitchTxt).join('+') + durTxt(n) + articTxt(n);
    else t = pitchTxt(n) + durTxt(n) + articTxt(n);
    if (n.tie && !n.tieOnExt && !n.tieImplicit && n.kind !== 'rest') t += '~';
    if (n.beam) t += n.beam === 'join' ? '=' : ';';
    return t;
  }
  /** grace notes may be trimmed objects {degree, acc, oct, underscores, stacked?} (Python shape) */
  function graceToken(g) { return [g].concat(g.stacked || []).map(pitchTxt).join('+') + '_'.repeat(g.underscores || 0) + (g.dots || '') + articTxt(g); }
  function chordTxt(c) { return '[' + (c.optional ? '(' + c.name + ')' : c.name) + ']'; }

  /** one melody-type line (melody, v2…v9, rh, lh, bass) → body text */
  function melodyText(line) {
    const out = [];
    line.measures.forEach((m, mi) => {
      if (mi === 0 && m.barStart) out.push(m.barStart);
      const items = [];
      let seq = 0, synthetic = false;
      const put = (pos, text, tick, prio) => { if (pos == null) synthetic = true; items.push({ pos, text, tick: tick || 0, prio: prio || 0, seq: seq++ }); };
      if (m.volta && !m.voltaAuto) put(m.voltaSrc ? m.voltaSrc.a : -3, '<' + m.volta + '>', -1, -3);
      if (m.timeChange && !m.sectionTime) put(m.timeSrc ? m.timeSrc.a : -2, '<' + (m.timeText || m.time.num + '/' + m.time.den) + '>', -1, -2);
      (m.marks || []).forEach(k => put(k.src ? k.src.a : null, '<' + k.text + '>', k.tick, -1));
      m.chords.forEach(c => put(c.src ? c.src.a : null, chordTxt(c), c.tick, c.atEnd ? 9 : 1));
      m.directions.forEach(d => put(d.src ? d.src.a : null, '<' + d.text + '>', d.tick, d.atEnd ? 10 : 0));
      if (!m.implicit) m.notes.forEach(n => {
        if (n.implicit) return;
        const a = n.src ? n.src.a : null;
        const endPos = n.extSrc && n.extSrc.length ? n.extSrc[n.extSrc.length - 1].a : a;
        if (n.slurStart && !n.slurOpenPrev) put(a == null ? null : a - 0.5, '(', n.tick, 2); // slurOpenPrev: the `(` ends the previous line
        if (n.tuplet && isFirstOfTuplet(m, n)) put(a == null ? null : a - 0.4, '{' + n.tuplet.num + (n.tuplet.explicitDen ? ':' + n.tuplet.den : ''), n.tick, 3);
        if (n.grace && n.grace.length) put(a == null ? null : a - 0.3, '{g ' + n.grace.map(graceToken).join(' ') + '}', n.tick, 4);
        let head;
        if (n.isExt) head = '-' + (n.tie && !n.tieImplicit ? '~' : '');
        else head = noteToken(n);
        put(a, head, n.tick, 5);
        (n.extSrc || []).forEach((e, k) => {
          const last = k === n.extSrc.length - 1;
          put(e.a, '-' + (last && n.tieOnExt ? '~' : ''), (n.extTicks && n.extTicks[k]) || n.tick, 6);
        });
        if (!n.extSrc && n.ext) for (let k = 0; k < n.ext; k++) put(null, '-' + (k === n.ext - 1 && n.tieOnExt ? '~' : ''), n.tick + n.head + k * 48, 6);
        if (n.tuplet && isLastOfTuplet(m, n)) put(endPos == null ? null : endPos + 0.4, '}', n.tick + n.ticks - 0.01, 7);
        if (n.slurEnd) put(n.slurEndA != null ? n.slurEndA : (endPos == null ? null : endPos + 0.5), ')', n.tick + n.ticks - 0.005, 8);
      });
      if (m.slurOpen) put(m.slurOpen.a, '(', Infinity, 11); // dangling `(` at the end of the line
      if (synthetic) items.sort((x, y) => (x.tick - y.tick) || (x.prio - y.prio) || (x.seq - y.seq));
      else items.sort((x, y) => (x.pos - y.pos) || (x.seq - y.seq));
      items.forEach(it => { if (it.text === '}' && out.length) out[out.length - 1] += '}'; else out.push(it.text); });
      if (m.barEnd) out.push(m.barEnd);
    });
    (line.danglingGrace || []).length && out.push('{g ' + line.danglingGrace.map(graceToken).join(' ') + '}');
    return out.join(' ');
  }
  function isFirstOfTuplet(m, n) { const i = m.notes.indexOf(n); return i === 0 || !m.notes[i - 1].tuplet || m.notes[i - 1].tuplet.id !== n.tuplet.id; }
  function isLastOfTuplet(m, n) { const i = m.notes.indexOf(n); return i === m.notes.length - 1 || !m.notes[i + 1].tuplet || m.notes[i + 1].tuplet.id !== n.tuplet.id; }

  /** tab: line body */
  function tabText(tl) {
    const out = [];
    tl.measures.forEach((m, mi) => {
      if (mi === 0 && m.barStart) out.push(m.barStart);
      const items = [];
      (m.chords || []).forEach(c => items.push({ pos: c.src ? c.src.a : c.tick, text: '[' + c.name + ']' }));
      m.notes.forEach(n => {
        const a = n.src ? n.src.a : n.tick;
        let t;
        if (n.isExt) t = '-';
        else if (n.kind === 'rest') t = (n.restTok || '0') + durTxt(n);
        else if (n.kind === 'mute' && n.strings.length === 1) t = 'x:' + n.strings[0].string + durTxt(n);
        else t = n.strings.map((s, i) => {
          const last = i === n.strings.length - 1;
          return (s.mute && s.fret == null ? s.string + ':x' : s.string + ':' + s.fret) + (last ? durTxt(n) : '') + (s.tech || '') + (last && n.tie && !n.tieOnExt ? '~' : '');
        }).join('+');
        items.push({ pos: a, text: t });
        (n.extSrc || []).forEach((e, k) => items.push({ pos: e.a, text: '-' + (k === n.extSrc.length - 1 && n.tieOnExt ? '~' : '') }));
        if (!n.extSrc && n.ext && !n.isExt) for (let k = 0; k < n.ext; k++) items.push({ pos: a + 0.1 * (k + 1), text: '-' });
      });
      items.sort((x, y) => x.pos - y.pos).forEach(it => out.push(it.text));
      if (m.barEnd) out.push(m.barEnd);
    });
    return out.join(' ');
  }

  /** lyric verse body: syllables placed at their source columns (keeps the writer's spacing) */
  function lyricText(verse) {
    const syl = verse.syl || [];
    const tok = s => s.raw || (s.ext ? '-' : s.empty ? '_' : s.text);
    const base = verse.base;
    const positional = base != null && syl.every(s => s.a != null && s.b != null && tok(s).length === s.b - s.a);
    if (!positional) return syl.map(tok).join(' ');
    let outS = '', col = base;
    syl.forEach(s => { if (s.a < col) { outS += ' '; col = s.a; } outS += ' '.repeat(Math.max(0, s.a - col)) + tok(s); col = s.b; });
    return outS;
  }

  function chordSpecTxt(name, spec) {
    let s = name + ' = ' + spec.frets;
    if (spec.fingers) s += ' f=' + spec.fingers;
    if (spec.base) s += ' b=' + spec.base;
    if (spec.instrument) s += ' @' + spec.instrument;
    return s;
  }
  const NUMERIC = { tempo: 1, capo: 1 };
  function headerValue(song, e) {
    if (e.key === 'chord') {
      const name = e.chord;
      if (!name) return e.value;
      const direct = song.meta.chords[name];
      let spec = direct;
      if (!spec) Object.keys(song.meta.chords).forEach(k => { if (k[0] === '@' && song.meta.chords[k][name]) spec = song.meta.chords[k][name]; });
      return spec ? chordSpecTxt(name, spec) : e.value;
    }
    if (e.extra) return song.meta.extra[e.key] != null ? song.meta.extra[e.key] : e.value;
    const v = song.meta[e.key];
    if (v == null || v === '') return e.value;
    if (NUMERIC[e.key]) return parseInt(e.value, 10) === v ? e.value : String(v);
    if (Array.isArray(v)) {
      const sep = e.key === 'tuning' ? ' ' : ', ';
      const orig = e.key === 'tuning' ? e.value.trim().split(/[\s,]+/) : e.value.split(/[,，]/).map(x => x.trim()).filter(Boolean);
      return JSON.stringify(orig) === JSON.stringify(v) ? e.value : v.join(sep);
    }
    if (typeof v === 'number') return parseFloat(e.value) === v ? e.value : String(v);
    return String(v);
  }
  const CANON = ['mst', 'id', 'title', 'subtitle', 'scripture', 'key', 'time', 'tempo', 'mood', 'lyricist', 'composer', 'arranger', 'source', 'album', 'copyright', 'ccli', 'lang', 'capo', 'capo-mode', 'instrument', 'tuning', 'views', 'swing', 'transpose-display', 'tags', 'strum', 'arp'];
  function headerFromMeta(song) {
    const out = [];
    CANON.forEach(k => { const v = song.meta[k]; if (v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(k === 'capo' && !v)) out.push({ key: k, value: Array.isArray(v) ? v.join(k === 'tuning' ? ' ' : ', ') : String(v) }); });
    Object.keys(song.meta.extra || {}).forEach(k => out.push({ key: k, value: song.meta.extra[k], extra: true }));
    Object.keys(song.meta.chords || {}).forEach(k => {
      if (k[0] === '@') Object.keys(song.meta.chords[k]).forEach(n => out.push({ key: 'chord', chord: n, value: '' }));
      else out.push({ key: 'chord', chord: k, value: '' });
    });
    return out;
  }
  function sectionHead(sec) {
    let s = sec.name || '';
    if (sec.repeat > 1) s += ' x' + sec.repeat;
    const lineAttrs = sec.attrLines || {};
    Object.keys(sec.attrs || {}).forEach(k => { if (!lineAttrs[k]) s += ' @' + k + '=' + sec.attrs[k]; });
    return '[' + s.trim() + ']';
  }

  /**
   * Song → text. opts: { upgrade: bool (add `mst: 2`) }
   * Lines keep their original order (by source line number); blank line before every section header.
   */
  function serialize(song, opts) {
    opts = opts || {};
    const items = []; // {ln, text, kind}
    let last = -1;
    const add = (ln, text, kind, comment) => {
      const l = ln != null ? ln : last + 0.001;
      last = l;
      items.push({ ln: l, text: text + (comment || ''), kind: kind || 'line' });
    };
    const header = song.headerLines && song.headerLines.length ? song.headerLines : headerFromMeta(song);
    if (opts.upgrade && !header.some(e => e.key === 'mst')) add(-1, 'mst: 2', 'header');
    header.forEach(e => add(e.ln, e.key + ': ' + headerValue(song, e), 'header', e.comment));
    const trivia = song.trivia || {};
    (trivia.comments || []).forEach(c => items.push({ ln: c.ln, text: c.text, kind: 'comment' }));
    song.sections.forEach(sec => {
      if (!sec.implicit && (sec.src != null || sec.name || (sec.attrs && Object.keys(sec.attrs).length))) add(sec.src, sectionHead(sec), 'section', sec.comment);
      const al = sec.attrLines || {};
      Object.keys(al).forEach(k => items.push({ ln: al[k].ln, text: k + ': ' + sec.attrs[k] + (al[k].comment || ''), kind: 'line' }));
      sec.lines.forEach(line => emitLine(line, add, items));
    });
    // blank lines of the source (when known) are kept; otherwise one before every section
    const keepBlanks = Array.isArray(trivia.blank) && items.some(it => it.ln >= 0 && Number.isInteger(it.ln));
    if (keepBlanks) {
      const lastLn = items.reduce((a, it) => Math.max(a, it.ln), -1);
      trivia.blank.forEach(ln => { if (ln < lastLn) items.push({ ln, text: '', kind: 'blank' }); });
    }
    // order by source line; generated items keep their relative order
    items.sort((a, b) => a.ln - b.ln);
    const out = [];
    if (keepBlanks) { items.forEach(it => out.push(it.text)); while (out.length && out[0] === '') out.shift(); return out.join(NL) + NL; }
    items.forEach((it, i) => {
      if (it.kind === 'section' && out.length && out[out.length - 1] !== '') out.push('');
      else if (i > 0 && items[i - 1].kind === 'header' && it.kind !== 'header' && it.kind !== 'comment' && out[out.length - 1] !== '') out.push('');
      out.push(it.text);
    });
    return out.join('\n') + '\n';
  }

  function emitLine(line, add, items) {
    const cm = line.comment || '';
    if (line.type === 'melody') {
      if (!line.standalone) add(line.src, melodyText(line), 'line', cm);
      (line.lyrics || []).forEach(v => add(v.src, (v.label || 'w') + ': ' + lyricText(v), 'line', v.comment));
      (line.translations || []).forEach(t => add(t.src, 'wt: ' + t.text, 'line', t.comment));
      const voices = line.voices || (line.v2 ? { v2: line.v2 } : {});
      Object.keys(voices).sort().forEach(k => {
        const v = voices[k];
        add(v.src, k + ': ' + melodyText(v), 'line', v.comment);
        (v.lyrics || []).forEach(vl => add(vl.src, (vl.label || k + 'w') + ': ' + lyricText(vl), 'line', vl.comment));
      });
      ['rh', 'lh', 'bass'].forEach(k => { if (line[k]) add(line[k].src, k + ': ' + melodyText(line[k]), 'line', line[k].comment); });
      if (line.tab) add(line.tab.src, 'tab: ' + tabText(line.tab), 'line', line.tab.comment);
      ['strum', 'arp'].forEach(k => { if (line[k]) items.push({ ln: line[k + 'Src'] != null ? line[k + 'Src'] : line.src + 0.5, text: k + ': ' + line[k] + (line[k + 'Comment'] || ''), kind: 'line' }); });
      return;
    }
    if (line.type === 'chordlyric') {
      add(line.src, line.segments.map(sg => (sg.chord != null ? '[' + (sg.optional ? '(' + sg.chord + ')' : sg.chord) + ']' : '') + sg.text).join(''), 'line', cm);
      (line.translations || []).forEach(t => add(t.src, 'wt: ' + t.text, 'line', t.comment));
      ['strum', 'arp'].forEach(k => { if (line[k]) items.push({ ln: line[k + 'Src'] != null ? line[k + 'Src'] : line.src + 0.5, text: k + ': ' + line[k] + (line[k + 'Comment'] || ''), kind: 'line' }); });
      return;
    }
    if (line.type === 'text') { add(line.src, line.text, 'line', cm); return; }
    if (line.type === 'ref') { add(line.src, '>> ' + line.section + (line.repeat > 1 ? ' x' + line.repeat : ''), 'line', cm); return; }
    if (line.type === 'raw') { add(line.src, line.name + ': ' + line.text, 'line', cm); return; }
  }

  /** v1 → v2: add `mst: 2` (everything else is already valid v2) */
  function upgradeText(text) {
    if (/^\s*mst\s*:/m.test(text)) return text;
    const lines = text.split('\n');
    let i = 0; while (i < lines.length && /^\s*#/.test(lines[i])) i++;
    lines.splice(i, 0, 'mst: 2');
    return lines.join('\n');
  }

  global.MstSerializer = { serialize, melodyText, tabText, lyricText, noteToken, upgradeText };
})(typeof window !== 'undefined' ? window : globalThis);
