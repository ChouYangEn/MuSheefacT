/* MuSheetfacT — chord voicings (data/chords.json via MstChords.load) + diagram drawing */
(function (global) {
  'use strict';
  const T = global.MstTheory;
  const S = global.MstSvg;
  // frets: low → high string. x = mute, digits = fret (absolute). Optional fingers / base.
  // All tables come from data/chords.json (load()). Extra instruments may live under data.instruments.<name>.
  let DB = {}, SHAPES = { E: {}, A: {} }, ROOT_FRET_E = {}, ROOT_FRET_A = {};
  let INSTR = {};           // name → {voicings, tuning, string_midi}
  let TUNING = [], STRING_MIDI = [];
  function specString(v) { if (typeof v === 'string') return v; let s = v.frets; if (v.fingers) s += ' f=' + v.fingers; if (v.base) s += ' b=' + v.base; return s; }
  function load(d) {
    if (!d) throw new Error('MstChords.load: missing chords data');
    DB = {}; Object.keys(d.voicings || {}).forEach(k => { DB[k] = specString(d.voicings[k]); });
    SHAPES = { E: Object.assign({}, (d.shapes || {}).E), A: Object.assign({}, (d.shapes || {}).A) };
    ROOT_FRET_E = Object.assign({}, (d.root_fret || {}).E); ROOT_FRET_A = Object.assign({}, (d.root_fret || {}).A);
    TUNING = (d.tuning || []).slice(); STRING_MIDI = (d.string_midi || []).slice();
    INSTR = {};
    Object.keys(d.instruments || {}).forEach(name => {
      const b = d.instruments[name] || {}; const vs = {};
      Object.keys(b.voicings || {}).forEach(k => { vs[k] = specString(b.voicings[k]); });
      INSTR[name] = { voicings: vs, tuning: b.tuning || [], string_midi: b.string_midi || [] };
    });
    api.DB = DB; api.TUNING = TUNING; api.STRING_MIDI = STRING_MIDI;
    return api;
  }

  function parseSpec(str) {
    const parts = str.trim().split(/\s+/);
    const spec = { frets: parts[0] };
    parts.slice(1).forEach(p => { const m = /^(f|b)=(\S+)$/.exec(p); if (m) { if (m[1] === 'f') spec.fingers = m[2]; else spec.base = +m[2]; } });
    return spec;
  }
  function normalizeQuality(q) {
    q = (q || '').replace(/maj7/i, 'maj7').replace(/^M7$/, 'maj7').replace(/^min/, 'm').replace(/^-/, 'm').replace(/Δ/, 'maj7').replace(/°/, 'dim').replace(/ø/, 'm7b5').replace(/\+$/, 'aug');
    if (q === '2') q = 'sus2';
    if (q === 'min7') q = 'm7';
    return q;
  }
  function shift(shape, n) {
    return Array.from(shape).map(c => (c === 'x' ? 'x' : String(parseInt(c, 10) + n)));
  }
  function toFretArray(str) {
    // supports "x24232" and "x-2-4-2-3-2" (handled upstream) and two-digit frets with separators
    const arr = Array.from(str.toLowerCase()).map(c => (c === 'x' ? -1 : parseInt(c, 10)));
    return arr;
  }
  function voicingFromSpec(spec, nStrings) {
    const ns = nStrings || 6;
    let frets;
    if (Array.isArray(spec.frets)) frets = spec.frets.slice(0, ns);
    else if (/^[x0-9]+$/i.test(spec.frets) && spec.frets.length <= ns) frets = toFretArray(spec.frets);
    else { const nums = spec.frets.split(/[\s,\-]+/).map(s => (s.toLowerCase() === 'x' ? -1 : parseInt(s, 10))); frets = nums.slice(0, ns); }
    const fingers = spec.fingers ? Array.from(String(spec.fingers)).map(c => (/[1-4]/.test(c) ? +c : 0)) : null;
    const played = frets.filter(f => f > 0);
    const minF = played.length ? Math.min(...played) : 1;
    const maxF = played.length ? Math.max(...played) : 1;
    let base = spec.base || (maxF > 4 ? minF : 1);
    if (spec.base && spec.base > 1 && maxF <= 4 && minF >= 1) {
      // frets given relative to base → make absolute
      frets = frets.map(f => (f > 0 ? f + spec.base - 1 : f));
      base = spec.base;
    }
    // barre detection: same fret on >=3 strings and it's the lowest fret, and fingers say 1 on them (or no fingers)
    let barre = null;
    const low = Math.min(...frets.filter(f => f > 0).concat([99]));
    if (low !== 99) {
      const idx = frets.map((f, i) => (f === low ? i : -1)).filter(i => i >= 0);
      if (idx.length >= 3 && idx[idx.length - 1] - idx[0] >= 2) {
        const okFinger = !fingers || idx.every(i => fingers[i] === 1);
        const noLowerOpen = frets.slice(idx[0], idx[idx.length - 1] + 1).every(f => f !== 0);
        if (okFinger && noLowerOpen) barre = { fret: low, from: idx[0], to: idx[idx.length - 1] };
      }
    }
    return { frets, fingers, base, barre };
  }

  function generate(parsed) {
    const root = parsed.root + parsed.acc;
    const q = normalizeQuality(parsed.quality);
    const candidates = [];
    for (const [form, table, rootFrets] of [['E', SHAPES.E, ROOT_FRET_E], ['A', SHAPES.A, ROOT_FRET_A]]) {
      const shape = table[q];
      if (!shape || rootFrets[root] === undefined) continue;
      let rf = rootFrets[root];
      const fr = shift(shape, rf).join('');
      const v = voicingFromSpec({ frets: fr });
      if (rf === 0) v.open = true;
      const maxF = Math.max(...v.frets);
      if (maxF <= 15) candidates.push(v);
    }
    candidates.sort((a, b) => (a.open ? -1 : 0) - (b.open ? -1 : 0) || a.base - b.base);
    return candidates[0] || null;
  }

  /** Find a voicing for a chord name. custom = song.meta.chords */
  function voicing(name, custom, instrument) {
    const n = (name || '').trim();
    if (instrument && instrument !== 'guitar') {
      // other instruments: custom (chord: X = .... @uke) → data.instruments.<name>; no shape generator
      const b = INSTR[instrument];
      const alias = { ukulele: ['@ukulele', '@uke'], bass: ['@bass'] }[instrument] || ['@' + instrument];
      const cust = custom && alias.map(k => custom[k] && custom[k][n]).find(Boolean);
      const ns = b && b.tuning.length ? b.tuning.length : (cust ? String(cust.frets).length : 4);
      if (cust) return voicingFromSpec(cust, ns);
      if (b && b.voicings[n]) return voicingFromSpec(parseSpec(b.voicings[n]), ns);
      return null;
    }
    if (custom && custom[n]) return voicingFromSpec(custom[n]);
    if (DB[n]) return voicingFromSpec(parseSpec(DB[n]));
    const parsed = T.parseChord(n);
    if (parsed.nc || parsed.unparsed || !parsed.root) return null;
    // try enharmonic / alt spellings in DB
    const alt = T.chordToString(T.transposeChord(parsed, 0, { useFlats: !/b/.test(parsed.acc) }));
    if (DB[alt]) return voicingFromSpec(parseSpec(DB[alt]));
    if (parsed.bass) {
      // slash chord: try the base chord, then move the bass
      const baseName = parsed.root + parsed.acc + parsed.quality;
      const v = voicing(baseName, custom);
      if (v) return Object.assign({}, v, { approx: true });
    }
    if (parsed.alt) return voicing(T.chordToString(Object.assign({}, parsed, { alt: null })), custom);
    const g = generate(parsed);
    return g;
  }

  /** Draw a chord diagram into parent at (x,y). size: width in px (height ≈ 1.25×). */
  function drawDiagram(parent, x, y, name, v, size, opts) {
    opts = opts || {};
    const g = S.group(parent, { transform: `translate(${x},${y})`, class: 'chord-diagram' });
    const w = size || 44;
    const nStr = v && v.frets ? v.frets.length : 6;
    const stringGap = w / Math.max(1, nStr - 1);
    const fretGap = stringGap * 1.1;
    const top = 24; // name row + marker row
    const left = 8;
    if (opts.showName !== false) S.text(g, left + w / 2, 10, T.prettyChordName(name), { size: w * 0.27, weight: 'bold', family: S.FONT_CHORD, anchor: 'middle', fill: opts.nameColor || '#111' });
    if (!v) {
      S.rect(g, left, top, w, fretGap * 4, { stroke: '#999', width: 0.6 });
      S.text(g, left + w / 2, top + fretGap * 2.4, '?', { size: 12, anchor: 'middle', fill: '#999' });
      return { width: w + left * 2, height: top + fretGap * 4 + 6 };
    }
    const base = v.base || 1;
    // nut or base fret label
    if (base === 1) S.rect(g, left - 0.5, top - 2, w + 1, 2.4, { fill: '#111' });
    else S.text(g, left - 2, top + fretGap * 0.75, String(base), { size: w * 0.22, anchor: 'end', fill: '#111' });
    for (let i = 0; i < nStr; i++) S.line(g, left + i * stringGap, top, left + i * stringGap, top + fretGap * 4, { width: 0.7, stroke: '#333' });
    for (let f = 0; f <= 4; f++) S.line(g, left, top + f * fretGap, left + w, top + f * fretGap, { width: 0.7, stroke: '#333' });
    // barre
    if (v.barre) {
      const fy = top + (v.barre.fret - base + 0.5) * fretGap;
      S.rect(g, left + v.barre.from * stringGap - 2.2, fy - 2.2, (v.barre.to - v.barre.from) * stringGap + 4.4, 4.4, { fill: '#111', rx: 2.2 });
    }
    v.frets.forEach((f, i) => {
      const sx = left + i * stringGap;
      if (f < 0) S.text(g, sx, top - 4.5, '×', { size: w * 0.2, anchor: 'middle', fill: '#333' });
      else if (f === 0) S.circle(g, sx, top - 6.5, 1.9, { fill: 'none', stroke: '#333', width: 0.8 });
      else {
        const fy = top + (f - base + 0.5) * fretGap;
        if (!(v.barre && f === v.barre.fret && i >= v.barre.from && i <= v.barre.to)) {
          S.circle(g, sx, fy, stringGap * 0.33, { fill: '#111' });
        }
        if (opts.fingers && v.fingers && v.fingers[i]) S.text(g, sx, fy + 2.4, String(v.fingers[i]), { size: stringGap * 0.6, anchor: 'middle', fill: '#fff', weight: 'bold' });
      }
    });
    return { width: w + left * 2, height: top + fretGap * 4 + 6 };
  }

  const api = { load, voicing, drawDiagram, DB, voicingFromSpec, TUNING, STRING_MIDI, get SHAPES() { return SHAPES; } };
  global.MstChords = api;
})(typeof window !== 'undefined' ? window : globalThis);
