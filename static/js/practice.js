/* MuSheefacT — practice mode: timeline, player (metronome / strum / arpeggio / melody), cursor on the score.
   The timeline follows mst/timeline.py (repeats, numbered endings, >> refs, D.C./D.S., section @key,
   capo-mode raise, swing, pickup strum) and the tempo map follows mst/midi.py (section @tempo per run, <=N>
   until the section ends); dynamics scale the melody, line/section strum:/arp: overrides. */
(function (global) {
  'use strict';
  const T = global.MstTheory, A = global.MstAudio, PT = global.MstPatterns, C = global.MstChords, S = global.MstSvg;
  const Q = 48;
  const DYN_VEL = { ppp: 0.3, pp: 0.4, p: 0.5, mp: 0.62, mf: 0.75, f: 0.88, ff: 0.97, fff: 1, sf: 1, sfz: 1, fp: 0.6 };

  /* ---------------- timeline (same rules as mst/timeline.py) ---------------- */
  function measureTicks(t) { return t.num * (Q * 4 / t.den); }
  const isNum = v => typeof v === 'number' && isFinite(v);

  function hasRepeatBars(ms) { return ms.some(m => m.barStart === '|:' || m.barEnd === ':|' || m.barEnd === ':|:'); }
  /** `times` plays of a section without repeat barlines; play r carries secPass so <1.>/<2.> endings alternate */
  function passes(ms, times) {
    if (times <= 1 || hasRepeatBars(ms)) return ms.slice();
    const out = [];
    for (let r = 0; r < times; r++) ms.forEach(m => out.push(Object.assign({}, m, { secPass: r + 1 })));
    return out;
  }

  /** Flatten the song into measures in played-structure order. Chord-lyric lines become one measure per chord.
   *  With `expand`: section xN repeats (when the section has no repeat barlines) and `>> X xN` references are
   *  expanded like mst/timeline.py collect_measures — a `>>` copy keeps its source section (si: key, tempo,
   *  strum of the replayed section), records the referencing section in refSi and is appended after the
   *  section's own measures. txFor(si) (optional) gives the chord transform of section si. */
  function collectMeasures(song, tx, ov, expand, txFor) {
    const baseTx = tx || (p => p);
    // override map: keyed by the chord object, or by its source position "ln:a" (survives a re-parse)
    const ovp = (ref, parsed, ln) => {
      if (!ov) return parsed;
      if (ov.has(ref)) return ov.get(ref);
      const src = ref && ref.src; const l = src && src.ln != null ? src.ln : ln;
      if (src && l != null) { const k = l + ':' + src.a; if (ov.has(k)) return ov.get(k); }
      return parsed;
    };
    function melodyMeasures(sec, si, f) {
      const out = [];
      sec.lines.forEach(line => {
        if (line.type === 'melody' && !line.standalone) {
          line.measures.forEach((m, mi) => {
            const tsig = m.time || song.time;
            out.push({ m, line, sec, si, mi, time: tsig, nominal: measureTicks(tsig), ticks: m.ticks || measureTicks(tsig), notes: m.notes, chords: m.chords.filter(c => !c.atEnd).map(c => ({ tick: c.tick, parsed: f(ovp(c, c.parsed)), src: c })), endChords: m.chords.filter(c => c.atEnd).map(c => ({ tick: c.tick, parsed: f(ovp(c, c.parsed)), src: c })), barStart: m.barStart, barEnd: m.barEnd, volta: m.volta, directions: m.directions || [] });
          });
        } else if (line.type === 'chordlyric') {
          line.segments.forEach(seg => {
            if (!seg.chord) return;
            const tsig = sec.time || song.time;
            const info = global.MstParser && global.MstParser.chordTokenInfo ? global.MstParser.chordTokenInfo(seg.chord) : { name: seg.chord };
            const parsed = f(ovp(seg, T.parseChord(info.name), line.src));
            out.push({ seg, line, sec, si, time: tsig, nominal: measureTicks(tsig), ticks: measureTicks(tsig), notes: [], chords: [{ tick: 0, parsed, seg }], endChords: [], chordOnly: true, directions: [] });
          });
        }
      });
      return out;
    }
    const out = [];
    const byName = new Map();
    const lookup = name => {
      if (byName.has(name)) return byName.get(name);
      const k = String(name || '').trim().toLowerCase();
      for (const [n, ms] of byName) if (n.trim().toLowerCase() === k) return ms;
      return null;
    };
    song.sections.forEach((sec, si) => {
      const ms = melodyMeasures(sec, si, txFor ? txFor(si) : baseTx);
      if (sec.name && !byName.has(sec.name)) byName.set(sec.name, ms);
      if (!expand) { out.push(...ms); return; }
      out.push(...passes(ms, ms.length ? Math.max(1, sec.repeat || 1) : 1));
      sec.lines.forEach(line => {
        if (line.type !== 'ref') return;
        const src = lookup(line.section);
        if (!src) return;
        const reps = Math.max(1, line.repeat || 1);
        for (let r = 0; r < reps; r++) {
          const extra = reps > 1 && !hasRepeatBars(src) ? { secPass: r + 1 } : {};
          const copies = src.map(m => Object.assign({}, m, { refSi: si, ref: line.section }, extra));
          if (copies.length) copies[0].refStart = true;
          out.push(...copies);
        }
      });
    });
    return out;
  }

  const JUMPS = ['D.C.', 'D.C. al Fine', 'D.C. al Coda', 'D.S.', 'D.S. al Fine', 'D.S. al Coda'];
  const dirTexts = m => new Set((m.directions || []).map(d => d.text));
  /** Expand |: :| repeats with numbered endings <1.> <2.> <1.2.> <3.> … (+ one D.C./D.S. jump), as
   *  mst/timeline.py expand_repeats. A `:|` goes back to the last `|:`, double bar or section start; a repeat
   *  is played as many times as its highest ending number (at least twice); measures with secPass (plays of
   *  an [X x2] section / `>> X x2` without repeat barlines) pick their ending by it. Returns [{idx, pass}] */
  function expandRepeats(ms, enabled) {
    if (!enabled) return ms.map((_, i) => ({ idx: i, pass: 1 }));
    const order = [];
    let i = 0, repStart = 0, repEnd = -1, pss = 1, guard = 0, jumped = false;
    const done = new Set(); // a :| whose passes are all played
    const voltaNums = v => String(v || '').split('.').filter(x => /^\d+$/.test(x)).map(Number);
    const totalPasses = end => {
      let nums = [];
      for (let k = repStart; k <= end; k++) nums = nums.concat(voltaNums(ms[k].volta));
      for (let k = end + 1; k < ms.length && ms[k].volta; k++) nums = nums.concat(voltaNums(ms[k].volta));
      return Math.max(2, ...nums);
    };
    while (i < ms.length && guard++ < 5000) {
      const m = ms[i];
      if (pss > 1 && repEnd >= 0 && i > repEnd && !m.volta) { pss = 1; repEnd = -1; } // past the last ending
      const fresh = (pss === 1 || i > repEnd) && !jumped; // not on the way back through a repeat
      const secStart = i === 0 || m.refStart || ms[i - 1].si !== m.si;
      if (fresh && (secStart || m.barStart === '|:')) { repStart = i; pss = 1; repEnd = -1; }
      const p = m.secPass || (jumped ? 2 : pss);
      if (m.volta && voltaNums(m.volta).indexOf(p) < 0) { i++; continue; }
      order.push({ idx: i, pass: m.secPass || pss });
      const dirs = dirTexts(m);
      if (jumped && dirs.has('Fine')) break;
      if (jumped && dirs.has('To Coda')) {
        let coda = -1;
        for (let k = i + 1; k < ms.length; k++) if (dirTexts(ms[k]).has('Coda')) { coda = k; break; }
        if (coda >= 0) { i = coda; continue; }
      }
      if (!jumped && (m.barEnd === ':|' || m.barEnd === ':|:')) {
        if (!done.has(i) && pss < totalPasses(i)) { pss++; repEnd = i; i = repStart; continue; }
        done.add(i);
        if (!(i + 1 < ms.length && ms[i + 1].volta)) { pss = 1; repEnd = -1; }
        if (m.barEnd === ':|:') repStart = i + 1;
      } else if (!jumped && (m.barEnd === '||' || m.barEnd === '|]') && (pss === 1 || i > repEnd)) repStart = i + 1;
      if (!jumped && JUMPS.some(j => dirs.has(j))) {
        jumped = true;
        if (Array.from(dirs).some(d => d.startsWith('D.S.'))) { let k = 0; while (k < ms.length && !dirTexts(ms[k]).has('Segno')) k++; i = k < ms.length ? k : 0; }
        else i = 0;
        continue;
      }
      i++;
    }
    return order;
  }

  function midiOf(n, key) {
    if (n.kind !== 'note') return null;
    // notes under <8va>/<8vb> are written at sounding pitch (spec §4.3): no octave shift here
    return T.degreeToPitch(key, n.degree, n.acc, n.oct).midi;
  }
  function midisOf(n, key) {
    if (n.kind !== 'note') return null;
    // parser: `stacked` holds the pitches above the main note (1+3 → main 1, stacked [3]; 1+3+5 → stacked [3, 5])
    if (n.stacked && n.stacked.length) return [midiOf(n, key)].concat(n.stacked.map(p => T.degreeToPitch(key, p.degree, p.acc, p.oct).midi));
    return [midiOf(n, key)];
  }

  /** Semitones `capo-mode: raise` adds to playback (section @capo overrides the header capo) */
  function capoRaise(song, si) {
    if (String(song.meta['capo-mode'] || '').trim().toLowerCase() !== 'raise') return 0;
    const sec = song.sections[si];
    const c = sec && sec.attrs ? sec.attrs.capo : null;
    return Number.isInteger(c) ? c : (parseInt(song.meta.capo, 10) || 0);
  }
  /** Swing ratio of section si (section @swing overrides the header swing), or null */
  function swingOf(song, si) {
    const sec = song.sections[si];
    const v = sec && sec.attrs ? sec.attrs.swing : null;
    if (isNum(v)) return v;
    return isNum(song.meta.swing) ? song.meta.swing : null;
  }
  /** spec §2.2 swing: an off-beat eighth (half-way through a quarter beat) moves to `sw` of the beat (x/4 meters).
   *  `t` is relative to the measure start. Same as mst/timeline.py swing_tick. */
  function swingRel(t, sw, time) {
    if (sw == null || Math.abs(sw - 0.5) < 0.01 || !time || time.den !== 4) return t;
    const off = ((t % Q) + Q) % Q;
    if (Math.abs(off - Q / 2) < 0.5) return t - off + Q * sw;
    return t;
  }

  /** Build the timeline for playback (mst/timeline.py build_timeline + the tempo map of mst/midi.py).
   *  Notes, chords and pattern slots carry absolute, already-swung ticks.
   *  opts: {key (display), repeats, strum, arp, capo, override, baseTempo, patternFor(measureInfo) → pattern|null (譜上指定),
   *  capoInKey (the app: opts.key already includes the header capo, so only a section @capo's difference is added)} */
  function buildTimeline(song, opts) {
    opts = opts || {};
    const headerUp = opts.capoInKey ? capoRaise(song, -1) : 0;
    const raiseOf = si => capoRaise(song, si) - headerUp;
    const key = opts.key ? T.parseKey(opts.key) : song.key;
    const semis = T.keyDistance(song.key, key);
    const live = p => p && !p.nc && !p.unparsed;
    // per-section key (melody degrees of an @key section are relative to that key, moved with the playback key)
    const keys = song.sections.map(sec => (sec.key ? T.transposeKey(sec.key, semis) : key));
    const txFor = si => {
      const r = raiseOf(si);
      if (!r) return semis ? (p => (live(p) ? T.transposeChord(p, semis, key, song.key) : p)) : (p => p);
      const toKey = T.transposeKey(key, r);
      return p => (live(p) ? T.transposeChord(p, semis + r, toKey, song.key) : p);
    };
    const expand = opts.repeats !== false;
    const ms = collectMeasures(song, null, opts.override || null, expand, txFor);
    const order = expandRepeats(ms, expand);
    const played = [];
    let tick = 0, carry = null, lastNote = null;
    const baseTempo = song.meta.tempo || opts.baseTempo || 80;
    let scale = 1, vel = 0.9;
    const tempoMap = [{ tick: 0, scale: 1 }];
    const setScale = (t, s) => { if (!(s > 0) || Math.abs(s - scale) < 1e-9) return; scale = s; const last = tempoMap[tempoMap.length - 1]; if (last.tick === t) last.scale = s; else tempoMap.push({ tick: t, scale: s }); };
    // sections → ranges in played order (for looping)
    const sections = [];
    order.forEach((o, pi) => {
      const m = ms[o.idx];
      const sec = song.sections[m.si];
      const secKey = keys[m.si];
      // section runs: a new section, or a >> copy (not when its own :| goes back to it)
      const lastRun = sections[sections.length - 1];
      const refRun = m.refStart && (pi === 0 || order[pi - 1].idx < o.idx);
      const secStart = !lastRun || lastRun.si !== m.si || !!refRun;
      if (secStart) {
        const run = { si: m.si, name: sec.name || `段落 ${m.si + 1}`, from: pi, to: pi, startTick: tick, pass: o.pass };
        if (m.refSi != null) run.refSi = m.refSi;
        sections.push(run);
        // section @tempo applies at the first played measure of each run; a section without one is at the base tempo
        setScale(tick, sec.tempo ? sec.tempo / baseTempo : 1);
      } else lastRun.to = pi;
      const pm = { m, idx: o.idx, pass: o.pass, start: tick, ticks: m.ticks, time: m.time, sec, si: m.si, notes: [], chords: [], slots: [], beats: [], chordAt: [], tempoScale: scale, secStart };
      // pattern: explicit selection, else the file's pattern for this line / section (譜上指定)
      let strum = opts.strum, arp = opts.arp;
      if (!strum && !arp && opts.patternFor) { const fp = opts.patternFor(m); if (fp) { if (fp.kind === 'arp') arp = fp; else strum = fp; } }
      const pat = arp || strum;
      // swing: section @swing > header swing (> a swing rhythm picked in the practice bar)
      const fileSwing = swingOf(song, m.si);
      pm.swing = fileSwing != null ? fileSwing : (pat && pat.swing ? 0.67 : null);
      const swt = t => swingRel(t, pm.swing, m.time);
      // chords active in this measure (with carry-over)
      const chords = m.chords.slice().sort((a, b) => a.tick - b.tick);
      const events = [];
      if (!chords.length || chords[0].tick > 0) events.push({ tick: 0, parsed: carry, carried: true });
      chords.forEach(c => events.push({ tick: c.tick, parsed: c.parsed, chord: c }));
      pm.chordAt = events;
      if (m.endChords.length) carry = m.endChords[m.endChords.length - 1].parsed; else if (chords.length) carry = chords[chords.length - 1].parsed;
      events.forEach((e, i) => {
        const end = i + 1 < events.length ? events[i + 1].tick : m.ticks;
        if (live(e.parsed)) pm.chords.push({ tick: tick + swt(e.tick), dur: Math.max(0, swt(end) - swt(e.tick)), name: T.chordToString(e.parsed), parsed: e.parsed, carried: !!e.carried });
      });
      // directions: tempo changes (<=N>, until the section ends) and dynamics
      const dirs = (m.directions || []).slice().sort((a, b) => a.tick - b.tick);
      const velAt = [];
      dirs.forEach(d => {
        if (d.kind === 'tempo' && d.bpm) setScale(tick + Math.min(d.tick, m.ticks), d.bpm / baseTempo);
        const lvl = d.kind === 'dynamic' ? String(d.level || d.text || '').trim().toLowerCase() : '';
        if (lvl && DYN_VEL[lvl] != null) velAt.push({ t: d.tick, v: DYN_VEL[lvl] });
      });
      // beats
      const beatTicks = m.time.den === 8 ? Q / 2 * 3 : Q; // 6/8: dotted-quarter pulse
      for (let b = 0; b * beatTicks < m.ticks - 1; b++) pm.beats.push({ tick: tick + b * beatTicks, accent: b === 0 });
      // melody notes (capo raise, swing, tie merging)
      const up = raiseOf(m.si);
      m.notes.forEach(n => {
        if (n.kind !== 'note') return;
        while (velAt.length && velAt[0].t <= n.tick) vel = velAt.shift().v;
        const midis = midisOf(n, secKey).map(x => x + up);
        const midi = midis[0];
        const t0 = swt(n.tick), dur = swt(n.tick + n.ticks) - t0;
        if (n.tiedFrom && lastNote && lastNote.midi === midi) { lastNote.dur += dur; lastNote.tieTo = n; return; }
        const artic = n.artic || [];
        const ev = { tick: tick + t0, dur, midi, midis, n, vel: vel * (artic.indexOf('accent') >= 0 ? 1.15 : 1), staccato: artic.indexOf('staccato') >= 0 };
        if (Array.isArray(n.grace) && n.grace.length) ev.graces = n.grace.map(g => midiOf(g, secKey)).filter(x => x != null).map(x => x + up);
        pm.notes.push(ev);
        lastNote = ev;
      });
      // pattern slots
      const chordAt = t => { const ev = events.filter(e => e.tick <= t + 0.5).pop(); return ev ? ev.parsed : null; };
      if (arp) {
        // arpeggio: per-chord slices restarting at T — same helper the TAB view draws with
        const pp = PT.parsePattern(arp.s || arp.seq || (arp.tokens || []).join(''), m.time, arp.spb);
        PT.arpBarSteps(pp, chords.map(c => c.tick), m.ticks, m.time).forEach(stp => {
          pm.slots.push({ tick: tick + swt(stp.tick), tok: stp.tok, parsed: chordAt(stp.tick), kind: 'pick', accent: stp.tick === 0, seg: stp.seg, segIdx: stp.i });
        });
      } else if (strum) {
        // strum: the pattern cycles per bar; the song's first, short bar (pickup) plays the pattern's tail (spec §8)
        const pp = PT.parsePattern(strum.s || strum.seq || (strum.tokens || []).join(''), m.time, strum.spb);
        const pickup = o.idx === 0 && !m.chordOnly && m.ticks < m.nominal;
        PT.strumBarSteps(pp, m.ticks, m.time, pickup, m.nominal).forEach(stp => {
          pm.slots.push({ tick: tick + swt(stp.tick), tok: stp.tok, parsed: chordAt(stp.tick), kind: 'strum', accent: strum.acc ? strum.acc.includes(stp.i % pp.tokens.length) : stp.i === 0 });
        });
      }
      played.push(pm);
      tick += m.ticks;
    });
    sections.forEach(s => { s.endTick = played[s.to].start + played[s.to].ticks; });
    // tempo warp: "base-tempo ticks" elapsed at tick t (1 / scale per tick)
    const segs = tempoMap.map(p => ({ tick: p.tick, scale: p.scale }));
    let accW = 0;
    segs.forEach((s, i) => { s.w = accW; const next = segs[i + 1]; if (next) accW += (next.tick - s.tick) / s.scale; });
    function warp(t) { let i = segs.length - 1; while (i > 0 && segs[i].tick > t) i--; const s = segs[i]; return s.w + (t - s.tick) / s.scale; }
    function unwarp(w) { let i = segs.length - 1; while (i > 0 && segs[i].w > w) i--; const s = segs[i]; return s.tick + (w - s.w) * s.scale; }
    return { played, sections, total: tick, key, semis, tempoMap: segs, warp, unwarp, baseTempo };
  }

  /* ---------------- player ---------------- */
  const player = { running: false, tl: null, bpm: 80, startTime: 0, startTick: 0, endTick: 0, loop: true, countIn: true, tailBeats: 0, tailAt: null, metro: true, chord: true, melody: true, voicings: new Map(), cursorCb: null, timer: null, nextEvIdx: 0, events: [], tone: 'guitar', onStop: null, capo: 0, song: null };
  function secPerTick() { return 60 / player.bpm / Q; }

  function voicingFor(parsed) {
    if (!parsed || parsed.nc || parsed.unparsed) return null;
    const key = T.chordToString(parsed);
    if (player.voicings.has(key)) return player.voicings.get(key);
    let v = null;
    // the chord sounds in the display key; with a capo the hands play the shape chord (display key − capo) and the capo adds it back
    const capo = player.capo || 0;
    let lookup = parsed;
    if (capo && player.tl) { const shapeKey = T.transposeKey(player.tl.key, -capo); lookup = T.transposeChord(parsed, -capo, shapeKey, player.tl.key); }
    const vc = C.voicing(T.chordToString(lookup), player.customChords);
    if (vc) v = vc.frets.map(f => (f < 0 ? null : f + capo));
    player.voicings.set(key, v);
    return v;
  }
  let prevTop = null;
  function blockMidis(parsed) {
    const tones = T.chordTones(parsed); if (!tones) return null;
    const PI = global.MstPiano;
    if (PI) { const rh = PI.voiceRH(tones, prevTop); prevTop = rh[rh.length - 1]; return PI.voiceLH(tones).concat(rh); }
    const root = 40 + (((tones.bassPc - 4) % 12) + 12) % 12;
    return [root].concat(tones.pcs.slice(0, 4).map(pc => 60 + pc));
  }

  /** swing of an absolute tick inside played measure pm (buildTimeline already swings notes, chords and slots) */
  function swingTick(t, pm) { return pm ? pm.start + swingRel(t - pm.start, pm.swing, pm.time) : t; }
  function buildEvents(tl, fromTick, toTick) {
    const ev = [];
    const W = tl.warp || (t => t);
    const push = e => { e.ts = e.t; ev.push(e); }; // ticks are already swung by buildTimeline
    tl.played.forEach(pm => {
      if (pm.start + pm.ticks <= fromTick || pm.start >= toTick) return;
      pm.beats.forEach(b => { if (b.tick >= fromTick && b.tick < toTick) push({ t: b.tick, kind: 'beat', accent: b.accent, pm }); });
      pm.slots.forEach(sl => { if (sl.tick >= fromTick && sl.tick < toTick) push({ t: sl.tick, kind: sl.kind, tok: sl.tok, parsed: sl.parsed, accent: sl.accent, pm }); });
      if (!pm.slots.length) pm.chords.forEach(c => { const t = c.tick, dur = c.dur; if (t >= fromTick && t < toTick && c.parsed) push({ t, kind: 'block', parsed: c.parsed, dur, durW: W(t + dur) - W(t), pm }); });
      pm.notes.forEach(n => { if (n.tick >= fromTick && n.tick < toTick && n.midi != null) push({ t: n.tick, kind: 'note', midi: n.midi, midis: n.midis, graces: n.graces, vel: n.vel, staccato: n.staccato, dur: n.dur, durW: W(n.tick + n.dur) - W(n.tick), pm }); });
    });
    ev.sort((a, b) => a.ts - b.ts);
    return ev;
  }
  function start(song, tl, o) {
    stop();
    const ctx = A.unlock();
    Object.assign(player, o);
    player.song = song; player.tl = tl; player.running = true;
    player.voicings = new Map();
    const begin = () => {
      const useAudio = !!(ctx && ctx.state === 'running');
      player.useAudio = useAudio;
      const from = player.startTick, to = player.endTick;
      player.events = buildEvents(tl, from, to);
      player.nextEvIdx = 0;
      // warm buffers for the first few chords
      if (useAudio) { const seen = new Set(); player.events.forEach(e => { if ((e.kind === 'strum' || e.kind === 'pick') && e.parsed) { const k = T.chordToString(e.parsed); if (!seen.has(k) && seen.size < 12) { seen.add(k); A.warm(voicingFor(e.parsed), e.kind); } } }); }
      countInFrom(from, A.now() + 0.15, player.countIn);
      player.timer = setInterval(tick, 25);
      tick();
      raf();
    };
    if (ctx && ctx.state !== 'running' && ctx.resume) { let done = false; const once = () => { if (!done) { done = true; begin(); } }; ctx.resume().then(once, once); setTimeout(once, 400); }
    else begin();
  }
  /** start playing tick `from` at time `at`, after one measure of count-in clicks when `on` (the measure `from` starts;
   *  at its own tempo: its section @tempo / <=N> warp the clicks like playback does) */
  function countInFrom(from, at, on) {
    const tl = player.tl;
    const countPm = on ? (tl.played.find(pm => pm.start >= from) || tl.played[0]) : null;
    const countTicks = countPm ? countPm.ticks : 0;
    const warpT = tl.warp || (t => t);
    const countW = countPm ? warpT(countPm.start + countTicks) - warpT(countPm.start) : 0;
    const clickW = countPm && countTicks ? countW / countTicks : 1; // warped length of one tick
    player.countTicks = countTicks;
    player.countStart = at;
    player.startTime = at + countW * secPerTick();
    if (player.useAudio && countTicks) { const bt = Q; for (let b = 0; b * bt < countTicks; b++) A.playClick(at + b * bt * clickW * secPerTick(), b === 0); }
  }
  /** seconds of 結尾留白 after the range end: only when the range ends where the song ends (tailBeats quarter beats at
   *  the current tempo, rounded up to whole measures of the last measure's meter so the next count-in starts on a downbeat) */
  function tailSecs() {
    const tl = player.tl, n = +player.tailBeats || 0;
    if (!tl || n <= 0 || player.endTick < tl.total) return 0;
    const last = tl.played[tl.played.length - 1], bar = last && last.ticks ? last.ticks : 4 * Q;
    const ticks = Math.ceil(n * Q / bar) * bar;
    return ticks * secPerTick();
  }
  /** metronome clicks through the 結尾留白 (the last chord keeps ringing — nothing is cut at the song's end any more) */
  function scheduleTail(endAt, secs) {
    if (!player.useAudio || !player.metro || secs <= 0) return;
    const last = player.tl.played[player.tl.played.length - 1];
    const beatT = last && last.time && last.time.den === 8 ? Q / 2 * 3 : Q, per = last && last.beats && last.beats.length ? last.beats.length : 4;
    const step = beatT * secPerTick();
    for (let b = 0; b * step < secs - 1e-6; b++) A.playClick(endAt + b * step, b % per === 0);
  }
  function W(t) { return player.tl && player.tl.warp ? player.tl.warp(t) : t; }
  function UW(w) { return player.tl && player.tl.unwarp ? player.tl.unwarp(w) : w; }
  function tickToTime(t) { return player.startTime + (W(t) - W(player.startTick)) * secPerTick(); }
  function tick() {
    if (!player.running) return;
    const now = A.now();
    const horizon = now + 0.15;
    while (player.nextEvIdx < player.events.length) {
      const e = player.events[player.nextEvIdx];
      const at = tickToTime(e.ts != null ? e.ts : e.t);
      if (at > horizon) break;
      player.nextEvIdx++;
      if (at < now - 0.05) continue;
      schedule(e, at);
    }
    if (player.nextEvIdx >= player.events.length) {
      const endAt = tickToTime(player.endTick);
      const tail = tailSecs();
      if (tail && player.tailAt == null && now > endAt - 0.2) { player.tailAt = endAt; player.tailSecs = tail; scheduleTail(endAt, tail); }
      if (now > endAt + tail + 0.05) {
        player.tailAt = null;
        if (player.loop) { // restart from the start of the loop range (not from where playback was first started)
          const from = player.loopFrom != null ? player.loopFrom : player.startTick;
          if (from !== player.startTick) { player.startTick = from; player.events = buildEvents(player.tl, from, player.endTick); }
          player.nextEvIdx = 0;
          // 預備拍 before every repeat too (the cursor jumps back first, so there is time to get to the top of the song)
          countInFrom(from, endAt + tail + 0.02, player.countIn);
        } else { stop(); }
      }
    }
  }
  function schedule(e, at) {
    if (!player.useAudio) return;
    const spt = secPerTick();
    if (e.kind === 'beat') { if (player.metro) A.playClick(at, e.accent); return; }
    if (!player.chord && (e.kind === 'strum' || e.kind === 'pick' || e.kind === 'block')) return;
    if (e.kind === 'strum') { const v = voicingFor(e.parsed); if (v) { if (player.tone === 'piano') { if (e.tok !== '-' && e.tok !== 'X') A.playBlock(blockMidis(e.parsed), at, 0.5, e.accent ? 0.7 : 0.5); } else A.playStrum(e.tok, v, at, e.accent); } return; }
    if (e.kind === 'pick') { const v = voicingFor(e.parsed); if (v) A.playPick(e.tok, v, at); return; }
    if (e.kind === 'block') {
      if (player.tone === 'piano') { const m = blockMidis(e.parsed); if (m) A.playBlock(m, at, Math.max(0.3, (e.durW != null ? e.durW : e.dur) * spt), 0.6); }
      else { const v = voicingFor(e.parsed); if (v) A.playStrum('D', v, at, true); }
      return;
    }
    if (e.kind === 'note') {
      if (!player.melody) return;
      const secs = Math.max(0.12, (e.durW != null ? e.durW : e.dur) * spt * (e.staccato ? 0.45 : 0.95));
      const gain = 0.9 * (e.vel != null ? e.vel / 0.9 : 1);
      (e.graces || []).forEach((g, i, all) => A.playTone(g, Math.max(0, at - (all.length - i) * 0.07), 0.08, gain * 0.7));
      (e.midis || [e.midi]).forEach((mm, i, all) => A.playTone(mm, at, secs, gain / Math.sqrt(all.length)));
      return;
    }
  }
  function stop() {
    player.tailAt = null;
    if (player.timer) { clearInterval(player.timer); player.timer = null; }
    if (A.stopAll) A.stopAll(); // also cancels count-in clicks / look-ahead events of a run that is being replaced
    if (player.running) { player.running = false; if (player.onStop) player.onStop(); }
    if (player.rafId) { cancelAnimationFrame(player.rafId); player.rafId = null; }
    if (player.cursorCb) player.cursorCb(null);
  }
  function currentTick() {
    const now = A.now();
    if (now < player.startTime) { const span = player.startTime - player.countStart; if (span <= 0) return { tick: player.startTick }; return { countIn: true, frac: Math.max(0, (now - player.countStart) / span), tick: player.startTick, beats: Math.max(1, Math.round((player.countTicks || 4 * Q) / Q)) }; }
    const t = UW(W(player.startTick) + (now - player.startTime) / secPerTick());
    // 結尾留白: the cursor rests on the last measure while the tail runs
    if (player.tailAt != null && now >= player.tailAt) return { tick: Math.max(player.startTick, player.endTick - 1), tail: true, frac: Math.min(1, (now - player.tailAt) / (player.tailSecs || 1)), loop: !!player.loop };
    return { tick: t };
  }
  function raf() {
    if (!player.running) return;
    const cur = currentTick();
    if (player.cursorCb) { try { player.cursorCb(cur); } catch (e) { console.error(e); } }
    player.rafId = requestAnimationFrame(raf);
  }
  function setBpm(b) {
    // keep the playhead continuous when the tempo changes mid-play
    if (player.running) { const cur = currentTick(); if (!cur.countIn && !cur.tail) { const now = A.now(); player.bpm = b; player.startTime = now - (W(cur.tick) - W(player.startTick)) * secPerTick(); return; } }
    player.bpm = b;
  }

  /* ---------------- cursor geometry ---------------- */
  /** position of a tick on the rendered pages, from note/chord _pos data. Returns {page, x, y, sysTop, sysH} or null */
  function locate(tl, tick) {
    const pm = tl.played.find(p => tick >= p.start && tick < p.start + p.ticks) || null;
    if (!pm) return null;
    const rel = tick - pm.start;
    const pts = [];
    if (pm.m.chordOnly) { const s = pm.m.seg; if (s && s._pos) pts.push({ t: 0, pos: s._pos }); }
    else {
      pm.m.notes.forEach(n => { if (n._pos) pts.push({ t: n.tick, pos: n._pos }); });
      if (pm.m.m && pm.m.m._beatPos) pm.m.m._beatPos.forEach(b => { if (!pts.some(p => Math.abs(p.t - b.tick) < 1)) pts.push({ t: b.tick, pos: b }); });
      if (!pts.length) pm.m.chords.forEach(c => { const src = c.src || c; if (src._pos) pts.push({ t: c.tick, pos: Object.assign({ sysTop: src._pos.y - 14, sysH: 60 }, src._pos) }); });
    }
    if (!pts.length) return null;
    pts.sort((a, b) => a.t - b.t);
    let i = 0; while (i + 1 < pts.length && pts[i + 1].t <= rel) i++;
    const a = pts[i];
    const next = pts[i + 1];
    let x = a.pos.x;
    if (next && next.pos.page === a.pos.page && Math.abs(next.pos.sysTop - a.pos.sysTop) < 2) {
      const f = Math.min(1, (rel - a.t) / Math.max(1, next.t - a.t));
      x = a.pos.x + f * (next.pos.x - a.pos.x);
    } else {
      // last note of the measure: advance toward the barline (estimate 26px per quarter)
      const span = (pm.ticks - a.t) / Q;
      const f = Math.min(1, (rel - a.t) / Math.max(1, pm.ticks - a.t));
      x = a.pos.x + f * Math.min(60, span * 26);
    }
    return { page: a.pos.page, x, y: a.pos.y, sysTop: a.pos.sysTop, sysH: a.pos.sysH, note: a.pos, pm };
  }

  global.MstPractice = { buildTimeline, collectMeasures, expandRepeats, swingTick, swingRel, capoRaise, swingOf, midisOf, start, stop, setBpm, player, locate, currentTick, buildEvents, schedule, Q };
})(typeof window !== 'undefined' ? window : globalThis);
