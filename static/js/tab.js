/* MuSheefacT — explicit TAB view ("tab", MST v2 `tab:` lines) and the bass view ("bass").
   tab: N-line staff (N = tuning strings, default from data/chords.json), fret numbers on their beats,
        techniques h p / \ b v, ties, a small rhythm stem row, chords above and lyrics below (shared beat grid of chart.js).
   bass: bass clef staff (piano.js) or a 4-string TAB when `instrument: bass`; from the `bass:` line, else chord roots. */
(function (global) {
  'use strict';
  const T = global.MstTheory, S = global.MstSvg, R = global.MstRender, H = R._, CH = global.MstChart;
  const Q = 48;
  const TB = { chordY: 16, tabTop: 30, gap: 8, stemRow: 14, lyricPad: 28, verseGap: 18, bottom: 8 };

  /* ---------------- strings / tuning ---------------- */
  const NOTE_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  /** "E2" / "Bb3" / "D" → midi (octave defaults to 3) */
  function noteMidi(s) {
    const m = /^([A-Ga-g])([#b]?)(-?\d)?$/.exec(String(s).trim());
    if (!m) return null;
    const pc = NOTE_PC[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    return 12 * ((m[3] != null ? +m[3] : 3) + 1) + pc;
  }
  /** open-string midi numbers, low → high */
  function stringMidis(song, forBass) {
    const tun = song.tuning && song.tuning.length ? song.tuning.map(noteMidi).filter(x => x != null) : null;
    if (tun && tun.length) return tun;
    const guitar = (global.MstChords && global.MstChords.STRING_MIDI && global.MstChords.STRING_MIDI.length) ? global.MstChords.STRING_MIDI : null;
    if (forBass) {
      // 4-string bass = the guitar's four lowest strings an octave down (E1 A1 D2 G2)
      if (guitar) return guitar.slice(0, 4).map(x => x - 12);
      return [28, 33, 38, 43].slice(0, 4);
    }
    return guitar || [40, 45, 50, 55, 59, 64];
  }
  function stringNames(midis) { return midis.map(m => T.pcToName(((m % 12) + 12) % 12, false)); }

  /* ---------------- shared drawing ---------------- */
  /** draw the tab notes of one bar. tm: tab measure; inf: beat layout; nStr strings (row 0 = string 1 = highest) */
  function drawTabMeasure(g, tm, inf, nStr, top, gap, carry) {
    const notes = tm ? tm.notes : [];
    const xs = [];
    notes.forEach((n, i) => {
      const x = inf.xOf(n.tick);
      xs.push(x);
      if (n.kind === 'rest') {
        if (!n.isExt) S.text(g, x, top + gap * (nStr - 1) / 2 + 4, '𝄽', { size: 12, anchor: 'middle', fill: '#999' });
        return;
      }
      (n.strings || []).forEach(st => {
        const row = st.string - 1;
        if (row < 0 || row >= nStr) return;
        const y = top + row * gap;
        const txt = st.mute || st.fret == null ? 'x' : String(st.fret);
        const bw = txt.length * 6 + 4;
        S.rect(g, x - bw / 2, y - 5, bw, 10, { fill: '#fff', rx: 2 });
        S.text(g, x, y + 3.6, txt, { size: 10, anchor: 'middle', weight: 'bold', family: S.FONT_CHORD, fill: n.isExt ? '#999' : '#111', cls: 'tab-fret' });
      });
    });
    // techniques & ties: towards the next note on the same string
    notes.forEach((n, i) => {
      if (n.kind !== 'note') return;
      const x = xs[i];
      const nx = i + 1 < notes.length ? xs[i + 1] : x + Math.max(14, inf.beatW * 0.6);
      (n.strings || []).forEach(st => {
        const row = st.string - 1; if (row < 0 || row >= nStr) return;
        const y = top + row * gap;
        const t = st.tech || '';
        if (t.indexOf('h') >= 0 || t.indexOf('p') >= 0) {
          S.path(g, `M${x + 4},${y - 6} Q${(x + nx) / 2},${y - 13} ${nx - 4},${y - 6}`, { width: 0.9 });
          S.text(g, (x + nx) / 2, y - 12, t.indexOf('h') >= 0 ? 'h' : 'p', { size: 8, anchor: 'middle', italic: true });
        }
        if (t.indexOf('/') >= 0) S.line(g, x + 5, y + 3, nx - 5, y - 3, { width: 0.9 });
        if (t.indexOf('\\') >= 0) S.line(g, x + 5, y - 3, nx - 5, y + 3, { width: 0.9 });
        if (t.indexOf('b') >= 0) { S.path(g, `M${x + 5},${y} Q${x + 12},${y} ${x + 12},${y - 10}`, { width: 0.9 }); S.path(g, `M${x + 9.5},${y - 7} L${x + 12},${y - 11} L${x + 14.5},${y - 7}`, { width: 0.9 }); S.text(g, x + 15, y - 9, 'b', { size: 8, italic: true }); }
        if (t.indexOf('v') >= 0) S.text(g, x + 6, y - 6, '〰', { size: 9 });
      });
      if (n.tie) {
        const row = Math.max(0, ((n.strings && n.strings[0] && n.strings[0].string) || 1) - 1), y = top + row * gap;
        S.path(g, `M${x + 3},${y + 6} Q${(x + nx) / 2},${y + 12} ${nx - 3},${y + 6}`, { width: 0.9 });
      }
    });
    // rhythm stems under the staff (quarter = stem, eighth = 1 flag line, 16th = 2…)
    const sy = top + (nStr - 1) * gap + 4;
    notes.forEach((n, i) => {
      if (n.kind === 'rest' || n.isExt) return;
      const x = xs[i];
      S.line(g, x, sy, x, sy + TB.stemRow - 3, { width: 0.8, stroke: '#555' });
      for (let u = 0; u < (n.underscores || 0); u++) S.line(g, x, sy + TB.stemRow - 3 - u * 2.6, x + 5, sy + TB.stemRow - 3 - u * 2.6, { width: 0.9, stroke: '#555' });
      if (n.dots) S.circle(g, x + 4, sy + 6, 1, { fill: '#555' });
      if (n.head >= 96) S.circle(g, x, sy + TB.stemRow - 2, 1.6, { fill: 'none', stroke: '#555', width: 0.8 });
    });
  }
  function drawStrings(g, xs, xe, nStr, top, gap, names) {
    for (let r = 0; r < nStr; r++) S.line(g, xs, top + r * gap, xe, top + r * gap, { width: 0.6, stroke: '#888' });
    if (names) names.slice().reverse().forEach((nm, r) => S.text(g, xs - 3, top + r * gap + 3, nm, { size: 7, anchor: 'end', fill: '#999' }));
  }
  /** cursor anchors for a bar from its tab notes */
  function tabAnchors(tm, inf, pageIdx, pageY, rowBot, h) {
    const pts = [];
    (tm ? tm.notes : []).forEach(n => pts.push({ tick: n.tick, page: pageIdx, x: inf.xOf(n.tick) + H.PAGE.mx, y: pageY + H.PAGE.mt + rowBot, sysTop: pageY + H.PAGE.mt, sysH: h }));
    return pts;
  }

  /* ---------------- tab view ---------------- */
  function tabSystemBlock(song, line, measures, ctx, o) {
    o = o || {};
    const { dc, opts, sectionName } = ctx;
    const tab = o.tab || line.tab;
    const midis = o.midis || stringMidis(song, false);
    const nStr = midis.length;
    const nVerses = Math.max(1, line.lyrics.length);
    const tabBot = TB.tabTop + (nStr - 1) * TB.gap;
    const lyricY0 = tabBot + TB.stemRow + TB.lyricPad - 6;
    const h = lyricY0 + (nVerses - 1) * TB.verseGap + TB.bottom;
    const extras = measures.map((m, i) => (i === 0 && sectionName ? S.measure(sectionName, 12, S.FONT_SANS, 'bold') + 16 : 0));
    // beat width: the densest tab beat needs ~13px per note
    let perBeat = 2;
    measures.forEach(m => { const tm = tab && tab.measures[line.measures.indexOf(m)]; if (!tm) return; const bt = CH.beatTicksOf(m.time || song.time); const cnt = {}; tm.notes.forEach(n => { const b = Math.floor(n.tick / bt); cnt[b] = (cnt[b] || 0) + 1; }); Object.values(cnt).forEach(c => { perBeat = Math.max(perBeat, c); }); });
    const info = CH.beatLayout(song, measures, extras, null, perBeat * 14);
    return {
      h,
      draw(g, pageIdx, pageY) {
        if (sectionName) H.sectionLabelBox(g, 0, TB.chordY, sectionName, ctx.sectionSrc);
        const xs = info[0].x0, xe = info[info.length - 1].x1;
        drawStrings(g, xs, xe, nStr, TB.tabTop, TB.gap, extras[0] === 0 ? stringNames(midis) : null);
        info.forEach(inf => {
          const tm = tab && tab.measures[line.measures.indexOf(inf.m)];
          drawTabMeasure(g, tm, inf, nStr, TB.tabTop, TB.gap);
          const anchors = tabAnchors(tm, inf, pageIdx, pageY, tabBot, h);
          inf.m._beatPos = anchors.length ? anchors : CH.beatAnchors(inf, 1, pageIdx, pageY, tabBot, h);
        });
        CH.drawCommon(g, song, line, info, dc, opts, pageIdx, pageY, h, TB.chordY, TB.tabTop, tabBot, lyricY0, TB.verseGap);
      },
    };
  }
  /** a tab measure seen as a melody-like bar (layout / chords) for melody-less sections */
  function pseudoMeasures(tl, song) {
    return tl.measures.map(tm => ({ notes: [], chords: (tm.chords || []).map(c => ({ name: c.name, tick: c.tick, parsed: T.parseChord(c.name), src: c.src })), directions: [], volta: null, barStart: tm.barStart, barEnd: tm.barEnd, ticks: tm.ticks || H.measureTicks(song.time), time: tm.time || song.time }));
  }
  function standaloneTab(song, line, ctx, o) {
    const tl = (o && o.tab) || line.tab;
    if (!tl || !tl.measures.length) return null;
    const ms = pseudoMeasures(tl, song);
    const pseudo = { measures: ms, lyrics: [], tab: tl };
    const blocks = [];
    for (let i = 0; i < ms.length; i += 4) blocks.push(tabSystemBlock(song, pseudo, ms.slice(i, i + 4), Object.assign({}, ctx, { sectionName: i === 0 ? ctx.sectionName : '' }), o));
    const h = blocks.reduce((a, b) => a + b.h, 0);
    return { h, draw(g, pageIdx, pageY) { let y = 0; blocks.forEach(b => { const gg = S.group(g, { transform: `translate(0,${y})` }); b.draw(gg, pageIdx, pageY + y); y += b.h; }); } };
  }

  /* ---------------- bass view ---------------- */
  /** bass notes → a tab line (4-string bass): each pitch on the string with the lowest fret */
  function bassTabFrom(part, measures, song, dc, midis) {
    const lo = midis[0];
    const place = (midi) => {
      while (midi < lo) midi += 12;
      while (midi - 12 >= lo && midi > midis[midis.length - 1] + 7) midi -= 12;
      let best = null;
      midis.forEach((open, si) => { const f = midi - open; if (f >= 0 && f <= 15 && (!best || f < best.fret)) best = { string: midis.length - si, fret: f }; });
      return best;
    };
    return {
      measures: measures.map((m, k) => {
        const pm = part && part.measures[k];
        if (pm) return { notes: pm.notes.map(n => n.kind === 'note' ? Object.assign({}, n, { kind: 'note', strings: [place(T.degreeToPitch(dc.toKey, n.degree, n.acc, n.oct).midi - 12)].filter(Boolean) }) : Object.assign({}, n, { kind: n.kind === 'rest' ? 'rest' : 'rest' })), ticks: pm.ticks };
        // no bass line: chord roots on each chord change
        const tsig = m.time || song.time, mt = H.measureTicks(tsig);
        const chords = m.chords.filter(c => !c.atEnd && c.parsed && !c.parsed.nc && !c.parsed.unparsed);
        const notes = chords.map((c, i) => {
          const tones = T.chordTones(c.parsed); const pc = tones ? tones.bassPc : c.parsed.pc;
          const shifted = dc.semis ? (pc + dc.semis) % 12 : pc;
          const next = chords[i + 1] ? chords[i + 1].tick : Math.max(mt, m.ticks || 0);
          const ticks = next - c.tick;
          return { kind: 'note', strings: [place(lo + ((shifted - lo) % 12 + 12) % 12)].filter(Boolean), tick: c.tick, ticks, head: ticks, underscores: ticks < 48 ? 1 : 0, dots: '', ext: 0 };
        });
        return { notes, ticks: mt };
      }),
    };
  }
  function bassSystemBlock(song, line, measures, ctx) {
    if (song.instrument !== 'bass') return global.MstPiano.bassStaffSystemBlock(song, line, measures, ctx);
    const midis = stringMidis(song, true);
    const part = line.bass || line.lh || null;
    // the tab line must be indexed like line.measures
    const all = bassTabFrom(part, line.measures, song, ctx.dc, midis);
    return tabSystemBlock(song, line, measures, ctx, { tab: all, midis });
  }
  function bassStandalone(song, line, ctx) {
    if (song.instrument !== 'bass') return global.MstPiano.standaloneBlocks(song, line, ctx, 'bass');
    const part = line.bass || line.lh; if (!part) return null;
    const midis = stringMidis(song, true);
    const ms = part.measures.map(pm => ({ chords: [], ticks: pm.ticks, time: pm.time || song.time }));
    return standaloneTab(song, line, ctx, { tab: bassTabFrom(part, ms, song, ctx.dc, midis), midis });
  }

  R.registerView('tab', { system: (song, line, measures, ctx) => tabSystemBlock(song, line, measures, ctx), standalone: (song, line, ctx) => standaloneTab(song, line, ctx) });
  R.registerView('bass', { system: bassSystemBlock, standalone: bassStandalone, chordLine: null });
  global.MstTab = { tabSystemBlock, standaloneTab, bassSystemBlock, stringMidis, noteMidi, drawTabMeasure, bassTabFrom };
})(typeof window !== 'undefined' ? window : globalThis);
