/* MuSheefacT — guitar charts on a beat grid.
   吉他譜 (chart): bars, evenly spaced beats, strum symbols or slashes, chord changes marked, lyrics on their beats.
   吉他分散譜 (arp): the same grid as a 6-line TAB with the picking pattern written out per chord.
   Both are used only for lines that carry melody/rhythm; chord-lyric-only lines keep the flow layout. */
(function (global) {
  'use strict';
  const T = global.MstTheory, S = global.MstSvg, R = global.MstRender, H = R._, C = global.MstChords;
  const Q = 48;
  const STRUM_SYM = { D: '↓', U: '↑', B: 'B', b: 'b', X: '×', '-': '·' };
  const MARG_L = 10, MARG_R = 8;

  function beatTicksOf(tsig) { return tsig.den === 8 ? Q / 2 * 3 : Q; }
  function lyricWidth(n, px) { let w = 0; (n.lyric || []).forEach(l => { if (l && l.text) w = Math.max(w, S.measure(l.text, px, S.FONT_SANS)); }); return w; }

  /** evenly spaced beats; the beat width is the widest a lyric syllable group needs anywhere on the line */
  function beatLayout(song, measures, extras, pattern, minBeatW) {
    const info = measures.map(m => {
      const tsig = m.time || song.time, bt = beatTicksOf(tsig);
      const full = tsig.num * (Q * 4 / tsig.den);
      const mTicks = m.ticks > 0 ? m.ticks : full;   // a pickup bar keeps its real length
      const nBeats = Math.max(1, mTicks / bt);
      return { m, tsig, bt, mTicks, nBeats, full };
    });
    let beatW = minBeatW;
    info.forEach(inf => {
      // lyric need per beat: syllables whose tick falls inside the beat, plus their width
      for (let b = 0; b < Math.ceil(inf.nBeats); b++) {
        let need = 0;
        inf.m.notes.forEach(n => { if (n.tick >= b * inf.bt && n.tick < (b + 1) * inf.bt) need += lyricWidth(n, 14) + 3; });
        beatW = Math.max(beatW, need);
      }
      if (pattern) beatW = Math.max(beatW, (pattern.spb || 2) * 13);
    });
    const totalBeats = info.reduce((a, i) => a + i.nBeats, 0);
    const fixed = info.reduce((a, i, k) => a + MARG_L + MARG_R + (extras[k] || 0), 0);
    const wantedBeat = beatW; // what the content asks for before any squeezing
    if (fixed + beatW * totalBeats > H.CONTENT_W) beatW = Math.max(18, (H.CONTENT_W - fixed) / totalBeats);
    else beatW = (H.CONTENT_W - fixed) / totalBeats; // stretch to the margin like every other view
    let x = 0;
    info.forEach((inf, k) => {
      inf.x0 = x; inf.innerL = x + MARG_L + (extras[k] || 0); inf.beatW = beatW;
      inf.x1 = inf.innerL + inf.nBeats * beatW + MARG_R;
      inf.xOf = t => inf.innerL + Math.min(inf.mTicks, Math.max(0, t)) / inf.bt * beatW;
      x = inf.x1;
    });
    // tell the system block when the row had to be squeezed below what it needs or runs past the page edge
    info.wantedBeat = wantedBeat; info.beatW = beatW;
    info.overflow = info.length ? info[info.length - 1].x1 - H.CONTENT_W : 0;
    return info;
  }

  function drawBar(g, x, top, bot, type) {
    const mid = (top + bot) / 2;
    const dots = (dx) => { S.circle(g, x + dx, mid - 3, 1.6); S.circle(g, x + dx, mid + 3, 1.6); };
    switch (type) {
      case '||': S.line(g, x - 2, top, x - 2, bot, { width: 1 }); S.line(g, x + 1, top, x + 1, bot, { width: 2.2 }); break;
      case '|]': S.line(g, x - 2, top, x - 2, bot, { width: 1 }); S.line(g, x + 1, top, x + 1, bot, { width: 2.2 }); break;
      case '|:': S.line(g, x - 1, top, x - 1, bot, { width: 2.2 }); S.line(g, x + 2, top, x + 2, bot, { width: 1 }); dots(6); break;
      case ':|': S.line(g, x + 1, top, x + 1, bot, { width: 2.2 }); S.line(g, x - 2, top, x - 2, bot, { width: 1 }); dots(-6); break;
      case ':|:': S.line(g, x, top, x, bot, { width: 2.2 }); S.line(g, x - 3, top, x - 3, bot, { width: 1 }); S.line(g, x + 3, top, x + 3, bot, { width: 1 }); dots(-7); dots(7); break;
      default: S.line(g, x, top, x, bot, { width: 1 });
    }
  }

  /** shared: chords, directions, voltas, lyrics, positions. rowTop/rowBot = the beat row box; lyricY0 = first lyric baseline */
  function drawCommon(g, song, line, info, dc, opts, pageIdx, pageY, h, chordY, rowTop, rowBot, lyricY0, verseGap) {
    let lastChordRight = -1e9;
    const dirOcc = []; // chord labels + directions above this row: [{x0, x1, row}]
    const chordTicksOf = m => m.chords.filter(c => !c.atEnd).map(c => c.tick);
    info.forEach((inf, mi) => {
      const m = inf.m, x0 = inf.x0, x1 = inf.x1;
      drawBar(g, x0, rowTop, rowBot, (mi === 0 && (!m.barStart || m.barStart === '|')) ? '|' : m.barStart || '|');
      if (mi === info.length - 1) drawBar(g, x1, rowTop, rowBot, m.barEnd || '|');
      if (m.timeChange) S.text(g, x0 + 3, rowTop - 2, `${m.time.num}/${m.time.den}`, { size: 10, weight: 'bold' });
      // chord names + how many beats each lasts
      const cts = chordTicksOf(m);
      m.chords.forEach(ch => {
        const label = dc.label(ch.parsed);
        const cw = S.measure(label, 13, S.FONT_CHORD, 'bold');
        // the ×beats tag after a chord counts as part of its width, so both stay inside the page
        let spanTxt = '';
        if (!ch.atEnd && cts.length > 1) {
          const next = cts.filter(t => t > ch.tick).sort((a, b) => a - b)[0];
          const span = ((next != null ? next : inf.mTicks) - ch.tick) / inf.bt;
          if (span > 0) spanTxt = '×' + (Number.isInteger(span) ? span : span.toFixed(1));
        }
        const tagW = spanTxt ? S.measure(spanTxt, 8.5, S.FONT_SANS) + 2 : 0;
        let cx2 = ch.atEnd ? x1 - cw - 4 : inf.xOf(ch.tick) - 4;
        if (cx2 < lastChordRight + 5) cx2 = lastChordRight + 5;
        if (cx2 + cw + tagW > H.CONTENT_W + 2) cx2 = Math.max(lastChordRight + 3, H.CONTENT_W + 2 - cw - tagW);
        ch._pos = { page: pageIdx, x: cx2 + H.PAGE.mx, y: pageY + H.PAGE.mt + chordY };
        lastChordRight = cx2 + H.chordText(g, cx2, chordY, label, { size: 13, halo: true });
        dirOcc.push({ x0: cx2, x1: lastChordRight, row: 0 });
        if (spanTxt && cx2 + cw + tagW <= H.CONTENT_W + 2) { S.text(g, cx2 + cw + 2, chordY - 1, spanTxt, { size: 8.5, fill: '#8a6d3b' }); lastChordRight += tagW; } // no room at the edge: the tag is only a hint, drop it
      });
      // change markers where a chord lands
      cts.forEach(t => { const px = inf.xOf(t); S.path(g, `M${px - 3},${rowTop - 6} L${px + 3},${rowTop - 6} L${px},${rowTop - 2} Z`, { fill: '#8a2a1a' }); });
      m.directions.forEach(d => {
        const ds = H.dirStyle ? H.dirStyle(d, 'chart') : { text: d.text, italic: true, size: 12 };
        if (d.kind === 'breath') S.text(g, inf.xOf(d.tick) - 4, rowTop - 2, ds.text, { size: 13, weight: 'bold', family: S.FONT_SERIF });
      });
      H.drawDirections(g, H.placeDirections(m.directions.map(d => d.kind === 'dynamic' ? Object.assign({}, d, { kind: 'text' }) : d), x0, x1, inf.xOf, dirOcc, (d, ds) => ds.size, 'chart'), chordY, 12);
      if (m.volta) { const y = rowTop - 12; if (!m.voltaCont) S.line(g, x0 + 2, y, x0 + 2, y + 8); S.line(g, m.voltaCont ? x0 : x0 + 2, y, x1 - 2, y); if (m.barEnd === ':|' || m.barEnd === '||') S.line(g, x1 - 2, y, x1 - 2, y + 8); if (!m.voltaCont) S.text(g, x0 + 6, y + 7, m.volta, { size: 10, weight: 'bold' }); }
      // lyrics on their beats; underline where a chord lands (the familiar chord-chart cue)
      m.notes.forEach(n => {
        const nx = inf.xOf(n.tick);
        n._jx = nx;
        n._pos = { page: pageIdx, x: nx + H.PAGE.mx, y: pageY + H.PAGE.mt + rowBot, sysTop: pageY + H.PAGE.mt, sysH: h, headY: pageY + H.PAGE.mt + lyricY0 - 6, w: Math.max(14, Math.min(24, inf.beatW * n.ticks / inf.bt)) };
        n._lyricPos = [];
        if (opts.showLyrics === false || n.kind !== 'note') return;
        const onChord = cts.some(t => Math.abs(t - n.tick) < 1);
        const nV = Math.max(1, line.lyrics.length);
        for (let vi = 0; vi < nV; vi++) {
          const l = n.lyric && n.lyric[vi];
          const y = lyricY0 + vi * verseGap;
          n._lyricPos[vi] = { page: pageIdx, x: nx + H.PAGE.mx, y: pageY + H.PAGE.mt + y, size: 14 };
          if (!l) continue;
          if (l.text) { S.text(g, nx, y, l.text, { size: 14, anchor: 'middle' }); if (onChord && vi === 0) { const tw = Math.min(16, S.measure(l.text, 14, S.FONT_SANS)); S.line(g, nx - tw / 2, y + 3, nx + tw / 2, y + 3, { width: 0.9, stroke: '#8a2a1a' }); } }
          else if (l.ext) S.line(g, nx - 5, y - 4, nx + 5, y - 4, { width: 0.8 });
        }
      });
      m._box = { page: pageIdx, x0: x0 + H.PAGE.mx, x1: x1 + H.PAGE.mx, top: pageY + H.PAGE.mt + 2, bottom: pageY + H.PAGE.mt + h - 2, view: 'chart' };
    });
  }
  /** cursor anchors: one per pattern slot (or per beat) so the playhead sweeps at constant speed */
  function beatAnchors(inf, spb, pageIdx, pageY, rowBot, h) {
    const out = []; const st = inf.bt / (spb || 1);
    for (let t = 0; t < inf.mTicks - 0.5; t += st) out.push({ tick: t, page: pageIdx, x: inf.xOf(t) + H.PAGE.mx, y: pageY + H.PAGE.mt + rowBot, sysTop: pageY + H.PAGE.mt, sysH: h });
    return out;
  }

  /* ---------------- 吉他譜：strum chart ---------------- */
  const CH = { chordY: 16, rowTop: 30, rowBot: 48, lyricY: 70, verseGap: 18, bottom: 8 };
  function chartSystemBlock(song, line, measures, ctx) {
    const { dc, opts, sectionName } = ctx;
    const pattern = opts.pattern && opts.pattern.kind === 'strum' ? opts.pattern : null;
    const nVerses = Math.max(1, line.lyrics.length);
    const h = CH.lyricY + (nVerses - 1) * CH.verseGap + CH.bottom;
    const extras = measures.map((m, i) => (i === 0 && sectionName ? S.measure(sectionName, 12, S.FONT_SANS, 'bold') + 16 : 0));
    const info = beatLayout(song, measures, extras, pattern, 26);
    const needsSplit = measures.length > 1 && info.overflow > 1; // never draw past the page edge
    return {
      needsSplit,
      h,
      draw(g, pageIdx, pageY) {
        if (sectionName) H.sectionLabelBox(g, 0, CH.chordY, sectionName, ctx.sectionSrc);
        const base = CH.rowBot - 3;
        info.forEach(inf => {
          const m = inf.m;
          if (pattern) {
            const spb = pattern.spb || 2, st = inf.bt / spb;
            const nSlots = Math.max(1, Math.round(inf.mTicks / st));
            const off = Math.max(0, Math.round((inf.full - inf.mTicks) / st));
            for (let i = 0; i < nSlots; i++) {
              const t = i * st, px = inf.xOf(t);
              const tok = pattern.tokens[(i + off) % pattern.tokens.length];
              const accent = pattern.acc ? pattern.acc.includes((i + off) % pattern.tokens.length) : (i % spb === 0);
              S.text(g, px, base, STRUM_SYM[tok] || tok, { size: 13, anchor: 'middle', weight: accent ? 'bold' : 'normal', fill: tok === '-' ? '#bbb' : '#8a2a1a' });
            }
            m._beatPos = beatAnchors(inf, spb, pageIdx, pageY, CH.rowBot, h);
          } else {
            for (let b = 0; b < inf.nBeats; b++) { const px = inf.xOf(b * inf.bt); S.line(g, px - 3, base + 1, px + 3, base - 10, { width: b === 0 ? 1.8 : 1.1, stroke: '#333' }); }
            m._beatPos = beatAnchors(inf, 1, pageIdx, pageY, CH.rowBot, h);
          }
        });
        drawCommon(g, song, line, info, dc, opts, pageIdx, pageY, h, CH.chordY, CH.rowTop, CH.rowBot, CH.lyricY, CH.verseGap);
      },
    };
  }

  /* ---------------- 吉他分散譜：fingerpicking TAB ---------------- */
  const AR = { chordY: 16, tabTop: 28, gap: 7, tokRow: 12, lyricPad: 30, verseGap: 18, bottom: 8 };
  function pluckMap(frets) {
    const Ti = frets.findIndex(f => f >= 0);
    let t = -1; for (let i = Ti + 1; i < 6; i++) if (frets[i] >= 0) { t = i; break; }
    if (Ti === 0 && frets[2] >= 0) t = 2;
    return { T: Ti, t, '1': 3, '2': 4, '3': 5 };
  }
  function arpSystemBlock(song, line, measures, ctx) {
    const { dc, opts, sectionName, state } = ctx;
    const pattern = opts.pattern && opts.pattern.kind === 'arp' ? opts.pattern : { kind: 'arp', tokens: Array.from('T1213121'), spb: 2 };
    const nVerses = Math.max(1, line.lyrics.length);
    const tabBot = AR.tabTop + 5 * AR.gap;
    const lyricY0 = tabBot + AR.lyricPad;
    const h = lyricY0 + (nVerses - 1) * AR.verseGap + AR.bottom;
    const extras = measures.map((m, i) => (i === 0 && sectionName ? S.measure(sectionName, 12, S.FONT_SANS, 'bold') + 16 : 0));
    const tsig0 = (measures[0] && measures[0].time) || song.time;
    const stepsPerBeat = beatTicksOf(tsig0) / (global.MstPatterns ? global.MstPatterns.stepTicksOf(pattern, tsig0) : Q / (pattern.spb || 2));
    const info = beatLayout(song, measures, extras, { spb: stepsPerBeat }, stepsPerBeat * 14);
    // a step narrower than a fret box (≈12px) makes the numbers collide; past the page edge they are cut off → split the row
    const needsSplit = measures.length > 1 && (info.beatW / stepsPerBeat < 12 || info.overflow > 1);
    return {
      h,
      needsSplit,
      draw(g, pageIdx, pageY) {
        if (sectionName) H.sectionLabelBox(g, 0, AR.chordY, sectionName, ctx.sectionSrc);
        // six strings across the whole line
        const xs = info[0].x0, xe = info[info.length - 1].x1;
        for (let r = 0; r < 6; r++) S.line(g, xs, AR.tabTop + r * AR.gap, xe, AR.tabTop + r * AR.gap, { width: 0.6, stroke: '#888' });
        if (info[0] && extras[0] === 0) { S.text(g, xs - 1, AR.tabTop + 2 * AR.gap + 3, 'T', { size: 7, anchor: 'end', fill: '#999' }); S.text(g, xs - 1, AR.tabTop + 3 * AR.gap + 3, 'A', { size: 7, anchor: 'end', fill: '#999' }); S.text(g, xs - 1, AR.tabTop + 4 * AR.gap + 3, 'B', { size: 7, anchor: 'end', fill: '#999' }); }
        const PT = global.MstPatterns;
        info.forEach(inf => {
          const m = inf.m;
          // one slice per chord, each restarting the pattern at T (shared with playback: MstPatterns.arpBarSteps)
          const chords = m.chords.filter(c => !c.atEnd).slice().sort((a, b) => a.tick - b.tick);
          const steps = PT.arpBarSteps(pattern, chords.map(c => c.tick), inf.mTicks, inf.tsig);
          steps.forEach(stp => {
            const t = stp.tick, px = inf.xOf(t), tok = stp.tok;
            const active = chords.filter(c => c.tick <= t + 0.5).pop();
            const parsed = active ? active.parsed : state.carry;
            const isBass = tok === 'T' || tok === 't' || tok === 'P';
            // right-hand letter row under the strings (T t 1 2 3 · ; P = T+3), like the chord book
            S.text(g, px, tabBot + AR.tokRow, tok === '-' ? '·' : tok === 'P' ? 'T+3' : tok, { size: tok === 'P' ? 7 : 8.5, anchor: 'middle', weight: isBass ? 'bold' : 'normal', fill: tok === '-' ? '#bbb' : isBass ? '#1a4f8a' : '#666', family: S.FONT_CHORD, cls: 'arp-tok' + (stp.i === 0 ? ' arp-seg' : '') });
            if (tok === '-' || !parsed) return;
            const v = C.voicing(dc.labelRaw(parsed), song.meta.chords);
            if (!v) return;
            const map = pluckMap(v.frets);
            const strings = tok === 'P' ? [map.T, map['3']] : (map[tok] !== undefined ? [map[tok]] : []);
            strings.forEach(sIdx => {
              if (sIdx === undefined || sIdx < 0 || v.frets[sIdx] < 0) return;
              const row = 5 - sIdx, cy = AR.tabTop + row * AR.gap;
              const fs = String(v.frets[sIdx]);
              const bw = fs.length * 6 + 4;
              S.rect(g, px - bw / 2, cy - 4.5, bw, 9, { fill: '#fff', rx: 2 });
              S.text(g, px, cy + 3.3, fs, { size: 9.5, anchor: 'middle', weight: 'bold', family: S.FONT_CHORD, fill: isBass ? '#1a4f8a' : '#222', cls: 'arp-fret' });
            });
          });
          const endChords = m.chords.filter(c => c.atEnd); if (endChords.length) state.carry = endChords[endChords.length - 1].parsed; else if (chords.length) state.carry = chords[chords.length - 1].parsed;
          m._beatPos = beatAnchors(inf, inf.bt / PT.stepTicksOf(pattern, inf.tsig), pageIdx, pageY, tabBot, h);
        });
        drawCommon(g, song, line, info, dc, opts, pageIdx, pageY, h, AR.chordY, AR.tabTop, tabBot, lyricY0, AR.verseGap);
      },
    };
  }

  global.MstChart = { beatLayout, drawCommon, beatAnchors, drawBar, beatTicksOf, pluckMap };
  R.registerView('chart', { system: chartSystemBlock });
  R.registerView('arp', { system: arpSystemBlock });
})(typeof window !== 'undefined' ? window : globalThis);
