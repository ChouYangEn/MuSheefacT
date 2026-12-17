/* MuSheefacT — piano views: 簡易和弦五線譜 (grand staff; RH block chords / LH bass, or the written rh:/lh: parts),
   pianofull (melody treble + lh: bass) and the bass-clef part of the bass view. */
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

  /* ---------------- written parts (rh:/lh:/bass:/melody) → VexFlow notes ---------------- */
  /** notes of one measure → StaveNotes (rests, slashes, stacked chords, dots, split durations with ties) */
  function writtenNotes(VF, notes, key, clef, opts) {
    opts = opts || {};
    const list = [], map = new Map(), ties = [], tuplets = new Map();
    const restKey = clef === 'bass' ? 'd/3' : 'b/4';
    notes.forEach(n => {
      const parts = H.vfDurations(n.ticks);
      const own = [];
      parts.forEach((p, pi) => {
        let sn;
        if (n.kind === 'rest') sn = new VF.StaveNote({ keys: [restKey], duration: p.dur + 'r', clef });
        else if (n.kind === 'slash' || n.kind === 'x') sn = new VF.StaveNote({ keys: [restKey], duration: p.dur, type: 's', clef, stem_direction: 1 });
        else {
          const keys = H.noteVfKeys(n, key);
          sn = opts.stem ? new VF.StaveNote({ keys, duration: p.dur, clef, stem_direction: opts.stem }) : new VF.StaveNote({ keys, duration: p.dur, clef, auto_stem: true });
          if (pi === 0) H.addStaffOrnaments(VF, sn, n, key);
        }
        if (p.dots) VF.Dot.buildAndAttach([sn], { all: true });
        sn._mst = n;
        own.push(sn); list.push(sn);
      });
      for (let i = 0; i + 1 < own.length; i++) if (n.kind === 'note') { const idx = own[i].getKeys().map((_, j) => j); ties.push({ a: own[i], b: own[i + 1], idx }); }
      map.set(n, own);
      if (n.tuplet) { const k = n.tuplet.id; if (!tuplets.has(k)) tuplets.set(k, { info: n.tuplet, notes: [] }); tuplets.get(k).notes.push(...own); }
    });
    return { list, map, ties, tuplets: Array.from(tuplets.values()) };
  }

  /**
   * Grand staff (or a single bass staff) system.
   * mode.rh: 'auto' (block chords from the chord symbols) | 'written' (line.rh) | 'melody' (the main melody, with lyrics)
   * mode.lh: 'auto' (root/bass note) | 'written' (line.lh or line.bass)  ·  mode.single: 'bass' → only the bass staff
   */
  function grandSystemBlock(song, line, measures, ctx, mode) {
    const { dc, opts, isSongStart, sectionName, state } = ctx;
    const VF = global.Vex.Flow;
    const k = opts.staffScale || 0.85;
    const nVerses = Math.max(1, line.lyrics.length);
    const labelRow0 = sectionName ? PIANO.labelRow : 0;
    // 和弦名＋按法圖 (簡易和弦五線譜 only): a band for the guitar diagrams above the chord names, below the section label
    // (at least 20px from the label row's top, like 五線譜); the whole system moves down by it before anything is laid out
    const diagRow0 = opts.view === 'piano' ? H.diagramRowExtra(measures, dc, song, opts, PIANO.chordY - 14) : 0;
    // (+6: the system above may end in low bass notes on ledger lines just under its own h — keep the ×/○ clear of them)
    const diagRow = !diagRow0 ? 0 : diagRow0 + 6 + (labelRow0 ? Math.max(0, 20 - labelRow0) : 0);
    const labelRow = labelRow0 + diagRow;   // "labelRow" below = everything above the chord row
    const keySharps = Math.abs(T.KEY_SIG_SHARPS[dc.toKey.relMajor.tonic] || 0);
    const firstExtra = Math.round((62 + (isSongStart ? 24 : 0) + keySharps * 9) * k);
    const sub = { measures };
    const extras = measures.map((m, i) => (i === 0 ? firstExtra : 0));
    H.applyV2Needs(line, measures);
    const mw = H.measureWidths(sub, H.CONTENT_W, 'staff', extras);
    const keyName = dc.toKey.mode === 'minor' ? dc.toKey.name : dc.toKey.tonic;
    const staffH = 40 * k;
    const single = mode.single === 'bass';
    const rhPart = mode.rh === 'written' ? line.rh : mode.rh === 'melody' ? line : null;
    const lhPart = mode.lh === 'written' ? (mode.lhSource ? line[mode.lhSource] : line.lh) : null;
    // room for ledger-line notes: px above the top line / below the bottom line of each staff
    const ext = (part, clef, autoBelow) => {
      const topIdx = clef === 'bass' ? 26 : 38, botIdx = clef === 'bass' ? 18 : 30; // A3 / F5 top lines, G2 / E4 bottom lines
      let above = 0, below = part ? 0 : autoBelow * 5 * k;
      if (part) measures.forEach(m => { const pm = part.measures[line.measures.indexOf(m)]; if (!pm) return; pm.notes.forEach(n => {
        if (n.kind !== 'note') return;
        [{ degree: n.degree, acc: n.acc, oct: n.oct }].concat(n.stacked || []).forEach(q => { const pp = T.degreeToPitch(dc.toKey, q.degree, q.acc, q.oct); const idx = pp.octave * 7 + 'CDEFGAB'.indexOf(pp.letter); above = Math.max(above, (idx - topIdx) * 5 * k); below = Math.max(below, (botIdx - idx) * 5 * k); });
      }); });
      return { above: Math.max(0, above), below: Math.max(0, below) };
    };
    const exR = single ? { above: 0, below: 0 } : ext(rhPart, 'treble', 2);
    const exL = ext(lhPart, 'bass', 2);
    const trebleY = PIANO.trebleY + Math.max(0, exR.above - 8) + (single ? Math.max(0, exL.above - 8) : 0);
    const room = b => (b > 0 ? b + 7 : 0);
    const lyricY = single ? trebleY + staffH + PIANO.staffGapLyric + 6 + room(exL.below) : trebleY + staffH + PIANO.staffGapLyric + room(exR.below);
    const bassY = single ? trebleY : lyricY + (nVerses - 1) * 16 + PIANO.lyricToBass + (mode.rh === 'melody' ? 6 : 0) + Math.max(0, exL.above - 6);
    const h = labelRow + (single ? lyricY + (nVerses - 1) * 16 + PIANO.bottom : bassY + staffH + PIANO.bottom + Math.max(0, exL.below - 8));

    return {
      h,
      draw(g0, pageIdx, pageY) {
        if (sectionName) H.sectionLabelBox(g0, 0, 13, sectionName, ctx.sectionSrc);
        const g = labelRow ? S.group(g0, { transform: `translate(0,${labelRow})` }) : g0;
        const holder = document.createElement('div');
        const renderer = new VF.Renderer(holder, VF.Renderer.Backends.SVG);
        renderer.resize((H.CONTENT_W + 10) / k, (h + 40) / k);
        const vctx = renderer.getContext();
        vctx.setFont('Arial', 10);
        let x = 0;
        const tiesR = [], tiesL = [];
        const melodyMap = new Map();
        const drawLater = [];
        measures.forEach((m, mi) => {
          const kIdx = line.measures.indexOf(m);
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
          const treble = single ? null : mk(trebleY), bass = mk(bassY);
          if (mi === 0) {
            if (treble) treble.addClef('treble').addKeySignature(keyName);
            bass.addClef('bass').addKeySignature(keyName);
            if (isSongStart || m.timeChange) { if (treble) treble.addTimeSignature(`${tsig.num}/${tsig.den}`); bass.addTimeSignature(`${tsig.num}/${tsig.den}`); }
          } else if (m.timeChange) { if (treble) treble.addTimeSignature(`${tsig.num}/${tsig.den}`); bass.addTimeSignature(`${tsig.num}/${tsig.den}`); }
          if (treble) treble.setContext(vctx).draw();
          bass.setContext(vctx).draw();
          if (treble) {
            if (mi === 0) {
              new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.BRACE).setContext(vctx).draw();
              new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(vctx).draw();
            }
            new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_RIGHT).setContext(vctx).draw();
          }
          // auto chord segments (also used to carry the chord into the next bar)
          const { segs, carryOut } = chordSegments(m, state.carry, mTicks);
          state.carry = carryOut;
          const pts = []; // {t, sn} anchors for the overlay (chords, lyrics, cursor)
          const autoNotes = (hand) => {
            const out = [];
            if (!segs.length) { H.vfDurations(mTicks).forEach(p => out.push(new VF.StaveNote({ keys: [hand === 'rh' ? 'b/4' : 'd/3'], duration: p.dur + 'r', clef: hand === 'rh' ? 'treble' : 'bass' }))); return out; }
            segs.forEach(seg => {
              const tones = T.chordTones(seg.parsed);
              const parts = H.vfDurations(seg.ticks);
              if (!tones) { parts.forEach(p => out.push(new VF.StaveNote({ keys: [hand === 'rh' ? 'b/4' : 'd/3'], duration: p.dur + 'r', clef: hand === 'rh' ? 'treble' : 'bass' }))); return; }
              let keys;
              if (hand === 'rh') { const rh = voiceRH(tones, state.prevTop); state.prevTop = rh[rh.length - 1]; keys = rh.map(mm => midiToVf(mm, dc.toKey)); }
              else keys = voiceLH(tones).map(mm => midiToVf(mm, dc.toKey));
              const own = [];
              parts.forEach(p => {
                const sn = hand === 'rh' ? new VF.StaveNote({ keys, duration: p.dur, auto_stem: true }) : new VF.StaveNote({ keys, duration: p.dur, clef: 'bass', stem_direction: 1 });
                if (p.dots) VF.Dot.buildAndAttach([sn], { all: true });
                own.push(sn); out.push(sn);
              });
              for (let i = 0; i + 1 < own.length; i++) (hand === 'rh' ? tiesR : tiesL).push(new VF.StaveTie({ first_note: own[i], last_note: own[i + 1], first_indices: keys.map((_, j) => j), last_indices: keys.map((_, j) => j) }));
              if (hand === 'rh' || single) pts.push({ t: seg.tick, sn: own[0], seg });
            });
            return out;
          };
          const written = (part, clef) => {
            const pm = part && part.measures[kIdx];
            if (!pm || !pm.notes.length) return null;
            const wn = writtenNotes(VF, pm.notes, dc.toKey, clef);
            wn.ties.forEach(t => (clef === 'bass' ? tiesL : tiesR).push(new VF.StaveTie({ first_note: t.a, last_note: t.b, first_indices: t.idx, last_indices: t.idx })));
            pm.notes.forEach(n => { const l = wn.map.get(n); if (l && l.length) pts.push({ t: n.tick, sn: l[0], n }); });
            return wn;
          };
          let rhNotes = null, rhW = null;
          if (!single) {
            if (rhPart) { rhW = written(rhPart, 'treble'); if (rhW) { rhNotes = rhW.list; if (mode.rh === 'melody') rhW.map.forEach((l, n) => melodyMap.set(n, l)); } }
            if (!rhNotes) rhNotes = autoNotes('rh');
          }
          let lhW = lhPart ? written(lhPart, 'bass') : null;
          const lhNotes = lhW ? lhW.list : autoNotes('lh');
          const voices = [];
          const mkVoice = (notes, stave) => { const v = new VF.Voice({ num_beats: tsig.num, beat_value: tsig.den }).setMode(VF.Voice.Mode.SOFT).addTickables(notes); VF.Accidental.applyAccidentals([v], keyName); v.setStave(stave); voices.push({ v, stave, notes }); return v; };
          const vR = rhNotes ? mkVoice(rhNotes, treble) : null;
          const vL = mkVoice(lhNotes, bass);
          const fmt = new VF.Formatter();
          if (vR) fmt.joinVoices([vR]);
          fmt.joinVoices([vL]);
          const st0 = treble || bass;
          const jw = st0.getNoteEndX() - st0.getNoteStartX() - VF.Stave.defaultPadding;
          fmt.format(voices.map(x => x.v), jw, { align_rests: false, context: vctx });
          const beams = [];
          const bg = tsig.den === 8 ? [new VF.Fraction(3, 8)] : [new VF.Fraction(1, 4)];
          [rhW, lhW].forEach(wn => { if (!wn) return; try { beams.push(...VF.Beam.generateBeams(wn.list, { groups: bg })); } catch (e) { } wn.tuplets.forEach(tg => { try { drawLater.push(new VF.Tuplet(tg.notes, { num_notes: tg.info.num, notes_occupied: tg.info.den })); } catch (e) { } }); });
          voices.forEach(x => x.v.draw(vctx, x.stave));
          beams.forEach(b => b.setContext(vctx).draw());
          pts.sort((a, b) => a.t - b.t);
          m._pts = pts; m._x = x; m._w = w; m._stave = st0; m._mTicks = mTicks; m._segs = segs;
          x += w;
        });
        drawLater.forEach(t => t.setContext(vctx).draw());
        // melody ties across notes (pianofull)
        if (melodyMap.size) melodyMap.forEach((list, n) => { if (n.tie && n.kind === 'note' && n._next && melodyMap.has(n._next)) tiesR.push(new VF.StaveTie({ first_note: list[list.length - 1], last_note: melodyMap.get(n._next)[0], first_indices: [0], last_indices: [0] })); });
        tiesR.forEach(t => t.setContext(vctx).draw()); tiesL.forEach(t => t.setContext(vctx).draw());
        const vsvg = holder.querySelector('svg');
        const vg = S.group(g, { class: 'vf', transform: `scale(${k})` });
        ['stroke', 'stroke-width', 'fill', 'font-family', 'font-size', 'font-weight', 'font-style'].forEach(a => { const v = vsvg.getAttribute(a); if (v) vg.setAttribute(a, v); });
        Array.from(vsvg.childNodes).forEach(c => vg.appendChild(c));
        // overlay
        const over = S.group(g, { class: 'overlay' });
        let lastChordRight = -1e9;
        const dirOcc = []; // chord labels + directions above this system: [{x0, x1, row}]
        const diagItems = [];
        const xOfTick = (m, tick) => {
          const start = m._stave.getNoteStartX() * k + 4, end = m._x + m._w - 10;
          const pts = (m._pts || []).map(p => ({ t: p.t, x: p.sn.getAbsoluteX() * k }));
          if (!pts.length) return start + (tick / m._mTicks) * (end - start);
          pts.push({ t: Math.max(m._mTicks, m.ticks || 0), x: end });
          if (tick <= pts[0].t) return pts[0].x;
          for (let i = 0; i + 1 < pts.length; i++) if (tick < pts[i + 1].t) return pts[i].x + (tick - pts[i].t) / Math.max(1, pts[i + 1].t - pts[i].t) * (pts[i + 1].x - pts[i].x);
          return end;
        };
        const topY = single ? bassY : trebleY;
        measures.forEach((m, mi) => {
          m.chords.forEach(ch => {
            const label = dc.label(ch.parsed);
            const cw = S.measure(label, 14, S.FONT_CHORD, 'bold');
            let cx = ch.atEnd ? m._x + m._w - cw - 6 : xOfTick(m, ch.tick) - 2;
            if (cx < lastChordRight + 5) cx = lastChordRight + 5;
            if (cx + cw > H.CONTENT_W + 2) cx = Math.max(lastChordRight + 3, H.CONTENT_W + 2 - cw);
            ch._pos = { page: pageIdx, x: cx + H.PAGE.mx, y: pageY + H.PAGE.mt + labelRow + PIANO.chordY };
            lastChordRight = cx + H.chordText(over, cx, PIANO.chordY, label, { halo: true });
            dirOcc.push({ x0: cx, x1: lastChordRight, row: 0 });
            if (diagRow) diagItems.push(H.diagramItem(cx, ch, dc, song, opts));
          });
          H.drawDirections(over, H.placeDirections(m.directions.map(d => d.kind === 'dynamic' ? Object.assign({}, d, { kind: 'text' }) : d), m._x, m._x + m._w, t => xOfTick(m, t), dirOcc, (d, ds) => ds.size, 'staff'), PIANO.chordY, 13);
          if (m.volta) {
            const y = topY - 12;
            const x0 = m._x + (mi === 0 ? m._stave.getNoteStartX() * k - m._x - 10 : 2), x1 = m._x + m._w - 2;
            if (!m.voltaCont) S.line(over, x0, y, x0, y + 10); S.line(over, m.voltaCont && mi > 0 ? m._x : x0, y, x1, y);
            if (m.barEnd === ':|' || m.barEnd === '||' || m.barEnd === '|]') S.line(over, x1, y, x1, y + 10);
            if (!m.voltaCont) S.text(over, x0 + 4, y + 9, m.volta, { size: 10, weight: 'bold' });
          }
          m._box = { page: pageIdx, x0: m._x + H.PAGE.mx, x1: m._x + m._w + H.PAGE.mx, top: pageY + H.PAGE.mt + labelRow + 2, bottom: pageY + H.PAGE.mt + h - 2, view: 'piano' };
          // lyrics: under the melody note itself when the melody is drawn, else by tick
          m.notes.forEach(n => {
            const ml = melodyMap.get(n);
            const nx = ml ? ml[0].getAbsoluteX() * k + 5.5 * k : xOfTick(m, n.tick);
            n._pos = { page: pageIdx, x: nx + H.PAGE.mx, y: pageY + H.PAGE.mt + labelRow + topY + 20 * k, sysTop: pageY + H.PAGE.mt, sysH: h, w: 16 };
            n._lyricPos = [];
            if (opts.showLyrics === false || n.kind !== 'note') return;
            for (let vi = 0; vi < nVerses; vi++) { const l = n.lyric && n.lyric[vi]; n._lyricPos[vi] = { page: pageIdx, x: nx + H.PAGE.mx, y: pageY + H.PAGE.mt + labelRow + lyricY + vi * 16, size: 13 }; if (l && l.text) S.text(over, nx, lyricY + vi * 16, l.text, { size: 13, anchor: 'middle' }); else if (l && l.ext) S.line(over, nx - 5, lyricY + vi * 16 - 4, nx + 5, lyricY + vi * 16 - 4, { width: 0.8 }); }
          });
        });
        if (diagRow) H.drawDiagramBand(over, diagItems, measures, opts, PIANO.chordY - 14);
      },
    };
  }
  function pianoSystemBlock(song, line, measures, ctx) {
    return grandSystemBlock(song, line, measures, ctx, { rh: line.rh ? 'written' : 'auto', lh: line.lh ? 'written' : 'auto' });
  }
  function pianoFullSystemBlock(song, line, measures, ctx) {
    return grandSystemBlock(song, line, measures, ctx, { rh: 'melody', lh: line.lh ? 'written' : 'auto' });
  }
  /** bass staff: the bass: line (or lh:), else chord roots */
  function bassStaffSystemBlock(song, line, measures, ctx) {
    const src = line.bass ? 'bass' : line.lh ? 'lh' : null;
    return grandSystemBlock(song, line, measures, ctx, { single: 'bass', lh: src ? 'written' : 'auto', lhSource: src });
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
        if (sectionName) H.sectionLabelBox(g0, 0, 13, sectionName, ctx.sectionSrc);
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

  /** melody-less holder lines (rh:/lh:/bass: in a section without melody): chunks of 4 bars */
  function standaloneBlocks(song, line, ctx, kind) {
    const part = kind === 'bass' ? (line.bass || line.lh) : (line.rh || line.lh);
    if (!part || !part.measures.length) return null;
    const blocks = [];
    for (let i = 0; i < part.measures.length; i += 4) {
      const ms = part.measures.slice(i, i + 4);
      const pseudo = { measures: part.measures, lyrics: [], rh: line.rh, lh: line.lh, bass: line.bass, src: line.src };
      const c = Object.assign({}, ctx, { sectionName: i === 0 ? ctx.sectionName : '' });
      blocks.push(kind === 'bass' ? bassStaffSystemBlock(song, pseudo, ms, c) : grandSystemBlock(song, pseudo, ms, c, { rh: line.rh ? 'written' : 'auto', lh: line.lh ? 'written' : 'auto' }));
    }
    const h = blocks.reduce((a, b) => a + b.h, 0);
    return { h, draw(g, pageIdx, pageY) { let y = 0; blocks.forEach(b => { const gg = S.group(g, { transform: `translate(0,${y})` }); b.draw(gg, pageIdx, pageY + y); y += b.h; }); } };
  }

  R.registerView('piano', { system: pianoSystemBlock, chordLine: pianoChordLineBlock, standalone: (song, line, ctx) => standaloneBlocks(song, line, ctx, 'piano') });
  R.registerView('pianofull', { system: pianoFullSystemBlock, chordLine: pianoChordLineBlock, standalone: (song, line, ctx) => standaloneBlocks(song, line, ctx, 'piano') });
  global.MstPiano = { voiceRH, voiceLH, midiToVf, writtenNotes, grandSystemBlock, pianoSystemBlock, pianoFullSystemBlock, bassStaffSystemBlock, standaloneBlocks, chordSegments };
})(typeof window !== 'undefined' ? window : globalThis);
