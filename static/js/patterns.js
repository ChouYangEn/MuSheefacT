/* MuSheetfacT — strum & arpeggio patterns. Pattern lists come from data/patterns.json (MstPatterns.load). */
(function (global) {
  'use strict';
  // strum tokens: D=下刷 U=上刷 B=根音 b=第二低音 X=切音 -=空
  // arpeggio tokens: T=拇指(根音弦) t=第二低音 1 2 3=第3 2 1弦 P=T+3 同時 -=不撥
  const RHYTHMS = [], PICKS = [];
  function load(d) {
    if (!d) throw new Error('MstPatterns.load: missing patterns data');
    RHYTHMS.length = 0; PICKS.length = 0;
    (d.strums || d.rhythms || []).forEach(r => RHYTHMS.push(Object.assign({}, r)));
    (d.picks || []).forEach(p => PICKS.push(Object.assign({}, p)));
    return api;
  }

  /** Parse a pattern string into slots per beat. Returns {tokens, spb, beats, swing}.
   *  spb inferred from length and meter when not given: 4/4 → 8 → spb 2, 16 → 4, 12 → 3; 3/4 → 6 → 2, 12 → 4; 6/8 → 6 → 1 */
  function parsePattern(str, time, spbHint) {
    const tokens = Array.from((str || '').replace(/[\s|]/g, ''));
    const beats = time ? (time.den === 8 ? time.num : time.num) : 4;
    let spb = spbHint;
    if (!spb) {
      if (time && time.den === 8) spb = tokens.length === beats ? 1 : Math.max(1, Math.round(tokens.length / beats));
      else spb = Math.max(1, Math.round(tokens.length / beats));
    }
    return { tokens, spb, beats, slotTicks: 48 / spb };
  }
  /** ticks per pattern step: a quarter / spb (6/8: an eighth / spb) */
  function stepTicksOf(pattern, timeSig) {
    const spb = (pattern && pattern.spb) || 2;
    return 48 / spb * (timeSig && timeSig.den === 8 ? 0.5 : 1);
  }
  /** Arpeggio slice for one chord. The pattern is laid out on the bar's step grid (step k at k*stepTicks
   *  from the bar start); a chord occupying [startTick, startTick+lenTicks) gets the grid steps inside that
   *  span and plays the FIRST N steps of the pattern (a chord change is a new bass → restart at T).
   *  pattern: {tokens, spb} or a string. Returns [{tick (from bar start), tok, i (index in slice)}]. */
  function sliceForChord(pattern, startTick, lenTicks, timeSig) {
    const pp = typeof pattern === 'string' ? parsePattern(pattern, timeSig) : pattern;
    const toks = (pp && pp.tokens) || [];
    if (!toks.length || !(lenTicks > 0)) return [];
    const st = stepTicksOf(pp, timeSig), end = startTick + lenTicks;
    const out = [];
    for (let k = Math.max(0, Math.ceil((startTick - 0.5) / st)); k * st < end - 0.5; k++) out.push({ tick: k * st, tok: toks[out.length % toks.length], i: out.length });
    return out;
  }
  /** All arpeggio steps of a bar: chordTicks = ticks where a chord starts (0 is implied: the bar always starts
   *  a slice, with the carried chord if none is written there). Returns [{tick, tok, i, seg}] with seg = index
   *  of the slice (0 = the one starting at tick 0). */
  function arpBarSteps(pattern, chordTicks, barTicks, timeSig) {
    const starts = [0].concat((chordTicks || []).filter(t => t > 0.5 && t < barTicks - 0.5)).sort((a, b) => a - b)
      .filter((t, i, a) => i === 0 || t - a[i - 1] > 0.5);
    const out = [];
    starts.forEach((s, si) => sliceForChord(pattern, s, (si + 1 < starts.length ? starts[si + 1] : barTicks) - s, timeSig).forEach(x => { x.seg = si; out.push(x); }));
    return out;
  }
  /** Strum steps of one bar (the pattern cycles per bar) → [{tick, tok, i}]. A pickup bar (spec §8) plays the
   *  TAIL of the pattern: the steps of a full bar of fullTicks that fall in its last barTicks. Same as
   *  mst/patterns.py strum_bar_steps. */
  function strumBarSteps(pattern, barTicks, timeSig, pickup, fullTicks) {
    const pp = typeof pattern === 'string' ? parsePattern(pattern, timeSig) : pattern;
    const toks = (pp && pp.tokens) || [];
    if (!toks.length || !(barTicks > 0)) return [];
    const st = stepTicksOf(pp, timeSig);
    const off = pickup ? Math.max(0, (fullTicks || barTicks) - barTicks) : 0;
    const out = [];
    for (let k = off ? Math.ceil((off - 0.5) / st) : 0; k * st - off < barTicks - 0.5; k++) out.push({ tick: k * st - off, tok: toks[k % toks.length], i: k });
    return out;
  }
  function strumById(id) { return RHYTHMS.find(r => r.id === id) || null; }
  function pickById(id) { return PICKS.find(p => p.id === id) || null; }
  /** meter-compatible patterns for a time signature */
  function fits(p, time) {
    const m = p.meter;
    if (time.den === 8) return m === '6/8';
    if (time.num === 3) return m === '3/4';
    if (time.num === 2) return m === '4/4' || m === '2/4';
    return m === '4/4';
  }
  const STRUM_SYM = { D: '↓', U: '↑', B: 'X', b: 'x', X: '切', '-': '·' };
  function strumSymbol(t, tw) { if (tw) { if (t === 'D') return '↑'; if (t === 'U') return '↓'; } return STRUM_SYM[t] || t; }

  const api = { load, RHYTHMS, PICKS, parsePattern, stepTicksOf, sliceForChord, arpBarSteps, strumBarSteps, strumById, pickById, fits, strumSymbol };
  global.MstPatterns = api;
})(typeof window !== 'undefined' ? window : globalThis);
