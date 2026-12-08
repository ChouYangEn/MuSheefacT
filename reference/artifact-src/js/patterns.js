/* Mustisheet — strum & arpeggio patterns (data adapted from the user's 吉他和弦全書) */
(function (global) {
  'use strict';
  // strum tokens: D=下刷 U=上刷 B=根音 b=第二低音 X=切音 -=空
  const RHYTHMS = [
    { id: 'r4', cat: '入門', name: '基本四拍', meter: '4/4', spb: 2, s: 'D-D-D-D-', acc: [0], bpm: [60, 100] },
    { id: 'r8', cat: '入門', name: '八分音符交替刷', meter: '4/4', spb: 2, s: 'DUDUDUDU', acc: [2, 6], bpm: [60, 110] },
    { id: 'mar', cat: '入門', name: '進行曲／鄉村（碰恰碰恰）', meter: '4/4', spb: 2, s: 'B-D-b-D-', acc: [2, 6], bpm: [80, 130] },
    { id: 'ss', cat: '抒情 Slow Soul', name: 'Slow Soul（慢靈魂）', meter: '4/4', spb: 2, s: 'D-DUD-DU', acc: [2, 6], bpm: [60, 90] },
    { id: 'ssb', cat: '抒情 Slow Soul', name: 'Slow Soul 低音版', meter: '4/4', spb: 2, s: 'B-DUb-DU', acc: [2, 6], bpm: [60, 90] },
    { id: 'ssb2', cat: '抒情 Slow Soul', name: 'Slow Soul 低音版 B（手寫譜）', meter: '4/4', spb: 2, s: 'B-DUD-DU', acc: [2, 6], bpm: [60, 90] },
    { id: 'fr', cat: '輕快 Folk Rock', name: 'Folk Rock（民謠搖滾）', meter: '4/4', spb: 2, s: 'D-DU-UDU', acc: [2, 6], bpm: [70, 120] },
    { id: 'frb', cat: '輕快 Folk Rock', name: 'Folk Rock 低音版 ★', meter: '4/4', spb: 2, s: 'B-DU-UDU', acc: [2, 6], bpm: [70, 120], mine: true },
    { id: 'frx', cat: '輕快 Folk Rock', name: 'Folk Rock 切音版', meter: '4/4', spb: 2, s: 'D-XU-UXU', acc: [2, 6], bpm: [80, 120] },
    { id: 'b16', cat: '16 Beat', name: '16 Beat 基本練習', meter: '4/4', spb: 4, s: 'DUDUDUDUDUDUDUDU', acc: [4, 12], bpm: [55, 80] },
    { id: 'ref16', cat: '16 Beat', name: '16 Beat 入門（講義）', meter: '4/4', spb: 4, s: 'B---D-DUB---D-DU', acc: [4, 12], bpm: [55, 85] },
    { id: 'f16', cat: '16 Beat', name: '16 Beat Folk', meter: '4/4', spb: 4, s: 'D-DU-UDUD-DU-UDU', acc: [4, 12], bpm: [55, 80] },
    { id: 'w16a', cat: '16 Beat', name: '16 Beat 進階 A（老師白板）', meter: '4/4', spb: 4, s: 'B---D-DU-UD-D-DU', acc: [4, 12], bpm: [55, 80] },
    { id: 'w16b', cat: '16 Beat', name: '16 Beat 進階 B（老師白板）', meter: '4/4', spb: 4, s: 'B---D--U-UD-D-DU', acc: [4, 12], bpm: [55, 80] },
    { id: 'w16c', cat: '16 Beat', name: '16 Beat 進階 C（手寫譜）', meter: '4/4', spb: 4, s: 'B---D-DU--U-D-DU', acc: [4, 12], bpm: [55, 80] },
    { id: 'w16d', cat: '16 Beat', name: '16 Beat 進階 D（連續型）', meter: '4/4', spb: 4, s: 'B-DUD-DU-UDUD-DU', acc: [4, 12], bpm: [55, 76] },
    { id: 'w16e', cat: '16 Beat', name: '16 Beat 切音型', meter: '4/4', spb: 4, s: 'B-DUX-DU-UDUX-DU', acc: [4, 12], bpm: [55, 80] },
    { id: 'w', cat: '三拍・6/8', name: 'Waltz 華爾滋（蹦恰恰）', meter: '3/4', spb: 2, s: 'B-D-D-', acc: [0], bpm: [80, 130] },
    { id: 'wv', cat: '三拍・6/8', name: 'Waltz 變化（蹦 恰 恰拉）', meter: '3/4', spb: 2, s: 'B-D-DU', acc: [0], bpm: [80, 130] },
    { id: 'wf', cat: '三拍・6/8', name: 'Waltz 流動版', meter: '3/4', spb: 2, s: 'B-DUDU', acc: [0], bpm: [80, 120] },
    { id: '68', cat: '三拍・6/8', name: '6/8 拍（低音型）', meter: '6/8', spb: 1, s: 'BDDbDD', acc: [0, 3], bpm: [90, 130] },
    { id: 'rk8', cat: '其他風格', name: '流行搖滾切音（恰 切拉）', meter: '4/4', spb: 2, s: 'D-XUD-XU', acc: [2, 6], bpm: [80, 130] },
    { id: 'ska', cat: '其他風格', name: '反拍（Reggae／Ska）', meter: '4/4', spb: 2, s: '-U-U-U-U', acc: [], bpm: [80, 140] },
    { id: 'sr', cat: '其他風格', name: 'Slow Rock（慢搖滾，三連音）', meter: '4/4', spb: 3, s: 'BDDDDDbDDDDD', acc: [3, 9], bpm: [50, 70] },
    { id: 'sh', cat: '其他風格', name: 'Shuffle（搖擺）', meter: '4/4', spb: 2, s: 'D-DUDUDU', acc: [2, 6], bpm: [80, 130], swing: true },
  ];
  // arpeggio tokens: T=拇指(根音弦) t=第二低音 1 2 3=第3 2 1弦 P=T+3 同時 -=不撥
  const PICKS = [
    { id: 'p1', name: 'T1213121（最常見）', seq: 'T1213121', meter: '4/4', use: '八拍一個和弦，大部分抒情歌都能用。' },
    { id: 'p4', name: 'T123 ·121（講義參考指法）', seq: 'T123-121', meter: '4/4', use: '第 3 拍留白，多一點呼吸。' },
    { id: 'p2', name: 'T123 T123（基本交替）', seq: 'T123T123', meter: '4/4', use: '一拍一拍往上爬，最好練。' },
    { id: 'p9', name: 'T123 t123（低音交替）', seq: 'T123t123', meter: '4/4', use: '第 3 拍改彈第二個低音，像有貝斯在走。' },
    { id: 'p3', name: 'T2123212（綿密）', seq: 'T2123212', meter: '4/4', use: '音一直繞，適合慢歌主歌。' },
    { id: 'p8', name: 'T · 1 · 2 · 3 ·（慢板）', seq: 'T-1-2-3-', meter: '4/4', use: '每拍一個音；很慢的歌。' },
    { id: 'p7', name: 'T12 T12 T12 T12（Slow Rock）', seq: 'T12T12T12T12', meter: '4/4', spb: 3, use: '每拍三個音。' },
    { id: 'p5', name: 'T12321（華爾滋）', seq: 'T12321', meter: '3/4', use: '三拍子的歌。' },
    { id: 'p6', name: 'T12312（6/8 搖籃）', seq: 'T12312', meter: '6/8', spb: 1, use: '6/8 的聖詩、慢歌。' },
    { id: 'p10', name: 'TT12（拇指連兩個低音）', seq: 'Tt12Tt12', meter: '4/4', use: '鄉村、民謠常用。' },
    { id: 'p11', name: 'TT12 · TT21（來回）', seq: 'Tt12Tt21', meter: '4/4', use: '後半小節 1、2 倒過來。' },
    { id: 'p12', name: 'Travis 交替低音（T1t2 T1t2）', seq: 'T1t2T1t2', meter: '4/4', use: '拇指像貝斯一樣一直走。' },
    { id: 'p13', name: 'Travis 加 pinch（P2t1 T2t1）', seq: 'P2t1T2t1', meter: '4/4', use: '第 1 拍拇指和無名指同時撥。' },
    { id: 'p14', name: 'Travis 切分（T·t1 T2t1）', seq: 'T-t1T2t1', meter: '4/4', use: '第 1 拍後半留白，比較跳。' },
    { id: 'p15', name: '16 分 T121 t121（細碎）', seq: 'T121t121T121t121', meter: '4/4', spb: 4, use: '每拍四個音，很流動。' },
    { id: 'p16', name: '16 分 T123 2123', seq: 'T1232123t1232123', meter: '4/4', spb: 4, use: '每兩拍爬上去再下來。' },
  ];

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

  global.MstPatterns = { RHYTHMS, PICKS, parsePattern, stepTicksOf, sliceForChord, arpBarSteps, strumById, pickById, fits, strumSymbol };
})(typeof window !== 'undefined' ? window : globalThis);
