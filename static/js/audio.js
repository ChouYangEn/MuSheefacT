/* MuSheetfacT — Web Audio engine: Karplus-Strong guitar (from the user's 吉他和弦全書), soft piano/melody tone, metronome */
(function (global) {
  'use strict';
  const midiFreq = m => 440 * Math.pow(2, (m - 69) / 12);
  // open strings (low → high) from data/chords.json string_midi; the fallback is only used before MstChords.load()
  const STRING_MIDI_FALLBACK = [40, 45, 50, 55, 59, 64];
  const stringMidi = () => (global.MstChords && global.MstChords.STRING_MIDI && global.MstChords.STRING_MIDI.length ? global.MstChords.STRING_MIDI : STRING_MIDI_FALLBACK);
  let ctx = null, master = null, metroGain = null, chordGain = null, melodyGain = null;
  let BUF = {};
  const state = { vol: 0.8, metVol: 0.6, chordVol: 0.8, melodyVol: 0.7 };

  function makeReverbIR(c) {
    const sr = c.sampleRate, len = Math.floor(sr * 1.2), ir = c.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let lp = 0; for (let i = 0; i < len; i++) { const t = i / sr; lp += 0.35 * ((Math.random() * 2 - 1) - lp); d[i] = lp * Math.exp(-t / 0.3) * (t < 0.008 ? t / 0.008 : 1); } }
    return ir;
  }
  function build(c) {
    master = c.createGain(); master.gain.value = state.vol;
    const body = c.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 180; body.Q.value = 0.8; body.gain.value = 3;
    const harsh = c.createBiquadFilter(); harsh.type = 'peaking'; harsh.frequency.value = 3200; harsh.Q.value = 1; harsh.gain.value = -4;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000; lp.Q.value = 0.5;
    const comp = c.createDynamicsCompressor();
    try { comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.004; comp.release.value = 0.2; } catch (e) { }
    master.connect(body); body.connect(harsh); harsh.connect(lp);
    const dry = c.createGain(); dry.gain.value = 0.9; lp.connect(dry); dry.connect(comp);
    try { const rev = c.createConvolver(); rev.buffer = makeReverbIR(c); const wet = c.createGain(); wet.gain.value = 0.2; lp.connect(rev); rev.connect(wet); wet.connect(comp); } catch (e) { }
    comp.connect(c.destination);
    chordGain = c.createGain(); chordGain.gain.value = state.chordVol; chordGain.connect(master);
    melodyGain = c.createGain(); melodyGain.gain.value = state.melodyVol; melodyGain.connect(master);
    metroGain = c.createGain(); metroGain.gain.value = state.metVol; metroGain.connect(c.destination);
  }
  function unlock() {
    try {
      if (!ctx) { const AC = global.AudioContext || global.webkitAudioContext; if (!AC) return null; ctx = new AC(); build(ctx); }
      if (ctx.state !== 'running' && ctx.resume) ctx.resume();
      const b = ctx.createBuffer(1, 1, ctx.sampleRate), s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0);
    } catch (e) { return null; }
    return ctx;
  }
  function setVolumes(v) {
    Object.assign(state, v);
    if (master) master.gain.value = state.vol;
    if (metroGain) metroGain.gain.value = state.metVol;
    if (chordGain) chordGain.gain.value = state.chordVol;
    if (melodyGain) melodyGain.gain.value = state.melodyVol;
  }

  function pluck(freq, len, sr, t60, bright, pos) {
    const N = sr / freq, S = 0.5 - 0.06 * bright;
    let Ni = Math.floor(N - S), d = N - S - Ni;
    if (d < 0.15) { Ni -= 1; d += 1; }
    const C = (1 - d) / (1 + d);
    const ring = new Float32Array(Ni), exc = new Float32Array(Ni);
    const a = 0.1 + 0.45 * bright; let lpv = 0;
    for (let i = 0; i < Ni; i++) { lpv += a * ((Math.random() * 2 - 1) - lpv); exc[i] = lpv; }
    const P = Math.max(1, Math.round(pos * Ni));
    let mean = 0;
    for (let i = 0; i < Ni; i++) { ring[i] = exc[i] - (i >= P ? exc[i - P] : 0); mean += ring[i]; }
    mean /= Ni; for (let i = 0; i < Ni; i++) ring[i] -= mean;
    const g = Math.pow(10, -3 / (t60 * freq));
    const out = new Float32Array(len);
    let p = 0, prev = ring[Ni - 1], apX = 0, apY = 0, smooth = 0;
    const sm = 0.3 + 0.35 * bright, atk = Math.floor(sr * 0.0015);
    for (let i = 0; i < len; i++) {
      const cur = ring[p]; const filt = g * ((1 - S) * cur + S * prev); prev = cur;
      const y = C * filt + apX - C * apY; apX = filt; apY = y;
      ring[p] = y; p = (p + 1) % Ni;
      smooth += sm * (cur - smooth);
      out[i] = smooth * (i < atk ? i / atk : 1);
    }
    return out;
  }
  function toBuffer(data) { const b = ctx.createBuffer(1, data.length, ctx.sampleRate); b.getChannelData(0).set(data); return b; }
  function normalize(data, target) { let pk = 0; for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i]); if (v > pk) pk = v; } if (pk > 0) { const k = target / pk; for (let i = 0; i < data.length; i++) data[i] *= k; } return data; }
  const rnd = (a, b) => a + Math.random() * (b - a);

  /** frets: 6 entries (null = mute). kind: down up bass bass2 cut mute thump pluck(onlyString) */
  function strumBuffer(frets, kind, onlyString) {
    const key = frets.map(f => f === null ? 'x' : f).join(',') + '|' + kind + '|' + (onlyString === undefined ? '' : onlyString);
    if (BUF[key]) return BUF[key];
    const sr = ctx.sampleRate;
    const short = (kind === 'mute' || kind === 'thump' || kind === 'cut');
    const len = Math.floor(sr * (short ? 0.25 : 2.2)), data = new Float32Array(len);
    const sounding = []; frets.forEach((f, i) => { if (f !== null) sounding.push(i); });
    let strings;
    if (kind === 'pluck') strings = [onlyString];
    else if (kind === 'down' || kind === 'mute' || kind === 'cut') strings = sounding;
    else if (kind === 'up') strings = sounding.filter(i => i >= 2).slice(-4).reverse();
    else if (kind === 'bass' || kind === 'thump') strings = [sounding[0]];
    else strings = [sounding.length > 1 ? sounding[1] : sounding[0]];
    const gap = kind === 'up' ? 0.011 : kind === 'cut' ? 0.004 : 0.016;
    let off = 0;
    strings.forEach((s, j) => {
      if (s === undefined || s < 0 || frets[s] === null) return;
      const midi = stringMidi()[s] + frets[s], freq = midiFreq(midi);
      const t60 = short ? (kind === 'thump' ? 0.14 : 0.07) : Math.max(1.2, 3.4 - (midi - 40) * 0.07);
      const bright = kind === 'up' ? 0.62 : kind === 'cut' ? 0.5 : (kind === 'bass' || kind === 'bass2' || kind === 'thump') ? 0.35 : kind === 'pluck' ? 0.42 : 0.48;
      const pos = kind === 'up' ? 0.11 : 0.17;
      const vel = (kind === 'up' ? 0.75 - j * 0.08 : kind === 'down' ? 1 - j * 0.05 : 1) * rnd(0.85, 1);
      const tone = pluck(freq, len - off, sr, t60, bright, pos * rnd(0.9, 1.1));
      for (let i = 0; i < tone.length; i++) data[off + i] += tone[i] * vel;
      off += Math.floor(gap * rnd(0.75, 1.25) * sr);
    });
    if (kind === 'mute' || kind === 'cut') { let lpv = 0; const nl = Math.floor(sr * 0.03); for (let i = 0; i < nl; i++) { lpv += 0.25 * ((Math.random() * 2 - 1) - lpv); data[i] += lpv * 0.5 * Math.exp(-i / (sr * 0.008)); } }
    normalize(data, kind === 'up' ? 0.42 : kind === 'down' ? 0.6 : short ? 0.5 : kind === 'pluck' ? 0.55 : 0.6);
    return (BUF[key] = toBuffer(data));
  }
  function clickBuffer(accent) {
    const k = 'click|' + (accent ? 1 : 0);
    if (BUF[k]) return BUF[k];
    const sr = ctx.sampleRate, len = Math.floor(sr * 0.06), data = new Float32Array(len), f0 = accent ? 1250 : 950;
    let ph = 0;
    for (let i = 0; i < len; i++) { const t = i / sr, f = f0 * (1 + 0.25 * Math.exp(-t / 0.004)); ph += 2 * Math.PI * f / sr; data[i] = (Math.sin(ph) + 0.35 * Math.sin(2.7 * ph)) * Math.exp(-t / 0.012) * (i < 24 ? i / 24 : 1); }
    normalize(data, accent ? 0.8 : 0.55);
    return (BUF[k] = toBuffer(data));
  }
  /** soft piano-like tone (additive + decay) */
  function toneBuffer(midi, seconds) {
    const k = 'tone|' + midi + '|' + Math.round(seconds * 10);
    if (BUF[k]) return BUF[k];
    const sr = ctx.sampleRate, len = Math.floor(sr * Math.min(3, seconds + 0.4)), data = new Float32Array(len), f = midiFreq(midi);
    const dec = 0.9 + Math.max(0, 72 - midi) * 0.02;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t / dec) * (t < 0.004 ? t / 0.004 : 1) * (t > seconds ? Math.exp(-(t - seconds) / 0.08) : 1);
      data[i] = env * (Math.sin(2 * Math.PI * f * t) + 0.45 * Math.sin(2 * Math.PI * 2 * f * t) * Math.exp(-t * 3) + 0.18 * Math.sin(2 * Math.PI * 3 * f * t) * Math.exp(-t * 5) + 0.08 * Math.sin(2 * Math.PI * 4.01 * f * t) * Math.exp(-t * 7));
    }
    normalize(data, 0.5);
    return (BUF[k] = toBuffer(data));
  }

  // live.srcs: every source started (or scheduled ahead) and not yet ended — stopAll silences all of them
  let live = { strum: null, bass: null, srcs: new Set() };
  function play(buf, t, gain, dest) {
    const src = ctx.createBufferSource(); src.buffer = buf;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(g); g.connect(dest || master); src.start(t);
    const v = { src, g }, srcs = live.srcs; srcs.add(v);
    src.onended = () => { srcs.delete(v); try { src.disconnect(); g.disconnect(); } catch (e) { } };
    return g;
  }
  function damp(v, t, tc) { if (v) { try { v.gain.setTargetAtTime(0, t, tc); } catch (e) { } } }
  function playClick(t, accent) { play(clickBuffer(accent), t, 1, metroGain); }
  /** strum token on a guitar voicing (frets array) */
  function playStrum(tok, frets, t, accent) {
    if (tok === '-' || !frets) return;
    const gAcc = accent ? 1 : 0.7;
    if (tok === 'X') { damp(live.strum, t, 0.008); damp(live.bass, t, 0.008); play(strumBuffer(frets, 'cut'), t, 0.8, chordGain); return; }
    if (tok === 'B' || tok === 'b') { damp(live.bass, t, 0.05); live.bass = play(strumBuffer(frets, tok === 'B' ? 'bass' : 'bass2'), t, 0.9, chordGain); return; }
    damp(live.strum, t, 0.045);
    if (tok === 'D') damp(live.bass, t, 0.06);
    live.strum = play(strumBuffer(frets, tok === 'U' ? 'up' : 'down'), t, gAcc, chordGain);
  }
  /** T=lowest sounding string, t=next bass string (6th-string roots → 4th string), 1 2 3 = strings 3 2 1 */
  function pluckMap(frets) {
    const T = frets.findIndex(f => f !== null);
    let t = -1; for (let i = T + 1; i < 6; i++) { if (frets[i] !== null) { t = i; break; } }
    if (T === 0 && frets[2] !== null) t = 2;
    return { T, t, '1': 3, '2': 4, '3': 5 };
  }
  function playPick(tok, frets, t) {
    if (tok === '-' || !frets) return;
    if (tok === 'P') { playPick('T', frets, t); playPick('3', frets, t); return; }
    const m = pluckMap(frets); const s = m[tok];
    if (s === undefined || s < 0 || frets[s] === null) return;
    play(strumBuffer(frets, 'pluck', s), t, (tok === 'T' || tok === 't') ? 0.95 : 0.75, chordGain);
  }
  function playTone(midi, t, seconds, gain, dest) { play(toneBuffer(midi, seconds), t, gain || 0.8, dest || melodyGain); }
  function playBlock(midis, t, seconds, gain) { midis.forEach((m, i) => play(toneBuffer(m, seconds), t + i * 0.012, (gain || 0.6) / Math.sqrt(midis.length), chordGain)); }
  /** silence everything: sounding notes fade out in ~30 ms, events already scheduled ahead (look-ahead) never start */
  function stopAll() {
    if (!ctx) return;
    const t = ctx.currentTime;
    live.srcs.forEach(v => {
      try { v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0, t, 0.01); } catch (e) { }
      try { v.src.stop(t + 0.05); } catch (e) { try { v.src.disconnect(); v.g.disconnect(); } catch (e2) { } }
    });
    live.srcs.clear();
    live.strum = null; live.bass = null;
  }
  function now() { return ctx ? ctx.currentTime : performance.now() / 1000; }
  function warm(frets, mode) {
    if (!ctx || !frets) return;
    if (mode === 'pick') frets.forEach((f, s) => { if (f !== null) strumBuffer(frets, 'pluck', s); });
    else ['down', 'up', 'bass', 'bass2', 'cut'].forEach(k => strumBuffer(frets, k));
  }

  /** Run fn() with the synth bound to another context (e.g. an OfflineAudioContext for audio export): builds a fresh
   *  voice chain + buffer cache on `c`, then restores the live context untouched. fn must schedule synchronously. */
  function withContext(c, fn) {
    const saved = { ctx, master, metroGain, chordGain, melodyGain, BUF, live };
    ctx = c; BUF = {}; live = { strum: null, bass: null, srcs: new Set() }; build(c);
    try { return fn(); } finally { ({ ctx, master, metroGain, chordGain, melodyGain, BUF, live } = saved); }
  }

  global.MstAudio = { unlock, now, setVolumes, withContext, playClick, playStrum, playPick, playTone, playBlock, stopAll, warm, pluckMap, get ctx() { return ctx; }, state, get STRING_MIDI() { return stringMidi(); } };
})(typeof window !== 'undefined' ? window : globalThis);
