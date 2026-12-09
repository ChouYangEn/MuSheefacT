/* MuSheetfacT — render the practice playback offline (OfflineAudioContext) and encode it as an audio file (WAV for now) */
(function (global) {
  'use strict';
  const A = global.MstAudio, PR = global.MstPractice;
  const SR = 44100, TAIL = 1.0;

  /** 16-bit PCM WAV from an AudioBuffer (interleaved, clamped) */
  function encodeWav(buf) {
    const nch = buf.numberOfChannels, len = buf.length, bytes = len * nch * 2;
    const ab = new ArrayBuffer(44 + bytes), v = new DataView(ab);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nch, true);
    v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * nch * 2, true); v.setUint16(32, nch * 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, bytes, true);
    const chs = []; for (let c = 0; c < nch; c++) chs.push(buf.getChannelData(c));
    let o = 44;
    for (let i = 0; i < len; i++) for (let c = 0; c < nch; c++) { const s = Math.max(-1, Math.min(1, chs[c][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
    return ab;
  }

  /**
   * Render a timeline exactly as the live player would schedule it from the start (no count-in, no loop).
   * o: { tl, song, bpm, tone, metro, chord, melody, capo, customChords, from?, to? }
   * Resolves { audioBuffer, seconds }.
   */
  async function render(o) {
    const OAC = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (!OAC) throw new Error('這個瀏覽器不支援離線音訊輸出');
    const tl = o.tl, from = o.from || 0, to = o.to != null ? o.to : tl.total;
    const spt = 60 / o.bpm / PR.Q;
    const W = tl.warp || (t => t);
    const seconds = (W(to) - W(from)) * spt + TAIL;
    const oc = new OAC(2, Math.ceil(seconds * SR), SR);
    const P = PR.player;
    if (P.running) PR.stop();
    const keys = ['tl', 'song', 'bpm', 'tone', 'metro', 'chord', 'melody', 'capo', 'customChords', 'voicings', 'useAudio'];
    const saved = {}; keys.forEach(k => { saved[k] = P[k]; });
    try {
      Object.assign(P, { tl, song: o.song, bpm: o.bpm, tone: o.tone || 'guitar', metro: o.metro !== false, chord: o.chord !== false, melody: o.melody !== false, capo: o.capo || 0, customChords: o.customChords, voicings: new Map(), useAudio: true });
      const events = PR.buildEvents(tl, from, to);
      A.withContext(oc, () => events.forEach(e => PR.schedule(e, Math.max(0, (W(e.ts != null ? e.ts : e.t) - W(from)) * spt))));
    } finally { keys.forEach(k => { P[k] = saved[k]; }); }
    const audioBuffer = await oc.startRendering();
    return { audioBuffer, seconds };
  }

  async function renderWav(o) {
    const r = await render(o);
    const wav = encodeWav(r.audioBuffer);
    return { blob: new Blob([wav], { type: 'audio/wav' }), arrayBuffer: wav, seconds: r.seconds, ext: 'wav' };
  }

  global.MstAudioExport = { render, renderWav, encodeWav, SR, TAIL, formats: ['wav'] };
})(typeof window !== 'undefined' ? window : globalThis);
