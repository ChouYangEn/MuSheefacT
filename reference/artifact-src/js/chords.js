/* Mustisheet — guitar chord voicings + diagram drawing */
(function (global) {
  'use strict';
  const T = global.MstTheory;
  const S = global.MstSvg;
  // frets: low E → high e. x = mute, digits = fret (absolute). Optional fingers / base.
  const DB = {
    'C': 'x32010 f=x32010', 'D': 'xx0232 f=xx0132', 'E': '022100 f=023100', 'F': '133211 f=134211', 'G': '320003 f=210003', 'A': 'x02220 f=x01230', 'B': 'x24442 f=x13331',
    'C#': 'x46664 f=x13331', 'Db': 'x46664 f=x13331', 'D#': 'x68886 f=x13331', 'Eb': 'x68886 f=x13331', 'F#': '244322 f=134211', 'Gb': '244322 f=134211', 'G#': '466544 f=134211', 'Ab': '466544 f=134211', 'A#': 'x13331 f=x13331', 'Bb': 'x13331 f=x13331',
    'Am': 'x02210 f=x02310', 'Bm': 'x24432 f=x13421', 'Cm': 'x35543 f=x13421', 'Dm': 'xx0231 f=xx0231', 'Em': '022000 f=023000', 'Fm': '133111 f=134111', 'Gm': '355333 f=134111',
    'C#m': 'x46654 f=x13421', 'Dbm': 'x46654 f=x13421', 'D#m': 'x68876 f=x13421', 'Ebm': 'x68876 f=x13421', 'F#m': '244222 f=134111', 'Gbm': '244222 f=134111', 'G#m': '466444 f=134111', 'Abm': '466444 f=134111', 'A#m': 'x13321 f=x13421', 'Bbm': 'x13321 f=x13421',
    'A7': 'x02020 f=x02030', 'B7': 'x21202 f=x21304', 'C7': 'x32310 f=x32410', 'D7': 'xx0212 f=xx0213', 'E7': '020100 f=020100', 'F7': '131211 f=131211', 'G7': '320001 f=320001', 'F#7': '242322 f=131211', 'C#7': 'x46464 f=x13141', 'Bb7': 'x13131 f=x13141', 'Eb7': 'x68686 f=x13141', 'Ab7': '464544 f=131211',
    'Am7': 'x02010 f=x02010', 'Bm7': 'x24232 f=x13121', 'Cm7': 'x35343 f=x13121', 'Dm7': 'xx0211 f=xx0211', 'Em7': '022030 f=020030', 'Fm7': '131111 f=131111', 'Gm7': '353333 f=131111', 'F#m7': '242222 f=131111', 'C#m7': 'x46454 f=x13121', 'G#m7': '464444 f=131111', 'Bbm7': 'x13121 f=x13121', 'Ebm7': 'x68676 f=x13121',
    'Cmaj7': 'x32000 f=x32000', 'Dmaj7': 'xx0222 f=xx0111', 'Emaj7': '021100 f=031200', 'Fmaj7': 'xx3210 f=xx3210', 'Gmaj7': '320002 f=210002', 'Amaj7': 'x02120 f=x02130', 'Bbmaj7': 'x13231 f=x13241', 'Bmaj7': 'x24342 f=x13241', 'Ebmaj7': 'x68786 f=x13241', 'Abmaj7': '4x554x f=1x342x', 'Dbmaj7': 'x46564 f=x13241', 'F#maj7': '2x332x f=1x342x',
    'CM7': 'x32000', 'DM7': 'xx0222', 'GM7': '320002', 'AM7': 'x02120',
    'Asus4': 'x02230 f=x01340', 'Dsus4': 'xx0233 f=xx0134', 'Esus4': '022200 f=023400', 'Gsus4': '330013 f=230014', 'Csus4': 'x33011 f=x34011', 'Bsus4': 'x24452 f=x13341', 'F#sus4': '244422 f=134411', 'Fsus4': '133311 f=134411', 'Bbsus4': 'x13341 f=x12341',
    'Asus2': 'x02200 f=x01200', 'Dsus2': 'xx0230 f=xx0120', 'Esus2': 'xx2452 f=xx1342', 'Csus2': 'x30013 f=x20013', 'Gsus2': '300033 f=200034', 'Bsus2': 'x24422 f=x13411', 'F#sus2': '244211 f=134111',
    'Cadd9': 'x32030 f=x21034', 'Gadd9': '320203 f=210304', 'Dadd9': 'xx0230 f=xx0120', 'Aadd9': 'x02420 f=x01430', 'Eadd9': '022102 f=023104', 'Fadd9': 'xx3213 f=xx3214',
    'C2': 'x32030 f=x21034', 'G2': '320203 f=210304', 'D2': 'xx0230 f=xx0120', 'A2': 'x02200 f=x01200', 'E2': '022102 f=023104', 'F2': 'xx3213 f=xx3214',
    'A/C#': 'x42220 f=x31110', 'D/F#': '2x0232 f=1x0243', 'G/B': 'x20033 f=x10034', 'D/A': 'x00232 f=x00132', 'A/G': '3x2220 f=4x1230', 'G/A': 'x00003 f=x00003', 'C/E': '032010 f=032010', 'C/G': '332010 f=342010', 'F/A': 'x03211 f=x03211', 'E/G#': '4x2100 f=4x2100', 'Am/G': '3x2210 f=3x2410', 'D/C': 'x30232 f=x20143', 'G/D': 'xx0003 f=xx0003', 'Bm/A': 'x04432 f=x02431', 'A7/C#': 'x42020 f=x31020', 'Dm/F': '1x0231 f=1x0231', 'Em/B': 'x22000 f=x12000', 'F/C': 'x33211 f=x34211', 'G/F#': '2x0003 f=1x0003', 'C/D': 'xx0010 f=xx0010', 'D/E': 'xx2232 f=xx1121', 'F/G': '3x3211 f=2x3411', 'Em/D': 'xx0000 f=xx0000', 'B/D#': 'x6444x f=x3111x', 'E/B': 'x22100 f=x23100', 'Bb/D': 'xx0331 f=xx0231', 'Em7/D': 'xx0030', 'Am7/G': '3x2010', 'Asus4/C#': 'x42230', 'Bm7/A': 'x04232', 'F#m/A': 'x04222', 'F#m7/A': 'x04222', 'Dsus4/F#': '2x0233',
    'Bm7b5': 'x2323x f=x1324x', 'C#m7b5': 'x4545x f=x1324x', 'F#m7b5': '2x221x f=2x341x', 'G#m7b5': '4x443x f=2x341x', 'Em7b5': '0x0030', 'Am7b5': 'x0101x', 'Dm7b5': 'xx0111',
    'Bdim': 'x2313x f=x2314x', 'C#dim': 'x4525x f=x1324x', 'Ddim': 'xx0101 f=xx0102', 'Edim': 'xx2353 f=xx1243', 'F#dim': '2x121x f=2x131x', 'G#dim': '4x343x f=2x131x', 'Adim': 'x0121x', 'Bdim7': 'x2313x', 'C#dim7': 'x4535x', 'Ddim7': 'xx0101', 'G#dim7': '4x343x', 'Adim7': 'x01212',
    'Aaug': 'x03221 f=x04231', 'Caug': 'x32110 f=x43120', 'Daug': 'xx0332 f=xx0231', 'Eaug': '032110 f=043120', 'Gaug': '321003 f=321004', 'Faug': 'xx3221 f=xx4231',
    'C6': 'x32210 f=x32410', 'A6': 'x02222 f=x01111', 'D6': 'xx0202 f=xx0102', 'G6': '320000 f=210000', 'E6': '022120 f=023140', 'F6': '1x323x', 'Am6': 'x02212 f=x02314', 'Em6': '022020 f=023040', 'Dm6': 'xx0201 f=xx0201',
    'A9': 'x02423 f=x01324', 'D9': 'x54555 f=x21333', 'E9': '020102 f=020103', 'G9': '320201 f=210301', 'C9': 'x32333 f=x21333', 'B9': 'x21222 f=x21333', 'Am9': 'x02413', 'Em9': '022032', 'Dm9': 'xx0210',
    'Cmaj9': 'x30000 f=x20000', 'Gmaj9': '3x0202', 'Dmaj9': 'xx0220', 'Amaj9': 'x02100', 'Emaj9': '021102',
    'A13': 'x02022', 'E13': '020122', 'G13': '320001', 'D13': 'xx0212',
    'Dm11': 'xx0011', 'Em11': '000000', 'Am11': 'x00010', 'Bm11': 'x20200', 'F#m11': '2x2200', 'C#m11': 'x4x400', 'Gm11': '3x3311', 'Cm11': 'x3x300', 'Dm11/C': 'x30011',
    'Dm7/C': 'x30211', 'Dm/C': 'x30231', 'Am/C': 'x32210', 'Am/E': '002210', 'Am/F#': '2x2210', 'Em/G': '322000', 'Em7/B': 'x22030', 'G7/B': 'x20001', 'C7/E': '0x2310', 'D7/F#': '2x0212', 'A/E': '002220', 'D/B': 'x20232', 'Dsus2/F#': '2x0230', 'G/C': 'x32003', 'Gmaj7/B': 'x20002', 'Cmaj7/E': '032000', 'Asus2/C#': 'x42200', 'Bm/D': 'xx0432', 'Bm/F#': '224432', 'F#m/C#': 'x44222', 'E7/G#': '4x0100', 'B7/D#': 'x6x4x5', 'A7/G': '3x2020', 'Bsus4/A': 'x04452',
  };
  // shape templates for the generator: [frets relative to root fret on E (6th) or A (5th) string]
  const SHAPES = {
    E: { '': '022100', 'm': '022000', '7': '020100', 'm7': '020000', 'maj7': '021100', 'sus4': '022200', 'sus2': 'xx2452', '6': '022120', 'm6': '022020', 'add9': '022102', '9': '020102', 'm9': '020002', 'dim': 'x12020', 'm7b5': '010000', 'aug': '032110', '7sus4': '020200', 'maj9': '021102', '13': '020122' },
    A: { '': 'x02220', 'm': 'x02210', '7': 'x02020', 'm7': 'x02010', 'maj7': 'x02120', 'sus4': 'x02230', 'sus2': 'x02200', '6': 'x02222', 'm6': 'x02212', 'add9': 'x02420', '9': 'x02423', 'm9': 'x02413', 'dim': 'x01212', 'm7b5': 'x0101x', 'aug': 'x03221', '7sus4': 'x02030', 'maj9': 'x02100', '13': 'x02022' },
  };
  const ROOT_FRET_E = { E: 0, F: 1, 'F#': 2, Gb: 2, G: 3, 'G#': 4, Ab: 4, A: 5, 'A#': 6, Bb: 6, B: 7, C: 8, 'C#': 9, Db: 9, D: 10, 'D#': 11, Eb: 11 };
  const ROOT_FRET_A = { A: 0, 'A#': 1, Bb: 1, B: 2, C: 3, 'C#': 4, Db: 4, D: 5, 'D#': 6, Eb: 6, E: 7, F: 8, 'F#': 9, Gb: 9, G: 10, 'G#': 11, Ab: 11 };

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
    return arr.slice(0, 6);
  }
  function voicingFromSpec(spec) {
    let frets;
    if (Array.isArray(spec.frets)) frets = spec.frets.slice(0, 6);
    else if (/^[x0-9]{6}$/i.test(spec.frets)) frets = toFretArray(spec.frets);
    else { const nums = spec.frets.split(/[\s,\-]+/).map(s => (s.toLowerCase() === 'x' ? -1 : parseInt(s, 10))); frets = nums.slice(0, 6); }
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
  function voicing(name, custom) {
    const n = (name || '').trim();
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
    const stringGap = w / 5;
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
    for (let i = 0; i <= 5; i++) S.line(g, left + i * stringGap, top, left + i * stringGap, top + fretGap * 4, { width: 0.7, stroke: '#333' });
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

  global.MstChords = { voicing, drawDiagram, DB, voicingFromSpec };
})(typeof window !== 'undefined' ? window : globalThis);
