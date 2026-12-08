/* Mustisheet — 簡易和弦五線譜 (piano grand staff: RH block chords, LH bass) */
(function (global) {
  'use strict';
  const T = global.MstTheory, S = global.MstSvg;
  const R = global.MstRender, H = R._;
  const Q = 48;
  const PIANO = { chordY: 22, trebleY: 44, staffGapLyric: 18, lyricToBass: 16, bottom: 10, labelRow: 16 };

  function midiToVf(midi, key) {
    const pc = ((midi % 12) + 12) % 12;
    const name = T.pcToName(pc, key.useFlats);
    const octave = Math.floor(midi / 12) - 1;
    return name.toLowerCase() + '/' + octave;
  }

  /** Right-hand close voicing: up to 4 notes within E4..A5, top note near the previous top. */
  function voiceRH(tones, prevTop) {
    let pcs = tones.pcs.slice();
    // keep it to 4 notes: drop root first (bass has it), then the 5th
    if (pcs.length > 4) pcs = pcs.filter((p, i) => tones.intervals[i] !== 0);
    if (pcs.length > 4) pcs = pcs.filter((p, i) => tones.intervals.indexOf(7) < 0 || p !== ((tones.rootPc + 7) % 12));
    pcs = pcs.slice(0, 4);
    const LO = 60, HI = 81; // C4 .. A5
    const target = prevTop == null ? 72 : Math.max(69, Math.min(76, prevTop));
    let best = null;
    for (let r = 0; r < pcs.length; r++) {
      const order = pcs.slice(r).concat(pcs.slice(0, r)); // inversion: order[0] is the bottom
      for (let base = LO; base <= LO + 11; base++) {
        if (((base % 12) + 12) % 12 !== order[0]) continue;
        const notes = [base];
        for (let i = 1; i < order.length; i++) { let n = notes[i - 1] + 1; while (((n % 12) + 12) % 12 !== order[i]) n++; notes.push(n); }
        const top = notes[notes.length - 1];
        if (top > HI || notes[0] < LO) continue;
        const spread = top - notes[0];
        const cost = Math.abs(top - target) * 2 + Math.max(0, spread - 12) * 3 + (top > 76 ? (top - 76) * 3 : 0) + (top < 67 ? (67 - top) * 2 : 0) + (notes[0] < 62 ? 2 : 0);
        if (!best || cost < best.cost) best = { notes, cost };
      }
    }
    return best ? best.notes : [tones.rootPc + 60, tones.rootPc + 64, tones.rootPc + 67];
  }
  function voiceLH(tones) {
    const pc = tones.bassPc;
    let m = 40 + (((pc - 4) % 12) + 12) % 12; // E2..D#3
    return [m];
  }

  /** chord events of a measure with carry-over: [{tick, ticks, parsed, carried}] */
  function chordSegments(m, carry, mTicks) {
    const total0 = Math.max(mTicks, m.ticks || mTicks);
    // block chords read best on the beat: snap chord changes to the nearest beat (never past the bar)
    const snap = t => Math.min(total0 - Q, Math.round(t / Q) * Q);
    const chords = m.chords.filter(c => !c.atEnd).slice().sort((a, b) => a.tick - b.tick);
    const segs = [];
    if (!chords.length || snap(chords[0].tick) > 0) {
      if (carry) segs.push({ tick: 0, parsed: carry, carried: true });
    }
    chords.forEach(c => { const t = snap(c.tick); if (segs.length && segs[segs.length - 1].tick === t) segs[segs.length - 1] = { tick: t, parsed: c.parsed, chord: c }; else segs.push({ tick: t, parsed: c.parsed, chord: c }); });
    const total = Math.max(mTicks, m.ticks || mTicks);
    segs.forEach((s, i) => { s.ticks = (i + 1 < segs.length ? segs[i + 1].tick : total) - s.tick; });
    const endChords = m.chords.filter(c => c.atEnd);
    const last = segs.length ? segs[segs.length - 1].parsed : carry;
    return { segs, carryOut: endChords.length ? endChords[endChords.length - 1].parsed : last };
  }

  function pianoSystemBlock(song, line, measures, ctx) {
    const { dc, opts, isSongStart, sectionName, state } = ctx;
    const VF = global.Vex.Flow;
    const k = opts.staffScale || 0.85;
    const nVerses = Math.max(1, line.lyrics.length);
    const labelRow = sectionName ? PIANO.labelRow : 0;
    const keySharps = Math.abs(T.KEY_SIG_SHARPS[dc.toKey.relMajor.tonic] || 0);
    const firstExtra = Math.round((62 + (isSongStart ? 24 : 0) + keySharps * 9) * k);
    const sub = { measures };
    const extras = measures.map((m, i) => (i === 0 ? firstExtra : 0));
    // widths: chords need room; lyrics too (estimated via main note slots)
    H.applyV2Needs(line, measures);
    const mw = H.measureWidths(sub, H.CONTENT_W, 'staff', extras);
    const keyName = dc.toKey.mode === 'minor' ? dc.toKey.name : dc.toKey.tonic;
    const staffH = 40 * k;
    const trebleY = PIANO.trebleY, lyricY = trebleY + staffH + PIANO.staffGapLyric, bassY = lyricY + (nVerses - 1) * 16 + PIANO.lyricToBass;
    const h = labelRow + bassY + staffH + PIANO.bottom;

    return {
      h,
      draw(g0, pageIdx, pageY) {
        if (sectionName) H.sectionLabelBox(g0, 0, 13, sectionName);
        const g = labelRow ? S.group(g0, { transform: `translate(0,${labelRow})` }) : g0;
        const holder = document.createElement('div');
        const renderer = new VF.Renderer(holder, VF.Renderer.Backends.SVG);
        renderer.resize((H.CONTENT_W + 10) / k, (h + 40) / k);
        const vctx = renderer.getContext();
        vctx.setFont('Arial', 10);
        let x = 0;
        const rhMap = new Map(); // segment → vf notes (RH)
        const tiesRH = [], tiesLH = [];
        let prevRH = null, prevLH = null;
        measures.forEach((m, mi) => {
          const w = mw.widths[mi];
          const tsig = m.time || song.time;
          const mTicks = H.measureTicks(tsig);
          const mk = (y) => {
            const st = new VF.Stave(x / k, y / k, w / k, { space_above_staff_ln: 0, space_below_staff_ln: 0, left_bar: mi === 0, right_bar: true });
            const BT = VF.Barline.type;
            if (m.barStart === '|:' || m.barStart === ':|:') st.setBegBarType(BT.REPEAT_BEGIN); else if (mi === 0) st.setBegBarType(BT.SINGLE); else st.setBegBarType(BT.NONE);
            const be = m.barEnd;
            st.setEndBarType(be === ':|' ? BT.REPEAT_END : be === ':|:' ? BT.REPEAT_BOTH : be === '||' ? BT.DOUBLE : be === '|]' ? BT.END : BT.SINGLE);
            return st;
          };
          const treble = mk(trebleY), bass = mk(bassY);
          if (mi === 0) {
            treble.addClef('treble').addKeySignature(keyName); bass.addClef('bass').addKeySignature(keyName);
            if (isSongStart) { treble.addTimeSignature(`${song.time.num}/${song.time.den}`); bass.addTimeSignature(`${song.time.num}/${song.time.den}`); }
          }
          if (m.timeChange && !(mi === 0 && isSongStart)) { treble.addTimeSignature(`${m.time.num}/${m.time.den}`); bass.addTimeSignature(`${m.time.num}/${m.time.den}`); }
          treble.setContext(vctx).draw(); bass.setContext(vctx).draw();
          if (mi === 0) {
            new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.BRACE).setContext(vctx).draw();
            new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(vctx).draw();
          }
          new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_RIGHT).setContext(vctx).draw();
          // chord segments → notes
          const { segs, carryOut } = chordSegments(m, state.carry, mTicks);
          state.carry = carryOut;
          const rhNotes = [], lhNotes = [];
          if (!segs.length) {
            H.vfDurations(mTicks).forEach(p => { const r1 = new VF.StaveNote({ keys: ['b/4'], duration: p.dur + 'r' }); const r2 = new VF.StaveNote({ keys: ['d/3'], duration: p.dur + 'r', clef: 'bass' }); rhNotes.push(r1); lhNotes.push(r2); });
          }
          segs.forEach(seg => {
            const tones = T.chordTones(seg.parsed);
            const parts = H.vfDurations(seg.ticks);
            if (!tones) {
              parts.forEach(p => { rhNotes.push(new VF.StaveNote({ keys: ['b/4'], duration: p.dur + 'r' })); lhNotes.push(new VF.StaveNote({ keys: ['d/3'], duration: p.dur + 'r', clef: 'bass' })); });
              return;
            }
            const rh = voiceRH(tones, state.prevTop); state.prevTop = rh[rh.length - 1];
            const lh = voiceLH(tones);
            const rhKeys = rh.map(mm => midiToVf(mm, dc.toKey)), lhKeys = lh.map(mm => midiToVf(mm, dc.toKey));
            const listR = [], listL = [];
            parts.forEach(p => {
              const nR = new VF.StaveNote({ keys: rhKeys, duration: p.dur, auto_stem: true });
              const nL = new VF.StaveNote({ keys: lhKeys, duration: p.dur, clef: 'bass', stem_direction: 1 });
              if (p.dots) { VF.Dot.buildAndAttach([nR], { all: true }); VF.Dot.buildAndAttach([nL], { all: true }); }
              listR.push(nR); listL.push(nL);
            });
            for (let i = 0; i + 1 < listR.length; i++) {
              tiesRH.push(new VF.StaveTie({ first_note: listR[i], last_note: listR[i + 1], first_indices: rhKeys.map((_, j) => j), last_indices: rhKeys.map((_, j) => j) }));
              tiesLH.push(new VF.StaveTie({ first_note: listL[i], last_note: listL[i + 1], first_indices: [0], last_indices: [0] }));
            }
            seg.vf = listR[0]; seg.vfAll = listR;
            rhNotes.push(...listR); lhNotes.push(...listL);
          });
          const vR = new VF.Voice({ num_beats: tsig.num, beat_value: tsig.den }).setMode(VF.Voice.Mode.SOFT).addTickables(rhNotes);
          const vL = new VF.Voice({ num_beats: tsig.num, beat_value: tsig.den }).setMode(VF.Voice.Mode.SOFT).addTickables(lhNotes);
          VF.Accidental.applyAccidentals([vR], keyName); VF.Accidental.applyAccidentals([vL], keyName);
          const fmt = new VF.Formatter().joinVoices([vR]).joinVoices([vL]);
          const jw = treble.getNoteEndX() - treble.getNoteStartX() - VF.Stave.defaultPadding;
          vR.setStave(treble); vL.setStave(bass);
          fmt.format([vR, vL], jw, { align_rests: false, context: vctx });
          vR.draw(vctx, treble); vL.draw(vctx, bass);
          m._segs = segs; m._x = x; m._w = w; m._stave = treble; m._mTicks = mTicks;
          x += w;
        });
        tiesRH.forEach(t => t.setContext(vctx).draw()); tiesLH.forEach(t => t.setContext(vctx).draw());
        const vsvg = holder.querySelector('svg');
        const vg = S.group(g, { class: 'vf', transform: `scale(${k})` });
        ['stroke', 'stroke-width', 'fill', 'font-family', 'font-size', 'font-weight', 'font-style'].forEach(a => { const v = vsvg.getAttribute(a); if (v) vg.setAttribute(a, v); });
        Array.from(vsvg.childNodes).forEach(c => vg.appendChild(c));
        // overlay
        const over = S.group(g, { class: 'overlay' });
        let lastChordRight = -1e9;
        const segX = (seg) => seg.vf.getAbsoluteX() * k;
        const xOfTick = (m, tick) => {
          const segs = m._segs;
          const start = m._stave.getNoteStartX() * k + 4, end = m._x + m._w - 10;
          if (!segs.length) return start + (tick / m._mTicks) * (end - start);
          const pts = segs.map(s => ({ t: s.tick, x: segX(s) }));
          pts.push({ t: m._mTicks, x: end });
          if (tick <= pts[0].t) return pts[0].x;
          for (let i = 0; i + 1 < pts.length; i++) if (tick < pts[i + 1].t) return pts[i].x + (tick - pts[i].t) / (pts[i + 1].t - pts[i].t) * (pts[i + 1].x - pts[i].x);
          return end;
        };
        measures.forEach((m, mi) => {
          m._segs.forEach(seg => {
            if (!seg.chord) return;
            const label = dc.label(seg.parsed);
            const cw = S.measure(label, 14, S.FONT_CHORD, 'bold');
            let cx = segX(seg) - 2;
            if (cx < lastChordRight + 5) cx = lastChordRight + 5;
            if (cx + cw > H.CONTENT_W + 2) cx = Math.max(lastChordRight + 3, H.CONTENT_W + 2 - cw);
            seg.chord._pos = { page: pageIdx, x: cx + H.PAGE.mx, y: pageY + H.PAGE.mt + labelRow + PIANO.chordY };
            lastChordRight = cx + H.chordText(over, cx, PIANO.chordY, label, { halo: true });
          });
          m.chords.filter(c => c.atEnd).forEach(ch => {
            const label = dc.label(ch.parsed); const cw = S.measure(label, 14, S.FONT_CHORD, 'bold');
            let cx = Math.max(lastChordRight + 5, m._x + m._w - cw - 6);
            lastChordRight = cx + H.chordText(over, cx, PIANO.chordY, label, { halo: true });
          });
          m.directions.forEach(d => {
            if (d.atEnd) S.text(over, m._x + m._w - 4, m.chords.length ? PIANO.chordY - 13 : PIANO.chordY, d.text, { size: 11.5, weight: 'bold', italic: true, anchor: 'end', family: S.FONT_SERIF });
            else S.text(over, xOfTick(m, d.tick), PIANO.chordY, d.text, { size: 12, weight: 'bold', italic: true, family: S.FONT_SERIF });
          });
          if (m.volta) {
            const y = trebleY - 12;
            const x0 = m._x + (mi === 0 ? m._stave.getNoteStartX() * k - m._x - 10 : 2), x1 = m._x + m._w - 2;
            S.line(over, x0, y, x0, y + 10); S.line(over, x0, y, x1, y);
            if (m.barEnd === ':|' || m.barEnd === '||' || m.barEnd === '|]') S.line(over, x1, y, x1, y + 10);
            S.text(over, x0 + 4, y + 9, m.volta, { size: 10, weight: 'bold' });
          }
          // lyrics by tick
          m._box = { page: pageIdx, x0: m._x + H.PAGE.mx, x1: m._x + m._w + H.PAGE.mx, top: pageY + H.PAGE.mt + labelRow + 2, bottom: pageY + H.PAGE.mt + h - 2, view: 'piano' };
          m.notes.forEach(n => {
            const nx = xOfTick(m, n.tick);
            n._pos = { page: pageIdx, x: nx + H.PAGE.mx, y: pageY + H.PAGE.mt + labelRow + trebleY + 20 * k, sysTop: pageY + H.PAGE.mt, sysH: h, w: 16 };
            n._lyricPos = [];
            if (opts.showLyrics === false || n.kind !== 'note') return;
            for (let vi = 0; vi < nVerses; vi++) { const l = n.lyric && n.lyric[vi]; n._lyricPos[vi] = { page: pageIdx, x: nx + H.PAGE.mx, y: pageY + H.PAGE.mt + labelRow + lyricY + vi * 16, size: 13 }; if (l && l.text) S.text(over, nx, lyricY + vi * 16, l.text, { size: 13, anchor: 'middle' }); }
          });
        });
      },
    };
  }

  /** chord-lyric line (no melody): one measure per chord, lyrics under their chord */
  function pianoChordLineBlock(song, segs, ctx) {
    const { dc, opts, sectionName, state } = ctx;
    const VF = global.Vex.Flow;
    const k = opts.staffScale || 0.85;
    const labelRow = sectionName ? PIANO.labelRow : 0;
    const staffH = 40 * k;
    const trebleY = PIANO.trebleY, lyricY = trebleY + staffH + PIANO.staffGapLyric, bassY = lyricY + PIANO.lyricToBass;
    const h = labelRow + bassY + staffH + PIANO.bottom;
    const chordSegs = segs.filter(s => s.chord);
    const textOnly = !chordSegs.length;
    if (textOnly) return { h: 22, draw(g) { S.text(g, 0, 15, segs.map(s => s.text).join(''), { size: 13 }); } };
    const n = chordSegs.length;
    const keyName = dc.toKey.mode === 'minor' ? dc.toKey.name : dc.toKey.tonic;
    const firstExtra = Math.round((62 + (ctx.isSongStart ? 24 : 0) + Math.abs(T.KEY_SIG_SHARPS[dc.toKey.relMajor.tonic] || 0) * 9) * k);
    // widths: equal shares, but a chord with long lyrics needs more
    const needs = chordSegs.map(s => Math.max(70, S.measure(s.text || '', 13, S.FONT_SANS) + 16));
    const avail = H.CONTENT_W - firstExtra;
    const sum = needs.reduce((a, b) => a + b, 0);
    const widths = needs.map(w => w * avail / sum);
    return {
      h,
      draw(g0, pageIdx, pageY) {
        if (sectionName) H.sectionLabelBox(g0, 0, 13, sectionName);
        const g = labelRow ? S.group(g0, { transform: `translate(0,${labelRow})` }) : g0;
        const holder = document.createElement('div');
        const renderer = new VF.Renderer(holder, VF.Renderer.Backends.SVG);
        renderer.resize((H.CONTENT_W + 10) / k, (h + 40) / k);
        const vctx = renderer.getContext();
        let x = 0;
        const xs = [];
        chordSegs.forEach((seg, i) => {
          const w = widths[i] + (i === 0 ? firstExtra : 0);
          const treble = new VF.Stave(x / k, trebleY / k, w / k, { space_above_staff_ln: 0, space_below_staff_ln: 0 });
          const bass = new VF.Stave(x / k, bassY / k, w / k, { space_above_staff_ln: 0, space_below_staff_ln: 0 });
          if (i === 0) { treble.addClef('treble').addKeySignature(keyName); bass.addClef('bass').addKeySignature(keyName); if (ctx.isSongStart) { treble.addTimeSignature(`${song.time.num}/${song.time.den}`); bass.addTimeSignature(`${song.time.num}/${song.time.den}`); } }
          treble.setContext(vctx).draw(); bass.setContext(vctx).draw();
          if (i === 0) { new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.BRACE).setContext(vctx).draw(); new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(vctx).draw(); }
          new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_RIGHT).setContext(vctx).draw();
          const tones = T.chordTones(T.parseChord(seg.raw || seg.chord));
          const whole = H.vfDurations(H.measureTicks(song.time));
          const rhNotes = [], lhNotes = [];
          if (tones) {
            const rh = voiceRH(tones, state.prevTop); state.prevTop = rh[rh.length - 1];
            const lh = voiceLH(tones);
            whole.forEach(p => { rhNotes.push(new VF.StaveNote({ keys: rh.map(mm => midiToVf(mm, dc.toKey)), duration: p.dur, auto_stem: true })); lhNotes.push(new VF.StaveNote({ keys: lh.map(mm => midiToVf(mm, dc.toKey)), duration: p.dur, clef: 'bass', stem_direction: 1 })); });
          } else whole.forEach(p => { rhNotes.push(new VF.StaveNote({ keys: ['b/4'], duration: p.dur + 'r' })); lhNotes.push(new VF.StaveNote({ keys: ['d/3'], duration: p.dur + 'r', clef: 'bass' })); });
          const vR = new VF.Voice({ num_beats: song.time.num, beat_value: song.time.den }).setMode(VF.Voice.Mode.SOFT).addTickables(rhNotes);
          const vL = new VF.Voice({ num_beats: song.time.num, beat_value: song.time.den }).setMode(VF.Voice.Mode.SOFT).addTickables(lhNotes);
          VF.Accidental.applyAccidentals([vR], keyName); VF.Accidental.applyAccidentals([vL], keyName);
          vR.setStave(treble); vL.setStave(bass);
          new VF.Formatter().joinVoices([vR]).joinVoices([vL]).format([vR, vL], treble.getNoteEndX() - treble.getNoteStartX() - VF.Stave.defaultPadding, { context: vctx });
          vR.draw(vctx, treble); vL.draw(vctx, bass);
          xs.push({ seg, nx: rhNotes[0].getAbsoluteX() * k, x0: x, w });
          x += w;
        });
        const vsvg = holder.querySelector('svg');
        const vg = S.group(g, { class: 'vf', transform: `scale(${k})` });
        ['stroke', 'stroke-width', 'fill', 'font-family', 'font-size', 'font-weight', 'font-style'].forEach(a => { const v = vsvg.getAttribute(a); if (v) vg.setAttribute(a, v); });
        Array.from(vsvg.childNodes).forEach(c => vg.appendChild(c));
        const over = S.group(g, { class: 'overlay' });
        xs.forEach(({ seg, nx, x0, w }) => {
          H.chordText(over, nx - 2, PIANO.chordY, seg.chord, { halo: true });
          if (seg.text && seg.text.trim()) S.text(over, nx - 4, lyricY, seg.text.trim(), { size: 13 });
          if (seg.src) seg.src._pos = { page: pageIdx, x: nx + H.PAGE.mx, y: pageY + H.PAGE.mt + labelRow + trebleY, sysTop: pageY + H.PAGE.mt, sysH: h };
        });
        ctx.isSongStart = false;
      },
    };
  }

  R.registerView('piano', { system: pianoSystemBlock, chordLine: pianoChordLineBlock });
  global.MstPiano = { voiceRH, voiceLH, midiToVf };
})(typeof window !== 'undefined' ? window : globalThis);
