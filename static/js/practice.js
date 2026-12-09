/* MuSheefect — practice mode: timeline, player (metronome / strum / arpeggio / melody), cursor on the score.
   v2: section repeats [X x2] and `>> X xN` references are expanded, section @tempo / <=N> build a tempo map,
   @swing / swing: shift off-beat eighths, dynamics scale the melody, line/section strum:/arp: overrides. */
(function (global) {
  'use strict';
  const T = global.MstTheory, A = global.MstAudio, PT = global.MstPatterns, C = global.MstChords, S = global.MstSvg;
  const Q = 48;
  const DYN_VEL = { ppp: 0.3, pp: 0.4, p: 0.5, mp: 0.62, mf: 0.75, f: 0.88, ff: 0.97, fff: 1, sf: 1, sfz: 1, fp: 0.6 };

  /* ---------------- timeline ---------------- */
  function measureTicks(t) { return t.num * (Q * 4 / t.den); }

  /** Flatten the song into measures in played-structure order (section repeats and >> refs expanded when
   *  `expand`). Chord-lyric lines become one measure per chord. */
  function collectMeasures(song, tx, ov, expand) {
    tx = tx || (p => p);
    // override map: keyed by the chord object, or by its source position "ln:a" (survives a re-parse)
    const ovp = (ref, parsed, ln) => {
      if (!ov) return parsed;
      if (ov.has(ref)) return ov.get(ref);
      const src = ref && ref.src; const l = src && src.ln != null ? src.ln : ln;
      if (src && l != null) { const k = l + ':' + src.a; if (ov.has(k)) return ov.get(k); }
      return parsed;
    };
    const out = [];
    const byName = new Map();
    song.sections.forEach((sec, si) => { const k = (sec.name || '').trim().toLowerCase(); if (k && !byName.has(k)) byName.set(k, si); });
    function emitSection(sec, si, depth, viaRef) {
      let first = true;
      sec.lines.forEach(line => {
        if (line.type === 'ref') {
          if (!expand || depth > 2) return;
          const ti = byName.get((line.section || '').trim().toLowerCase());
          if (ti == null) return;
          for (let r = 0; r < Math.max(1, line.repeat || 1); r++) emitSection(song.sections[ti], ti, depth + 1, true);
          first = true;
          return;
        }
        if (line.type === 'melody') {
          line.measures.forEach(m => {
            const tsig = m.time || song.time;
            out.push({ m, line, sec, si, time: tsig, nominal: measureTicks(tsig), ticks: m.ticks || measureTicks(tsig), notes: m.notes, chords: m.chords.filter(c => !c.atEnd).map(c => ({ tick: c.tick, parsed: tx(ovp(c, c.parsed)), src: c })), endChords: m.chords.filter(c => c.atEnd).map(c => ({ tick: c.tick, parsed: tx(ovp(c, c.parsed)), src: c })), barStart: m.barStart, barEnd: m.barEnd, volta: m.volta, directions: m.directions, secStart: first, viaRef });
            first = false;
          });
        } else if (line.type === 'chordlyric') {
          line.segments.forEach(seg => {
            if (!seg.chord) return;
            const tsig = sec.time || song.time;
            const info = global.MstParser && global.MstParser.chordTokenInfo ? global.MstParser.chordTokenInfo(seg.chord) : { name: seg.chord };
            const parsed = tx(ovp(seg, T.parseChord(info.name), line.src));
            out.push({ seg, line, sec, si, time: tsig, nominal: measureTicks(tsig), ticks: measureTicks(tsig), notes: [], chords: [{ tick: 0, parsed, seg }], endChords: [], chordOnly: true, directions: [], secStart: first, viaRef });
            first = false;
          });
        }
      });
    }
    song.sections.forEach((sec, si) => {
      const reps = expand ? Math.max(1, sec.repeat || 1) : 1;
      for (let r = 0; r < reps; r++) emitSection(sec, si, 0, false);
    });
    return out;
  }

  /** Expand |: :| repeats with 1./2. endings. A `:|` goes back to the last `|:`, double bar or section start.
   *  Returns playback order [{idx, pass}] */
  function expandRepeats(ms, enabled) {
    if (!enabled) return ms.map((_, i) => ({ idx: i, pass: 1 }));
    const order = [];
    let i = 0, repeatStart = 0, repeatEnd = -1, pass = 1, guard = 0, prevVolta = null;
    const voltaHas = (v, p) => { if (!v) return true; return v.split('.').filter(Boolean).map(Number).includes(p); };
    while (i < ms.length && guard++ < 20000) {
      const m = ms[i];
      if (pass === 2 && repeatEnd >= 0 && i > repeatEnd && !m.volta && prevVolta) { pass = 1; }
      if (m.secStart && pass === 1 && i > repeatEnd) repeatStart = i;
      if (m.barStart === '|:' && (pass === 1 || i > repeatEnd)) { repeatStart = i; pass = 1; repeatEnd = -1; }
      if (!voltaHas(m.volta, pass)) { prevVolta = m.volta; i++; continue; }
      order.push({ idx: i, pass });
      prevVolta = m.volta;
      if (m.barEnd === ':|' || m.barEnd === ':|:') {
        if (pass === 1) { pass = 2; repeatEnd = i; i = repeatStart; continue; }
        pass = 1;
        if (m.barEnd === ':|:') { repeatStart = i + 1; }
      } else if ((m.barEnd === '||' || m.barEnd === '|]') && pass === 1) repeatStart = i + 1;
      i++;
    }
    return order;
  }

  function midiOf(n, key) {
    if (n.kind !== 'note') return null;
    return T.degreeToPitch(key, n.degree, n.acc, n.oct).midi;
  }
  function midisOf(n, key) {
    if (n.kind !== 'note') return null;
    // parser: `stacked` holds the pitches above the main note (1+3+5 → main 1, stacked [3, 5])
    if (n.stacked && n.stacked.length) return [midiOf(n, key)].concat(n.stacked.map(p => T.degreeToPitch(key, p.degree, p.acc, p.oct).midi));
    return [midiOf(n, key)];
  }

  /** Build the timeline for playback.
   *  opts: {key (display), repeats, strum, arp, capo, override, patternFor(measureInfo) → pattern|null (譜上指定)} */
  function buildTimeline(song, opts) {
    opts = opts || {};
    const key = opts.key ? T.parseKey(opts.key) : song.key;
    const semis = T.keyDistance(song.key, key);
    const tx = semis ? (p => (p && !p.nc && !p.unparsed ? T.transposeChord(p, semis, key, song.key) : p)) : (p => p);
    const ms = collectMeasures(song, tx, opts.override || null, opts.repeats !== false);
    const order = expandRepeats(ms, opts.repeats !== false);
    const played = [];
    let tick = 0, carry = null;
    const baseTempo = song.meta.tempo || opts.baseTempo || 80;
    let scale = 1, curSec = null, vel = 0.9;
    const tempoMap = [{ tick: 0, scale: 1 }];
    const setScale = (t, s) => { if (Math.abs(s - scale) < 1e-9) return; scale = s; const last = tempoMap[tempoMap.length - 1]; if (last.tick === t) last.scale = s; else tempoMap.push({ tick: t, scale: s }); };
    // sections → ranges in played order (for looping)
    const sections = [];
    order.forEach((o, pi) => {
      const m = ms[o.idx];
      // per-section key (melody degrees of an @key section are relative to that key)
      const secKey = m.sec && m.sec.key ? T.transposeKey(m.sec.key, semis) : key;
      if (m.sec !== curSec) { curSec = m.sec; setScale(tick, m.sec && m.sec.tempo ? m.sec.tempo / baseTempo : 1); }
      const pm = { m, idx: o.idx, pass: o.pass, start: tick, ticks: m.ticks, time: m.time, sec: m.sec, si: m.si, notes: [], slots: [], beats: [], chordAt: [], tempoScale: scale };
      // chords active in this measure (with carry-over)
      const chords = m.chords.slice().sort((a, b) => a.tick - b.tick);
      let active = carry;
      const events = [];
      if (!chords.length || chords[0].tick > 0) events.push({ tick: 0, parsed: active, carried: true });
      chords.forEach(c => events.push({ tick: c.tick, parsed: c.parsed, chord: c }));
      pm.chordAt = events;
      if (m.endChords.length) carry = m.endChords[m.endChords.length - 1].parsed; else if (chords.length) carry = chords[chords.length - 1].parsed; else carry = active;
      // directions: tempo changes (<=N>) and dynamics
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
      // melody notes (tie merging)
      m.notes.forEach(n => {
        if (n.kind !== 'note') return;
        while (velAt.length && velAt[0].t <= n.tick) vel = velAt.shift().v;
        const midis = midisOf(n, secKey);
        const midi = midis[0];
        if (n.tiedFrom) { const last = pm.notes[pm.notes.length - 1] || (played.length && played[played.length - 1].notes[played[played.length - 1].notes.length - 1]); if (last && last.midi === midi) { last.dur += n.ticks; last.tieTo = n; return; } }
        const artic = n.artic || [];
        const ev = { tick: tick + n.tick, dur: n.ticks, midi, midis, n, vel: vel * (artic.indexOf('accent') >= 0 ? 1.15 : 1), staccato: artic.indexOf('staccato') >= 0 };
        if (Array.isArray(n.grace) && n.grace.length) ev.graces = n.grace.map(g => midiOf(g, secKey)).filter(x => x != null);
        pm.notes.push(ev);
      });
      // pattern slots: explicit selection, else the file's pattern for this line / section (譜上指定)
      let strum = opts.strum, arp = opts.arp;
      if (!strum && !arp && opts.patternFor) { const fp = opts.patternFor(m); if (fp) { if (fp.kind === 'arp') arp = fp; else strum = fp; } }
      const pat = arp || strum;
      if (arp) {
        // arpeggio: per-chord slices restarting at T — same helper the TAB view draws with
        const pp = PT.parsePattern(arp.s || arp.seq || (arp.tokens || []).join(''), m.time, arp.spb);
        PT.arpBarSteps(pp, chords.map(c => c.tick), m.ticks, m.time).forEach(stp => {
          const ev = events.filter(e => e.tick <= stp.tick + 0.5).pop();
          pm.slots.push({ tick: tick + stp.tick, tok: stp.tok, parsed: ev ? ev.parsed : null, kind: 'pick', accent: stp.tick === 0, seg: stp.seg, segIdx: stp.i });
        });
      } else if (pat) {
        const pp = PT.parsePattern(pat.s || pat.seq || (pat.tokens || []).join(''), m.time, pat.spb);
        const slotTicks = Q / pp.spb * (m.time.den === 8 ? 0.5 : 1);
        for (let i = 0; i * slotTicks < m.ticks - 1; i++) {
          const tok = pp.tokens[i % pp.tokens.length];
          const t = i * slotTicks;
          const ev = events.filter(e => e.tick <= t).pop();
          pm.slots.push({ tick: tick + t, tok, parsed: ev ? ev.parsed : null, kind: 'strum', accent: pat.acc ? pat.acc.includes(i % pp.tokens.length) : i === 0 });
        }
      }
      pm.swing = (m.sec && m.sec.swing != null ? m.sec.swing : null) != null ? m.sec.swing : (song.swing != null ? song.swing : (pat && pat.swing ? 0.67 : null));
      played.push(pm);
      // section bookkeeping: one run per contiguous stretch of the same section
      const last = sections[sections.length - 1];
      if (!last || last.si !== m.si || m.secStart && o.pass === 1 && (o.idx !== last.lastIdx + 1 || m.viaRef)) sections.push({ si: m.si, name: m.sec.name || `段落 ${m.si + 1}`, from: pi, to: pi, startTick: tick, pass: o.pass, lastIdx: o.idx });
      else { last.to = pi; last.lastIdx = o.idx; }
      tick += m.ticks;
    });
    sections.forEach(s => { s.endTick = played[s.to].start + played[s.to].ticks; });
    // tempo warp: "base-tempo ticks" elapsed at tick t (1 / scale per tick)
    const segs = tempoMap.map((p, i) => ({ tick: p.tick, scale: p.scale }));
    let accW = 0;
    segs.forEach((s, i) => { s.w = accW; const next = segs[i + 1]; if (next) accW += (next.tick - s.tick) / s.scale; });
    function warp(t) { let i = segs.length - 1; while (i > 0 && segs[i].tick > t) i--; const s = segs[i]; return s.w + (t - s.tick) / s.scale; }
    function unwarp(w) { let i = segs.length - 1; while (i > 0 && segs[i].w > w) i--; const s = segs[i]; return s.tick + (w - s.w) * s.scale; }
    return { played, sections, total: tick, key, semis, tempoMap: segs, warp, unwarp, baseTempo };
  }

  /* ---------------- player ---------------- */
  const player = { running: false, tl: null, bpm: 80, startTime: 0, startTick: 0, endTick: 0, loop: true, countIn: true, metro: true, chord: true, melody: true, voicings: new Map(), cursorCb: null, timer: null, nextEvIdx: 0, events: [], tone: 'guitar', onStop: null, capo: 0, song: null };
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

  /** swing: an off-beat eighth (half-way through a quarter beat) moves to `swing` of the beat */
  function swingTick(t, pm) {
    if (!pm || pm.swing == null || Math.abs(pm.swing - 0.5) < 0.01 || pm.time.den !== 4) return t;
    const rel = t - pm.start, off = rel % Q;
    if (Math.abs(off - Q / 2) < 0.5) return t - off + Q * pm.swing;
    return t;
  }
  function buildEvents(tl, fromTick, toTick) {
    const ev = [];
    const W = tl.warp || (t => t);
    const push = (e, pm) => { e.ts = swingTick(e.t, pm); ev.push(e); };
    tl.played.forEach(pm => {
      if (pm.start + pm.ticks <= fromTick || pm.start >= toTick) return;
      pm.beats.forEach(b => { if (b.tick >= fromTick && b.tick < toTick) push({ t: b.tick, kind: 'beat', accent: b.accent, pm }, null); });
      pm.slots.forEach(sl => { if (sl.tick >= fromTick && sl.tick < toTick) push({ t: sl.tick, kind: sl.kind, tok: sl.tok, parsed: sl.parsed, accent: sl.accent, pm }, pm); });
      if (!pm.slots.length) pm.chordAt.forEach(c => { const t = pm.start + c.tick; if (t >= fromTick && t < toTick && c.parsed) { const next = pm.chordAt.find(x => x.tick > c.tick); const dur = (next ? next.tick : pm.ticks) - c.tick; push({ t, kind: 'block', parsed: c.parsed, dur, durW: W(t + dur) - W(t), pm }, null); } });
      pm.notes.forEach(n => { if (n.tick >= fromTick && n.tick < toTick && n.midi != null) push({ t: n.tick, kind: 'note', midi: n.midi, midis: n.midis, graces: n.graces, vel: n.vel, staccato: n.staccato, dur: n.dur, durW: W(n.tick + n.dur) - W(n.tick), pm }, pm); });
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
      const now = A.now();
      const countPm = player.countIn ? (tl.played.find(pm => pm.start >= from) || tl.played[0]) : null;
      const countTicks = countPm ? countPm.ticks : 0;
      // count-in runs at the tempo of the first measure (its section @tempo / <=N>): warp its ticks like playback does
      const warpT = tl.warp || (t => t);
      const countW = countPm ? warpT(countPm.start + countTicks) - warpT(countPm.start) : 0;
      const clickW = countPm && countTicks ? countW / countTicks : 1; // warped length of one tick
      player.countTicks = countTicks;
      player.startTime = now + 0.15 + countW * secPerTick();
      player.countStart = now + 0.15;
      // count-in clicks
      if (useAudio && countTicks) { const bt = Q; for (let b = 0; b * bt < countTicks; b++) A.playClick(player.countStart + b * bt * clickW * secPerTick(), b === 0); }
      player.timer = setInterval(tick, 25);
      tick();
      raf();
    };
    if (ctx && ctx.state !== 'running' && ctx.resume) { let done = false; const once = () => { if (!done) { done = true; begin(); } }; ctx.resume().then(once, once); setTimeout(once, 400); }
    else begin();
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
      if (now > endAt + 0.05) {
        if (player.loop) { // restart from the start of the loop range (not from where playback was first started)
          const from = player.loopFrom != null ? player.loopFrom : player.startTick;
          if (from !== player.startTick) { player.startTick = from; player.events = buildEvents(player.tl, from, player.endTick); }
          player.startTime = endAt + 0.02; player.nextEvIdx = 0;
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
    if (player.timer) { clearInterval(player.timer); player.timer = null; }
    if (A.stopAll) A.stopAll(); // also cancels count-in clicks / look-ahead events of a run that is being replaced
    if (player.running) { player.running = false; if (player.onStop) player.onStop(); }
    if (player.rafId) { cancelAnimationFrame(player.rafId); player.rafId = null; }
    if (player.cursorCb) player.cursorCb(null);
  }
  function currentTick() {
    const now = A.now();
    if (now < player.startTime) { const span = player.startTime - player.countStart; if (span <= 0) return { tick: player.startTick }; return { countIn: true, frac: Math.max(0, (now - player.countStart) / span) }; }
    const t = UW(W(player.startTick) + (now - player.startTime) / secPerTick());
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
    if (player.running) { const cur = currentTick(); if (!cur.countIn) { const now = A.now(); player.bpm = b; player.startTime = now - (W(cur.tick) - W(player.startTick)) * secPerTick(); return; } }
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

  global.MstPractice = { buildTimeline, collectMeasures, expandRepeats, swingTick, start, stop, setBpm, player, locate, currentTick, buildEvents, schedule, Q };
})(typeof window !== 'undefined' ? window : globalThis);
