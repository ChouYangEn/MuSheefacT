/* MuSheefacT — music theory helpers (keys, pitches, chords, transposition).
   Knowledge tables (chord intervals, quality aliases, key spellings…) come from data/theory.json via MstTheory.load(). */
(function (global) {
  'use strict';
  const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
  // Tables below are filled by load(theoryJson) (data/theory.json). Only pure music arithmetic stays in code.
  let SHARP_NAMES = [], FLAT_NAMES = [];
  let FLAT_KEYS = new Set();
  let KEY_SIG_SHARPS = {};
  let CHORD_INTERVALS = {}, QUALITY_ALIASES = {};
  let TRANSPOSE_KEY_NAMES = { major: [], minor: [] };
  let loaded = false;
  function load(d) {
    if (!d) throw new Error('MstTheory.load: missing theory data');
    SHARP_NAMES = d.sharp_names.slice(); FLAT_NAMES = d.flat_names.slice();
    FLAT_KEYS = new Set(d.flat_keys || []);
    KEY_SIG_SHARPS = Object.assign({}, d.key_sig_sharps);
    CHORD_INTERVALS = Object.assign({}, d.chord_intervals);
    QUALITY_ALIASES = Object.assign({}, d.quality_aliases);
    TRANSPOSE_KEY_NAMES = { major: (d.transpose_key_names && d.transpose_key_names.major) || SHARP_NAMES, minor: (d.transpose_key_names && d.transpose_key_names.minor) || SHARP_NAMES };
    loaded = true;
    Object.assign(api, { KEY_SIG_SHARPS, SHARP_NAMES, FLAT_NAMES, CHORD_INTERVALS, QUALITY_ALIASES, TRANSPOSE_KEY_NAMES });
    return api;
  }

  function accValue(acc) {
    if (!acc) return 0;
    let v = 0;
    for (const ch of acc) { if (ch === '#') v++; else if (ch === 'b') v--; }
    return v;
  }
  function accString(v) {
    if (v > 0) return '#'.repeat(v);
    if (v < 0) return 'b'.repeat(-v);
    return '';
  }
  function mod(n, m) { return ((n % m) + m) % m; }

  /** Parse a key string like "D", "Bb", "F#m" → {tonic:'D', mode:'major'|'minor', pc, letter, acc, relMajor} */
  function parseKey(str) {
    const m = /^([A-Ga-g])([#b]*)(m|min|minor|M|maj|major)?$/.exec((str || 'C').trim());
    if (!m) return parseKey('C');
    const letter = m[1].toUpperCase();
    const acc = m[2] || '';
    const mode = (m[3] && /^(m|min|minor)$/.test(m[3])) ? 'minor' : 'major';
    const pc = mod(LETTER_PC[letter] + accValue(acc), 12);
    const tonic = letter + acc;
    const key = { tonic, mode, pc, letter, acc, name: tonic + (mode === 'minor' ? 'm' : '') };
    // relative major (for degree mapping): minor → +3 semitones
    if (mode === 'minor') {
      const relPc = mod(pc + 3, 12);
      const relLetterIdx = mod(LETTERS.indexOf(letter) + 2, 7);
      const relLetter = LETTERS[relLetterIdx];
      const relAcc = accString(mod(relPc - LETTER_PC[relLetter] + 6, 12) - 6);
      key.relMajor = { tonic: relLetter + relAcc, pc: relPc, letter: relLetter, acc: relAcc };
    } else {
      key.relMajor = { tonic, pc, letter, acc };
    }
    key.useFlats = FLAT_KEYS.has(key.name) || (key.mode === 'major' && KEY_SIG_SHARPS[key.tonic] < 0);
    return key;
  }

  /** Degree (1-7) + accidental + octave offset → absolute note {letter, acc, octave, midi, vfKey} in the given key (uses relative major for minor). */
  function degreeToPitch(key, degree, accidental, octaveShift) {
    const rel = key.relMajor;
    const tonicLetterIdx = LETTERS.indexOf(rel.letter);
    const letterIdx = mod(tonicLetterIdx + degree - 1, 7);
    const letter = LETTERS[letterIdx];
    const wrap = Math.floor((tonicLetterIdx + degree - 1) / 7); // crossed B→C
    const targetPc = mod(rel.pc + MAJOR_STEPS[degree - 1] + accValue(accidental), 12);
    let accV = targetPc - LETTER_PC[letter];
    accV = mod(accV + 6, 12) - 6; // -6..5
    // tonic degree 1 sits in octave 4 (C4..B4 range for tonic letter)
    const octave = 4 + wrap + (octaveShift || 0);
    const midi = 12 * (octave + 1) + LETTER_PC[letter] + accV;
    return { letter, acc: accString(accV), accValue: accV, octave, midi, vfKey: (letter + accString(accV)).toLowerCase() + '/' + octave };
  }

  /** Inverse of degreeToPitch: express an absolute pitch (from degreeToPitch) as {degree, acc, oct} relative to refKey
   *  (relative major for minor keys; tonic letter in octave 4 = oct 0). Spelling follows the pitch's letter when that gives
   *  a plain ♯/♭ degree, otherwise a chromatic default (♭ of the upper degree when preferFlats, else ♯ of the lower). */
  function pitchToDegree(refKey, pitch, preferFlats) {
    const rel = refKey.relMajor;
    const pc = mod(pitch.midi, 12);
    let degree = mod(LETTERS.indexOf(pitch.letter) - LETTERS.indexOf(rel.letter), 7) + 1;
    let accV = mod(pc - rel.pc - MAJOR_STEPS[degree - 1] + 6, 12) - 6;
    const ugly = Math.abs(accV) > 1 || (accV === 1 && (degree === 3 || degree === 7)) || (accV === -1 && (degree === 4 || degree === 1));
    if (ugly) {
      const iv = mod(pc - rel.pc, 12);
      const di = MAJOR_STEPS.indexOf(iv);
      if (di >= 0) { degree = di + 1; accV = 0; }
      else if (preferFlats) { degree = MAJOR_STEPS.indexOf(iv + 1) + 1; accV = -1; }
      else { degree = MAJOR_STEPS.indexOf(iv - 1) + 1; accV = 1; }
    }
    const acc = accString(accV);
    const oct = Math.round((pitch.midi - degreeToPitch(refKey, degree, acc, 0).midi) / 12);
    return { degree, acc, oct };
  }

  /** Parse chord symbol like "A/C#", "Em7(C)", "Bm7b5", "Dsus4", "N.C." */
  function parseChord(sym) {
    const s = (sym || '').trim();
    const out = { raw: s, root: null, acc: '', quality: '', bass: null, alt: null, nc: false };
    if (!s || /^n\.?c\.?$/i.test(s)) { out.nc = true; return out; }
    let main = s, alt = null;
    const pm = /^(.*?)\(([^()]*)\)\s*$/.exec(s);
    if (pm && /^[A-G]/.test(pm[2])) { main = pm[1]; alt = pm[2]; }
    const m = /^([A-G])([#b]*)((?:[^/]|\/(?![A-G]))*)(?:\/([A-G][#b]*))?$/.exec(main); // "/" is a bass only before A-G (C6/9)
    if (!m) { out.unparsed = true; return out; }
    out.root = m[1]; out.acc = m[2] || ''; out.quality = m[3] || ''; out.bass = m[4] || null;
    out.pc = mod(LETTER_PC[out.root] + accValue(out.acc), 12);
    if (out.bass) { const b = /^([A-G])([#b]*)$/.exec(out.bass); out.bassPc = mod(LETTER_PC[b[1]] + accValue(b[2]), 12); }
    if (alt) out.alt = parseChord(alt);
    return out;
  }

  function chordToString(c) {
    if (!c || c.nc) return c && c.raw ? c.raw : 'N.C.';
    if (c.unparsed) return c.raw;
    let s = c.root + c.acc + c.quality;
    if (c.bass) s += '/' + c.bass;
    if (c.alt) s += '(' + chordToString(c.alt) + ')';
    return s;
  }

  function pcToName(pc, useFlats) { return (useFlats ? FLAT_NAMES : SHARP_NAMES)[mod(pc, 12)]; }

  /** Spell pitch class `pc` on a letter that is `letterOffset` letters above the target key's letter;
   *  falls back to the key's accidental preference when the result would be ugly (double accidentals, E#, Cb…). */
  function spell(pc, letterOffset, fromKey, toKey) {
    if (fromKey && toKey) {
      const li = mod(LETTERS.indexOf(toKey.relMajor.letter) + letterOffset, 7);
      const letter = LETTERS[li];
      const accV = mod(pc - LETTER_PC[letter] + 6, 12) - 6;
      const name = letter + accString(accV);
      if (Math.abs(accV) <= 1 && !/^(E#|B#|Cb|Fb)$/.test(name)) return name;
    }
    return pcToName(pc, toKey ? toKey.useFlats : false);
  }

  /** Transpose a parsed chord by n semitones. fromKey/toKey (optional) give letter-preserving spelling. */
  function transposeChord(c, semis, toKey, fromKey) {
    if (!c || c.nc || c.unparsed) return c;
    const out = Object.assign({}, c);
    const pc = mod(c.pc + semis, 12);
    const off = fromKey ? mod(LETTERS.indexOf(c.root) - LETTERS.indexOf(fromKey.relMajor.letter), 7) : null;
    const name = spell(pc, off, fromKey, toKey);
    out.root = name[0]; out.acc = name.slice(1); out.pc = pc;
    if (c.bass) {
      const bpc = mod(c.bassPc + semis, 12);
      const boff = fromKey ? mod(LETTERS.indexOf(c.bass[0]) - LETTERS.indexOf(fromKey.relMajor.letter), 7) : null;
      out.bass = spell(bpc, boff, fromKey, toKey); out.bassPc = bpc;
    }
    if (c.alt) out.alt = transposeChord(c.alt, semis, toKey, fromKey);
    out.raw = chordToString(out);
    return out;
  }

  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  /** Roman-numeral / Nashville representation of a chord in a key */
  function chordToNumeral(c, key, style) {
    if (!c || c.nc || c.unparsed) return c ? c.raw : '';
    const tonicPc = key.pc; // numerals relative to the actual key (minor keys: i, iv...)
    const useMinorMap = key.mode === 'minor';
    const steps = useMinorMap ? [0, 2, 3, 5, 7, 8, 10] : MAJOR_STEPS;
    function degOf(pc) {
      const iv = mod(pc - tonicPc, 12);
      let idx = steps.indexOf(iv);
      if (idx >= 0) return { deg: idx + 1, acc: '' };
      // minor: raised 3 / 6 / 7 (harmonic & melodic minor: C# F# G# in Am) are written #III #vi #vii
      if (useMinorMap) for (const i of [2, 5, 6]) { if (mod(steps[i] + 1, 12) === iv) return { deg: i + 1, acc: '#' }; }
      // chromatic: prefer flat of the next degree (never "b1")
      for (let i = 1; i < 7; i++) {
        if (mod(steps[i] - 1, 12) === iv) return { deg: i + 1, acc: 'b' };
      }
      for (let i = 0; i < 7; i++) {
        if (mod(steps[i] + 1, 12) === iv) return { deg: i + 1, acc: '#' };
      }
      return { deg: 1, acc: '' };
    }
    const r = degOf(c.pc);
    const q = c.quality || '';
    const isMinor = /^(m|min|-)(?!aj)/.test(q);
    const isDim = /^(dim|°|o)/.test(q) || /m7b5/.test(q) || /ø/.test(q);
    let text;
    if (style === 'nashville') {
      text = r.acc + r.deg + q;
    } else {
      let rn = ROMAN[r.deg - 1];
      let rest = q;
      if (isMinor || isDim) { rn = rn.toLowerCase(); if (isMinor) rest = q.replace(/^(m|min|-)/, ''); }
      text = r.acc + rn + rest;
    }
    if (c.bass) {
      const b = degOf(c.bassPc);
      text += '/' + b.acc + (style === 'nashville' ? b.deg : ROMAN[b.deg - 1]);
    }
    if (c.alt) text += '(' + chordToNumeral(c.alt, key, style) + ')';
    return text;
  }

  /** Pretty chord text using ♯ ♭ glyphs */
  function prettyChord(s) { return (s || '').replace(/#/g, '♯').replace(/b(?![a-z])/g, (m, off, str) => '♭'); }
  // safer pretty: only replace accidentals right after a root letter or at bass
  function prettyChordName(s) {
    return (s || '').replace(/([A-G])#/g, '$1♯').replace(/([A-G])b/g, '$1♭');
  }

  /** Key name after transposition (semitone shift) */
  function transposeKey(key, semis) {
    const pc = mod(key.pc + semis, 12);
    // choose spelling: prefer the conventional key names
    const name = (key.mode === 'minor' ? TRANSPOSE_KEY_NAMES.minor : TRANSPOSE_KEY_NAMES.major)[pc];
    return parseKey(name + (key.mode === 'minor' ? 'm' : ''));
  }

  /** A chord name typed or shown in `fromKey`, rewritten for `toKey` (letter-preserving spelling; `(G)` stays optional).
   *  N.C. / empty and equal keys come back unchanged; null = not readable as a chord, so it cannot be moved. */
  function rekeyChordName(name, fromKey, toKey) {
    const s = (name || '').trim(), semis = keyDistance(fromKey, toKey);
    if (!s || !semis) return s;
    const om = /^\((.*)\)$/.exec(s), c = parseChord(om ? om[1] : s);
    if (c.nc) return s;
    if (c.unparsed || !c.root || (c.alt && c.alt.unparsed)) return null;
    const out = chordToString(transposeChord(c, semis, toKey, fromKey));
    return om ? '(' + out + ')' : out;
  }

  /** Semitone distance between keys (a → b), in -6..5 for display but used mod 12 */
  function keyDistance(a, b) { return mod(b.pc - a.pc, 12); }

  /* ---------- chord tones ---------- */
  // quality → semitone intervals (root = 0); written forms normalised by normalizeQuality()
  // CHORD_INTERVALS / QUALITY_ALIASES: see load()
  function normalizeQuality(q) {
    q = (q || '').trim().replace(/[()]/g, '');
    if (QUALITY_ALIASES.hasOwnProperty(q)) return QUALITY_ALIASES[q];
    if (CHORD_INTERVALS.hasOwnProperty(q)) return q;
    // strip "omit"/"no" parts and unknown tails
    const base = q.replace(/(omit|no)\d+/g, '');
    if (CHORD_INTERVALS.hasOwnProperty(base)) return base;
    const m = /^(m|maj|sus|add|dim|aug)?(\d+)?/.exec(base);
    if (m) { const g = (m[1] || '') + (m[2] || ''); if (CHORD_INTERVALS.hasOwnProperty(g)) return g; if (m[1] === 'm') return 'm'; }
    return '';
  }
  /** Chord tones as pitch classes (and intervals), bass pc separate. */
  function chordTones(parsed) {
    if (!parsed || parsed.nc || parsed.unparsed || parsed.root == null) return null;
    const q = normalizeQuality(parsed.quality);
    const ivs = CHORD_INTERVALS[q] || CHORD_INTERVALS[''];
    return { quality: q, intervals: ivs, pcs: ivs.map(i => mod(parsed.pc + i, 12)), rootPc: parsed.pc, bassPc: parsed.bass ? parsed.bassPc : parsed.pc };
  }

  /** MIDI number of a degree pitch (convenience for stacked notes / players) */
  function degreeMidi(key, degree, acc, oct) { return degreeToPitch(key, degree, acc, oct).midi; }
  const api = { load, get loaded() { return loaded; }, parseKey, degreeToPitch, degreeMidi, pitchToDegree, parseChord, chordToString, transposeChord, chordToNumeral, prettyChordName, transposeKey, rekeyChordName, keyDistance, pcToName, mod, KEY_SIG_SHARPS, LETTERS, SHARP_NAMES, FLAT_NAMES, CHORD_INTERVALS, QUALITY_ALIASES, TRANSPOSE_KEY_NAMES, normalizeQuality, chordTones, accValue, accString };
  global.MstTheory = api;
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof module !== 'undefined') module.exports = globalThis.MstTheory;
