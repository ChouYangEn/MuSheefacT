/* MuSheefacT — frontend (UI-layer) regression tests: edit.js / practice.js / api.js / audio.js helpers.
   Run standalone (`node tests/js/frontend.js`) or from run.js, which passes its harness in. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');
const DATA = path.join(ROOT, 'data');
const readJson = n => JSON.parse(fs.readFileSync(path.join(DATA, n + '.json'), 'utf8'));

module.exports = async function frontendTests(h) {
  const { ok, eq, section } = h;
  /* one vm context per suite; window === the context (edit.js touches window at load) */
  function load(files, extra) {
    const ctx = Object.assign({ console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN, Promise, setTimeout, clearTimeout }, extra || {});
    ctx.globalThis = ctx; ctx.window = ctx; ctx.addEventListener = () => { }; ctx.innerWidth = 1200; ctx.innerHeight = 800;
    vm.createContext(ctx);
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), ctx, { filename: f });
    if (ctx.MstTheory) ctx.MstTheory.load(readJson('theory'));
    if (ctx.MstPatterns) ctx.MstPatterns.load(readJson('patterns'));
    if (ctx.MstChords) ctx.MstChords.load(readJson('chords'));
    return ctx;
  }
  const notesOf = song => { const out = []; song.sections.forEach(s => s.lines.forEach(l => { if (l.type === 'melody') l.measures.forEach(m => m.notes.forEach(n => out.push(n))); })); return out; };

  /* ---------------- edit.js ---------------- */
  section('frontend: edit.js note tokens / lock comments');
  {
    const G = load(['theory.js', 'parser.js', 'edit.js']);
    const E = G.MstEdit._pure, P = G.MstParser;
    const song = P.parse('key: C\n| 1+3+5_ 2! 3*~ 3 4^ / x_ 0^ |\n');
    const ns = notesOf(song);
    eq(E.noteToken(ns[0], {}), '1+3+5_', 'edit: stacked note keeps +3+5');
    eq(E.noteToken(ns[0], { underscores: 0 }), '1+3+5', 'edit: stacked note duration change keeps the stack');
    eq(E.noteToken(ns[0], { oct: 1 }), "1'+3'+5'_", 'edit: 8va moves the whole stack');
    eq(E.noteToken(ns[1], {}), '2!', 'edit: staccato kept');
    eq(E.noteToken(ns[2], { degree: 4 }), '4*', 'edit: accent kept on pitch change (tie added by caller)');
    eq(E.noteToken(ns[4], { underscores: 1 }), '4_^', 'edit: fermata kept');
    const slash = ns.find(n => n.kind === 'slash'), x = ns.find(n => n.kind === 'x');
    eq(E.noteToken(slash, {}), '/', 'edit: slash note written as /');
    eq(E.noteToken(slash, { underscores: 1 }), '/_', 'edit: slash note duration');
    eq(E.noteToken(x, {}), 'x_', 'edit: x note written as x');
    eq(E.noteToken(slash, { kind: 'note', degree: 3, acc: '' }), '3', 'edit: slash → pitched note');
    ok(!/undefined|NaN/.test(ns.map(n => E.noteToken(n, {})).join(' ')), 'edit: no undefined/NaN in rewritten tokens');
    eq(E.noteToken(ns[ns.length - 1], {}), '0^', 'edit: rest keeps fermata');
    // every rewritten token still parses to the same thing
    const re = P.parse('key: C\n| ' + ns.map(n => E.noteToken(n, {}) + (n.tie ? '~' : '')).join(' ') + ' |\n');
    eq(notesOf(re).map(n => n.kind + ':' + n.ticks + ':' + (n.stacked || []).length + ':' + (n.artic || []).join(',')), ns.map(n => n.kind + ':' + n.ticks + ':' + (n.stacked || []).length + ':' + (n.artic || []).join(',')), 'edit: rewritten tokens re-parse identically');

    const sc = t => P.splitComment(t).comment;
    eq(E.mergeLockComment(sc('| 1 | 2 |   # @src image=1 line=2'), '✓ 1'), '# ✓ 1  @src image=1 line=2', 'edit: lock marker merged into @src comment');
    eq(E.mergeLockComment(sc('| 1 | 2 |   # ✓ 1  @src image=1 line=2'), '✓ 1 2'), '# ✓ 1 2  @src image=1 line=2', 'edit: lock marker updated, tags kept');
    eq(E.mergeLockComment(sc('| 1 | 2 |   # ✓ 1  @src image=1 line=2'), ''), '# @src image=1 line=2', 'edit: unlock keeps tags');
    eq(E.mergeLockComment(sc('| 1 | 2 |   # ✓ 2'), ''), '', 'edit: unlock of a bare lock removes the comment');
    eq(E.mergeLockComment(sc('| 1 | 2 |   # ? 拍數 @src image=1 line=3'), '✓'), '# ✓  @src image=1 line=3', 'edit: locking resolves # ? but keeps its @src');
    eq(E.mergeLockComment(null, '✓ 2'), '# ✓ 2', 'edit: lock on a line without comment');
    eq(JSON.parse(JSON.stringify(E.parseLockComment('✓ 1 3 @src image=1'))), { all: false, measures: [1, 3], rest: '@src image=1' }, 'edit: parseLockComment');
    // optional chord source text includes the brackets/parens (moveChord copies it verbatim)
    const s2 = P.parse('key: C\n| [(G)] 1 2 [C] 3 4 |\n'); const row = '| [(G)] 1 2 [C] 3 4 |';
    const ch = s2.sections[0].lines.find(l => l.type === 'melody').measures[0].chords[0];
    eq(row.slice(ch.src.a, ch.src.b), '[(G)]', 'edit: optional chord src covers [(G)] (moveChord keeps it)');
  }

  /* ---------------- practice.js ---------------- */
  section('frontend: practice timeline');
  {
    const G = load(['theory.js', 'parser.js', 'patterns.js', 'chords.js'], { MstAudio: {}, MstSvg: {} });
    vm.runInContext(fs.readFileSync(path.join(JS, 'practice.js'), 'utf8'), G, { filename: 'practice.js' });
    const P = G.MstParser, PR = G.MstPractice;
    const tl = PR.buildTimeline(P.parse('key: C\ntempo: 100\n| 1+3 1+3+5 {g 2} 1 <pp> 5 <ff> 5 |\n'), {});
    const nn = tl.played[0].notes;
    eq(nn[0].midis, [60, 64], 'practice: 2-note stack plays both notes');
    eq(nn[1].midis, [60, 64, 67], 'practice: 3-note stack plays main + stacked');
    eq(nn[2].graces, [62], 'practice: grace notes (n.grace) are played');
    ok(nn[3].vel < nn[4].vel && Math.abs(nn[3].vel - 0.4) < 1e-9, 'practice: dynamics set velocity (pp < ff)', `pp ${nn[3].vel}, ff ${nn[4].vel}`);
    // override keyed by source position survives a re-parse
    const text = 'key: C\n| [C] 1 2 3 4 | [G] 5 - - - |\n';
    const s1 = P.parse(text), c1 = s1.sections[0].lines[0].measures[1].chords[0];
    const ov = new Map([[c1.src.ln + ':' + c1.src.a, G.MstTheory.parseChord('Em')]]);
    const tl2 = PR.buildTimeline(P.parse(text), { override: ov });
    eq(G.MstTheory.chordToString(tl2.played[1].chordAt.find(c => c.chord).parsed), 'Em', 'practice: chord override by "ln:a" applies to a fresh parse');
    // count-in uses the first section's tempo
    const sTempo = P.parse('key: C\ntempo: 100\n[A @tempo=50]\n| 1 2 3 4 |\n');
    const tl3 = PR.buildTimeline(sTempo, {});
    const pm = tl3.played[0];
    eq(tl3.warp(pm.start + pm.ticks) - tl3.warp(pm.start), pm.ticks * 2, 'practice: section @tempo=50 at base 100 warps ticks ×2 (count-in uses this)');
  }

  /* ---------------- audio.js stopAll ---------------- */
  section('frontend: audio stopAll');
  {
    const stopped = [], disconnected = [];
    let id = 0;
    const param = () => ({ value: 0, setValueAtTime() { }, linearRampToValueAtTime() { }, exponentialRampToValueAtTime() { }, setTargetAtTime() { }, cancelScheduledValues() { } });
    const node = kind => { const n = { kind, id: ++id, gain: param(), frequency: param(), Q: param(), detune: param(), connect() { return this; }, disconnect() { disconnected.push(this.id); }, start() { }, stop() { stopped.push(this.id); }, onended: null, buffer: null }; return n; };
    class FakeCtx {
      constructor() { this.currentTime = 1; this.sampleRate = 8000; this.state = 'running'; this.destination = node('dest'); }
      createGain() { return node('gain'); } createBufferSource() { return node('src'); } createOscillator() { return node('osc'); }
      createBiquadFilter() { return node('filter'); } createDynamicsCompressor() { const n = node('comp'); n.threshold = param(); n.ratio = param(); n.knee = param(); n.attack = param(); n.release = param(); return n; }
      createConvolver() { return node('conv'); } createStereoPanner() { const n = node('pan'); n.pan = param(); return n; }
      createBuffer(ch, len) { const d = new Float32Array(Math.max(1, len)); return { length: len, duration: len / this.sampleRate, numberOfChannels: ch, getChannelData: () => d }; }
      resume() { return Promise.resolve(); }
    }
    const G = load(['theory.js', 'chords.js', 'audio.js'], { AudioContext: FakeCtx, Float32Array });
    const A = G.MstAudio;
    A.unlock();
    A.playClick(1.05, true); A.playTone(64, 1.05, 0.5, 0.5); A.playBlock([60, 64, 67], 1.05, 0.5, 0.5); A.playPick('1', [null, 3, 2, 0, 1, 0], 1.05);
    const before = stopped.length;
    A.stopAll();
    ok(stopped.length - before >= 4, 'audio: stopAll stops clicks, melody, piano and picks', `stopped ${stopped.length - before} sources`);
    const after = stopped.length; A.stopAll();
    eq(stopped.length, after, 'audio: stopAll forgets stopped sources');
  }

  /* ---------------- api.js library save ---------------- */
  section('frontend: api library save');
  {
    const calls = [];
    let postRoute = true;
    const lib = { 'my-song': { id: 'my-song', title: 'My Song' } };
    const fetch = async (url, opt) => {
      opt = opt || {}; const method = opt.method || 'GET'; calls.push(method + ' ' + url);
      const res = (status, body) => ({ ok: status < 400, status, json: async () => body, headers: { get: () => 'application/json' } });
      if (method === 'POST' && url === '/api/library') return postRoute ? res(200, { id: 'my-song-2', title: 'My Song' }) : res(405, { error: 'method not allowed' });
      if (method === 'GET' && url === '/api/library') return res(200, { items: Object.values(lib) });
      if (method === 'PUT') { const id = decodeURIComponent(url.split('/').pop()); return res(200, { id, title: 'x' }); }
      return res(404, {});
    };
    const G = load(['api.js'], { fetch });
    const API = G.MstApi; API.state.backend = true;
    let r = await API.library.save(null, { title: 'My Song', mst: 'title: My Song\n' });
    eq(calls.slice(-1)[0], 'POST /api/library', 'api: new song is POSTed (server picks the id)');
    eq(r.id, 'my-song-2', 'api: new id comes from the server');
    postRoute = false;
    r = await API.library.save(null, { title: 'My Song', mst: 'title: My Song\n' });
    eq(calls.slice(-1)[0], 'PUT /api/library/my-song-2', 'api: without a create route a free slug is used (no overwrite)');
    r = await API.library.save('abc', { title: 'My Song', mst: 'x' });
    eq(calls.slice(-1)[0], 'PUT /api/library/abc', 'api: existing song is PUT to its id');
    eq(API.library.imageUrls({ id: 'a b', source_images: ['01-p.png', 'data:image/png;base64,xx'] }), ['/api/library/a%20b/images/01-p.png', 'data:image/png;base64,xx'], 'api: library image names → image route URLs');
    eq(API.library.imageUrls({ source_image_urls: ['/u/1.png'], source_images: ['1.png'] }), ['/u/1.png'], 'api: source_image_urls preferred');
  }

  /* ---------------- api.js .mstz song packages ---------------- */
  section('frontend: api .mstz export/import');
  {
    const calls = [];
    class FormDataStub { constructor() { this.parts = []; } append(k, v, n) { this.parts.push([k, v, n]); } }
    const fetch = async (url, opt) => {
      opt = opt || {}; const method = opt.method || 'GET'; calls.push([method + ' ' + url, opt.body]);
      const res = (status, body, blob) => ({ ok: status < 400, status, json: async () => body, blob: async () => blob, headers: { get: () => 'application/json' } });
      if (method === 'GET' && url === '/api/library/a%20b/export.mstz') return res(200, null, 'ZIPBLOB');
      if (method === 'POST' && url === '/api/library/import') return res(200, { id: 'x-2', requested_id: 'x', imported: 'mstz', mst: 'title: X\n' });
      return res(400, { error: 'Bad Request', detail: '歌曲包裡有不安全的路徑' });
    };
    const G = load(['api.js'], { fetch, FormData: FormDataStub });
    const API = G.MstApi; API.state.backend = true;
    eq(await API.library.exportPackage('a b'), 'ZIPBLOB', 'api: exportPackage downloads /api/library/<id>/export.mstz');
    const rec = await API.library.importFile({ name: 'song.mstz' });
    eq([calls.slice(-1)[0][0], calls.slice(-1)[0][1].parts[0][0], calls.slice(-1)[0][1].parts[0][2], rec.id], ['POST /api/library/import', 'file', 'song.mstz', 'x-2'], 'api: importFile posts multipart "file" and returns the new record');
    let err = null;
    try { await API.library.exportPackage('bad'); } catch (e) { err = e; }
    eq(err && [err.status, err.message], [400, '歌曲包裡有不安全的路徑'], 'api: server error detail is the thrown message');
    API.state.backend = false;
    err = null;
    try { await API.library.importFile({ name: 'song.mstz' }); } catch (e) { err = e; }
    ok(err && /需要連上 MuSheefacT 伺服器/.test(err.message), 'api: without a backend .mstz says it needs the server');
  }

  /* ---------------- api.js 排版方案 (layout presets) ---------------- */
  section('frontend: api layout presets (server and browser library)');
  {
    const calls = [];
    const fetch = async (url, opt) => {
      opt = opt || {}; const method = opt.method || 'GET'; calls.push([method + ' ' + url, opt.body ? JSON.parse(opt.body) : null]);
      const res = (status, body) => ({ ok: status < 400, status, json: async () => body, headers: { get: () => 'application/json' } });
      if (method === 'PUT' && url === '/api/library/a%20b/layouts') return res(200, Object.assign({}, JSON.parse(opt.body)));
      return res(404, {});
    };
    const m = new Map();
    const localStorage = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
    const G = load(['api.js'], { fetch, localStorage });
    const API = G.MstApi; API.state.backend = true;
    const preset = { name: '一頁版', density: 0.72, fit: { pages: 1 }, breaks: [], page_breaks: [], spacing: {} };
    const r = await API.library.setLayouts('a b', { version: 1, layouts: [preset] }, '一頁版');
    eq([calls[0][0], calls[0][1].active_layout, calls[0][1].layouts[0].name, r.active_layout], ['PUT /api/library/a%20b/layouts', '一頁版', '一頁版', '一頁版'], 'api: setLayouts PUTs {version, layouts, active_layout}');
    // browser-only library: presets ride on the row, saved with the song and read back by get()
    API.state.backend = false;
    const saved = await API.library.save(null, { title: 'X', mst: 'title: X\n', layout_presets: { version: 1, layouts: [preset] }, active_layout: '一頁版' });
    let got = await API.library.get(saved.id);
    eq([got.layout_presets.layouts[0].name, got.active_layout], ['一頁版', '一頁版'], 'api (browser library): presets saved with 💾 儲存 come back');
    await API.library.setLayouts(saved.id, { version: 1, layouts: [] }, null);
    got = await API.library.get(saved.id);
    eq([got.layout_presets.layouts.length, got.active_layout, got.mst], [0, null, 'title: X\n'], 'api (browser library): setLayouts changes only the presets');
    let err = null;
    try { await API.library.setLayouts('nope', { version: 1, layouts: [] }, null); } catch (e) { err = e; }
    ok(err && /曲庫沒有這首/.test(err.message), 'api (browser library): unknown song → clear error');
  }

  /* ---------------- migrate.js (localStorage adjuster) ---------------- */
  section('frontend: migrate.js localStorage migrations');
  {
    const fakeLs = init => {
      const m = new Map(Object.entries(init || {}));
      return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m };
    };
    const G = load(['migrate.js']);
    const M = G.MstMigrate;
    eq(M.STEPS.map(s => s.to), M.STEPS.map((s, i) => i + 1), 'migrate: steps are consecutive versions 1..N');
    // old browser data: no mst.schema, obsolete keys, old library rows
    const ls = fakeLs({
      'mst.draft': 'title: x\n', 'mst.jianpuDo': 'fixed', 'mst.hintJianpuDo': '1', 'mst.perLine': 'onepage',
      'mst.lib': JSON.stringify([{ id: 'a', title: 'A', text: 'title: A\n', updatedAt: 5, verified: true }, { id: 'b', mst: 'title: B\n', verified: { at: 9, mst: 'title: B\n' } }, null]),
    });
    const r = M.run(ls);
    eq([r.from, r.to, r.ran.length, !!r.error], [0, M.SCHEMA, M.STEPS.length, false], 'migrate: old data runs every step');
    eq(ls.getItem('mst.schema'), String(M.SCHEMA), 'migrate: mst.schema stamped');
    eq([ls.getItem('mst.jianpuDo'), ls.getItem('mst.hintJianpuDo'), ls.getItem('mst.perLine'), ls.getItem('mst.draft')], [null, null, null, 'title: x\n'], 'migrate: obsolete keys dropped (jianpuDo, perLine), draft kept');
    const lib = JSON.parse(ls.getItem('mst.lib'));
    eq(lib, [{ id: 'a', title: 'A', updatedAt: 5, verified: { at: 5, mst: null }, mst: 'title: A\n' }, { id: 'b', mst: 'title: B\n', verified: { at: 9, mst: 'title: B\n' } }], 'migrate: library rows text→mst, verified normalised');
    const snapshot = JSON.stringify([...ls._m]);
    const r2 = M.run(ls);
    eq([r2.ran.length, JSON.stringify([...ls._m]) === snapshot], [0, true], 'migrate: second run is a no-op');
    // a failing step stops at the last good version and is retried next time
    const ls3 = fakeLs({ 'mst.lib': '[]' });
    const orig = M.STEPS[1].run; M.STEPS[1].run = () => { throw new Error('boom'); };
    const r3 = M.run(ls3);
    eq([r3.to, ls3.getItem('mst.schema'), /boom/.test(r3.error || '')], [1, '1', true], 'migrate: failure keeps the last completed version');
    M.STEPS[1].run = orig;
    eq(M.run(ls3).to, M.SCHEMA, 'migrate: failed step retried on the next run');
    eq(M.run(null).ran.length, 0, 'migrate: no localStorage → nothing, no throw');
  }

  /* ---------------- chords typed in another key are stored in the file's key ---------------- */
  section('frontend: rekeyChordName (edit chords in the key you know)');
  {
    const T = load(['theory.js']).MstTheory, k = T.parseKey, re = (s, a, b) => T.rekeyChordName(s, k(a), k(b));
    eq(['C', 'Am7', 'F', 'G/B', 'Bb', 'Eb', 'Dm7/G', '(G)', 'C(Am)'].map(s => re(s, 'C', 'A')), ['A', 'F#m7', 'D', 'E/G#', 'G', 'C', 'Bm7/E', '(E)', 'A(F#m)'], 'typed in C → stored in A');
    eq(['A', 'F#m7', 'D', 'E/G#', 'G', 'C', 'Bm7/E', '(E)', 'A(F#m)'].map(s => re(s, 'A', 'C')), ['C', 'Am7', 'F', 'G/B', 'Bb', 'Eb', 'Dm7/G', '(G)', 'C(Am)'], 'stored in A → shown in C');
    eq([re('Am', 'Am', 'F#m'), re('E7', 'Am', 'F#m')], ['F#m', 'C#7'], 'minor keys');
    eq([re('N.C.', 'C', 'A'), re('', 'C', 'A'), re(' A# ', 'A', 'A')], ['N.C.', '', 'A#'], 'N.C. / delete / same key: unchanged');
    eq([re('am7', 'C', 'A'), re('hello', 'C', 'A')], [null, null], 'unreadable: refused, never stored untransposed');
  }

  /* ---------------- old standalone export still opens ---------------- */
  section('frontend: old standalone .html export');
  {
    // a minimal export written by an older version: old meta name, embedded song + config + data tables
    const els = {
      'mst-data-config': { textContent: JSON.stringify({ render: { default_view: 'jianpu', signature: 'Mustisheet ‧ 僅供個人學習使用' } }) },
      'mst-data-theory': { textContent: JSON.stringify(readJson('theory')) },
      'mst-embedded': { textContent: 'title: 舊匯出\nkey: C\n\n[A]\n| 1 2 3 4 |\n' },
    };
    const document = { getElementById: id => els[id] || null, querySelector: () => null };
    const G = load(['theory.js', 'parser.js', 'api.js'], { document, location: { protocol: 'file:' }, fetch: async () => { throw new Error('offline'); } });
    const cfg = await G.MstApi.config();
    eq([G.MstApi.state.configSource, cfg.render.default_view, await G.MstApi.hasBackend()], ['embedded', 'jianpu', false], 'old export: embedded config read, no backend');
    const th = await G.MstApi.data('theory');
    ok(th && th.chord_intervals, 'old export: embedded data table read');
    const song = G.MstParser.parse(els['mst-embedded'].textContent);
    eq([song.meta.title, song.warnings.length], ['舊匯出', 0], 'old export: embedded v1 song parses');
    const appJs = fs.readFileSync(path.join(JS, 'app.js'), 'utf8');
    ok(['musheefact', 'musheetfact', 'musheefect', 'mustisheet'].every(n => appJs.includes(`meta[name="${n}-standalone"]`)), 'old export: every standalone meta name ever written is accepted');
    eq(await G.MstApi.update(), null, 'update check: skipped without a backend (standalone/static)');
  }
};

if (require.main === module) {
  let passed = 0, failed = 0;
  const h = {
    ok(c, name, detail) { if (c) { passed++; return true; } failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); return false; },
    eq(a, b, name) { return h.ok(JSON.stringify(a) === JSON.stringify(b), name, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
    section(t) { console.log('\n# ' + t); },
  };
  module.exports(h).then(() => { console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0); }, e => { console.error(e); process.exit(1); });
}
