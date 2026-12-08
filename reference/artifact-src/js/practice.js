/* Mustisheet — practice mode: timeline, player (metronome / strum / arpeggio / melody), cursor on the score */
(function (global) {
  'use strict';
  const T = global.MstTheory, A = global.MstAudio, PT = global.MstPatterns, C = global.MstChords, S = global.MstSvg;
  const Q = 48;

  /* ---------------- timeline ---------------- */
  function measureTicks(t) { return t.num * (Q * 4 / t.den); }

  /** Flatten the song into measures in written order. Chord-lyric lines become one measure per chord. */
  function collectMeasures(song, tx, ov) {
    tx = tx || (p => p);
    const ovp = (ref, parsed) => (ov && ov.has(ref) ? ov.get(ref) : parsed);
    const out = [];
    song.sections.forEach((sec, si) => {
      sec.lines.forEach(line => {
        if (line.type === 'melody') {
          line.measures.forEach(m => {
            const tsig = m.time || song.time;
            out.push({ m, line, sec, si, time: tsig, nominal: measureTicks(tsig), ticks: m.ticks || measureTicks(tsig), notes: m.notes, chords: m.chords.filter(c => !c.atEnd).map(c => ({ tick: c.tick, parsed: tx(ovp(c, c.parsed)), src: c })), endChords: m.chords.filter(c => c.atEnd).map(c => ({ tick: c.tick, parsed: tx(ovp(c, c.parsed)), src: c })), barStart: m.barStart, barEnd: m.barEnd, volta: m.volta, directions: m.directions });
          });
        } else if (line.type === 'chordlyric') {
          line.segments.forEach(seg => {
            if (!seg.chord) return;
            const tsig = song.time;
            const parsed = tx(ovp(seg, T.parseChord(seg.chord)));
            out.push({ seg, line, sec, si, time: tsig, nominal: measureTicks(tsig), ticks: measureTicks(tsig), notes: [], chords: [{ tick: 0, parsed, seg }], endChords: [], chordOnly: true });
          });
        }
      });
    });
    return out;
  }

  /** Expand |: :| repeats with 1./2. endings. Returns playback order [{idx, pass}] */
  function expandRepeats(ms, enabled) {
    if (!enabled) return ms.map((_, i) => ({ idx: i, pass: 1 }));
    const order = [];
    let i = 0, repeatStart = 0, repeatEnd = -1, pass = 1, guard = 0, prevVolta = null;
    const voltaHas = (v, p) => { if (!v) return true; return v.split('.').filter(Boolean).map(Number).includes(p); };
    while (i < ms.length && guard++ < 5000) {
      const m = ms[i];
      if (pass === 2 && repeatEnd >= 0 && i > repeatEnd && !m.volta && prevVolta) { pass = 1; }
      if (m.barStart === '|:' && (pass === 1 || i > repeatEnd)) { repeatStart = i; pass = 1; repeatEnd = -1; }
      if (!voltaHas(m.volta, pass)) { prevVolta = m.volta; i++; continue; }
      order.push({ idx: i, pass });
      prevVolta = m.volta;
      if (m.barEnd === ':|' || m.barEnd === ':|:') {
        if (pass === 1) { pass = 2; repeatEnd = i; i = repeatStart; continue; }
        pass = 1;
        if (m.barEnd === ':|:') { repeatStart = i + 1; }
      }
      i++;
    }
    return order;
  }

  function midiOf(n, key) {
    if (n.kind !== 'note') return null;
    return T.degreeToPitch(key, n.degree, n.acc, n.oct).midi;
  }

  /** Build the timeline for playback. opts: {key (display), repeats, strum, arp, capo} */
  function buildTimeline(song, opts) {
    const key = opts.key ? T.parseKey(opts.key) : song.key;
    const semis = T.keyDistance(song.key, key);
    const tx = semis ? (p => (p && !p.nc && !p.unparsed ? T.transposeChord(p, semis, key, song.key) : p)) : (p => p);
    const ms = collectMeasures(song, tx, opts.override || null);
    const order = expandRepeats(ms, opts.repeats !== false);
    const played = [];
    let tick = 0, carry = null;
    // sections → ranges in played order (for looping)
    const sections = [];
    order.forEach((o, pi) => {
      const m = ms[o.idx];
      const pm = { m, idx: o.idx, pass: o.pass, start: tick, ticks: m.ticks, time: m.time, sec: m.sec, si: m.si, notes: [], slots: [], beats: [], chordAt: [] };
      // chords active in this measure (with carry-over)
      const chords = m.chords.slice().sort((a, b) => a.tick - b.tick);
      let active = carry;
      const events = [];
      if (!chords.length || chords[0].tick > 0) events.push({ tick: 0, parsed: active, carried: true });
      chords.forEach(c => events.push({ tick: c.tick, parsed: c.parsed, chord: c }));
      pm.chordAt = events;
      if (m.endChords.length) carry = m.endChords[m.endChords.length - 1].parsed; else if (chords.length) carry = chords[chords.length - 1].parsed; else carry = active;
      // beats
      const beatTicks = m.time.den === 8 ? Q / 2 * 3 : Q; // 6/8: dotted-quarter pulse
      for (let b = 0; b * beatTicks < m.ticks - 1; b++) pm.beats.push({ tick: tick + b * beatTicks, accent: b === 0 });
      // melody notes (tie merging)
      m.notes.forEach(n => {
        if (n.kind !== 'note') return;
        if (n.tiedFrom) { const last = pm.notes[pm.notes.length - 1] || (played.length && played[played.length - 1].notes[played[played.length - 1].notes.length - 1]); if (last && last.midi === midiOf(n, key)) { last.dur += n.ticks; last.tieTo = n; return; } }
        pm.notes.push({ tick: tick + n.tick, dur: n.ticks, midi: midiOf(n, key), n });
      });
      // pattern slots
      const pat = opts.arp || opts.strum;
      if (opts.arp) {
        // arpeggio: per-chord slices restarting at T — same helper the TAB view draws with
        const pp = PT.parsePattern(opts.arp.s || opts.arp.seq || (opts.arp.tokens || []).join(''), m.time, opts.arp.spb);
        PT.arpBarSteps(pp, chords.map(c => c.tick), m.ticks, m.time).forEach(stp => {
          const ev = events.filter(e => e.tick <= stp.tick + 0.5).pop();
          pm.slots.push({ tick: tick + stp.tick, tok: stp.tok, parsed: ev ? ev.parsed : null, kind: 'pick', accent: stp.tick === 0, seg: stp.seg, segIdx: stp.i });
        });
      } else if (pat) {
        const pp = PT.parsePattern(pat.s || pat.seq, m.time, pat.spb);
        const slotTicks = Q / pp.spb * (m.time.den === 8 ? 0.5 : 1);
        for (let i = 0; i * slotTicks < m.ticks - 1; i++) {
          const tok = pp.tokens[i % pp.tokens.length];
          const t = i * slotTicks;
          const ev = events.filter(e => e.tick <= t).pop();
          pm.slots.push({ tick: tick + t, tok, parsed: ev ? ev.parsed : null, kind: opts.arp ? 'pick' : 'strum', accent: pat.acc ? pat.acc.includes(i % pp.tokens.length) : i === 0 });
        }
      }
      played.push(pm);
      // section bookkeeping
      const last = sections[sections.length - 1];
      if (!last || last.si !== m.si || (o.pass === 1 && last.pass === 2 && last.si === m.si && false)) sections.push({ si: m.si, name: m.sec.name || `段落 ${m.si + 1}`, from: pi, to: pi, startTick: tick, pass: o.pass });
      else last.to = pi;
      tick += m.ticks;
    });
    sections.forEach(s => { s.endTick = played[s.to].start + played[s.to].ticks; });
    return { played, sections, total: tick, key, semis };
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

  function buildEvents(tl, fromTick, toTick) {
    const ev = [];
    tl.played.forEach(pm => {
      if (pm.start + pm.ticks <= fromTick || pm.start >= toTick) return;
      pm.beats.forEach(b => { if (b.tick >= fromTick && b.tick < toTick) ev.push({ t: b.tick, kind: 'beat', accent: b.accent, pm }); });
      pm.slots.forEach(sl => { if (sl.tick >= fromTick && sl.tick < toTick) ev.push({ t: sl.tick, kind: sl.kind, tok: sl.tok, parsed: sl.parsed, accent: sl.accent, pm }); });
      if (!pm.slots.length) pm.chordAt.forEach(c => { const t = pm.start + c.tick; if (t >= fromTick && t < toTick && c.parsed) { const next = pm.chordAt.find(x => x.tick > c.tick); const dur = (next ? next.tick : pm.ticks) - c.tick; ev.push({ t, kind: 'block', parsed: c.parsed, dur, pm }); } });
      pm.notes.forEach(n => { if (n.tick >= fromTick && n.tick < toTick && n.midi != null) ev.push({ t: n.tick, kind: 'note', midi: n.midi, dur: n.dur, pm }); });
    });
    ev.sort((a, b) => a.t - b.t);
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
      const countTicks = player.countIn ? (tl.played.find(pm => pm.start >= from) || tl.played[0]).ticks : 0;
      player.countTicks = countTicks;
      player.startTime = now + 0.15 + countTicks * secPerTick();
      player.countStart = now + 0.15;
      // count-in clicks
      if (useAudio && countTicks) { const bt = Q; for (let b = 0; b * bt < countTicks; b++) A.playClick(player.countStart + b * bt * secPerTick(), b === 0); }
      player.timer = setInterval(tick, 25);
      tick();
      raf();
    };
    if (ctx && ctx.state !== 'running' && ctx.resume) { let done = false; const once = () => { if (!done) { done = true; begin(); } }; ctx.resume().then(once, once); setTimeout(once, 400); }
    else begin();
  }
  function tickToTime(t) { return player.startTime + (t - player.startTick) * secPerTick(); }
  function tick() {
    if (!player.running) return;
    const now = A.now();
    const horizon = now + 0.15;
    while (player.nextEvIdx < player.events.length) {
      const e = player.events[player.nextEvIdx];
      const at = tickToTime(e.t);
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
      if (player.tone === 'piano') { const m = blockMidis(e.parsed); if (m) A.playBlock(m, at, Math.max(0.3, e.dur * spt), 0.6); }
      else { const v = voicingFor(e.parsed); if (v) A.playStrum('D', v, at, true); }
      return;
    }
    if (e.kind === 'note') { if (player.melody) A.playTone(e.midi, at, Math.max(0.12, e.dur * spt * 0.95), 0.9); return; }
  }
  function stop() {
    if (player.timer) { clearInterval(player.timer); player.timer = null; }
    if (player.running) { player.running = false; A.stopAll(); if (player.onStop) player.onStop(); }
    if (player.rafId) { cancelAnimationFrame(player.rafId); player.rafId = null; }
    if (player.cursorCb) player.cursorCb(null);
  }
  function currentTick() {
    const now = A.now();
    if (now < player.startTime) { const span = player.startTime - player.countStart; if (span <= 0) return { tick: player.startTick }; return { countIn: true, frac: Math.max(0, (now - player.countStart) / span) }; }
    let t = player.startTick + (now - player.startTime) / secPerTick();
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
    if (player.running) { const cur = currentTick(); if (!cur.countIn) { const now = A.now(); player.bpm = b; player.startTime = now - (cur.tick - player.startTick) * secPerTick(); return; } }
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

  global.MstPractice = { buildTimeline, collectMeasures, start, stop, setBpm, player, locate, currentTick, buildEvents, schedule, Q };
})(typeof window !== 'undefined' ? window : globalThis);
