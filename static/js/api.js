/* MuSheefacT — backend access + boot (config, data tables, VexFlow).
   Every request has a static fallback so the app also runs under `python -m http.server` from the repo root
   (index at /static/index.html) and as a standalone exported HTML file (data embedded as
   <script type="application/json" id="mst-data-NAME">). */
(function (global) {
  'use strict';
  const DATA_NAMES = ['theory', 'chords', 'patterns', 'subst_rules', 'progressions'];
  // Used only when neither /api/config nor config.default.json can be read (e.g. a bare file:// page).
  // No URLs here on purpose: CDN locations live in config.default.json.
  const FALLBACK_CONFIG = {
    server: { host: '127.0.0.1', port: null },
    render: { page: 'A4', default_view: 'staff', fonts: { sans: 'Noto Sans TC', serif: 'Noto Serif TC' }, signature: 'MuSheefacT ‧ 僅供個人學習使用' },
    vendor: { vexflow: { mode: 'local', local: 'static/vendor/vexflow.js' } },
    practice: { default_bpm: 80, count_in: true, tail_beats: 8 },
    editor: { section_names: ['前奏', '主歌', '導歌', '副歌', '橋段', '間奏', '尾奏', 'Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Tag', 'Outro'] },
    ai: { provider: null },
  };
  const state = { config: null, configSource: null, data: {}, dataSource: {}, backend: null, vexflow: null };

  /* ---------------- helpers ---------------- */
  function embedded(id) {
    if (typeof document === 'undefined') return null;
    const el = document.getElementById(id);
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }
  async function fetchFirst(urls, as) {
    let lastErr = null;
    for (const u of urls) {
      try {
        const r = await fetch(u, { cache: 'no-cache' });
        if (!r.ok) { lastErr = new Error(u + ' → HTTP ' + r.status); continue; }
        const ct = r.headers.get('content-type') || '';
        if (as === 'json') {
          if (/html/i.test(ct)) { lastErr = new Error(u + ' → HTML'); continue; } // SPA fallbacks
          return { url: u, body: await r.json() };
        }
        if (as === 'auto') return { url: u, body: /json/i.test(ct) ? await r.json() : await r.text(), json: /json/i.test(ct) };
        return { url: u, body: await r.text() };
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('no url');
  }
  function isObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
  function deepMerge(a, b) {
    const out = Object.assign({}, a);
    Object.keys(b || {}).forEach(k => { out[k] = isObj(a && a[k]) && isObj(b[k]) ? deepMerge(a[k], b[k]) : b[k]; });
    return out;
  }
  async function apiJson(method, url, body) {
    const opt = { method, headers: {} };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const r = await fetch(url, opt);
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    if (!r.ok) { const err = new Error((data && (data.detail || data.error)) || ('HTTP ' + r.status)); err.status = r.status; err.data = data; throw err; }
    return data;
  }
  /** true when the Flask API answers (cached) */
  async function hasBackend() {
    if (state.backend != null) return state.backend;
    if (typeof location !== 'undefined' && location.protocol === 'file:') return (state.backend = false);
    try { const r = await fetch('/api/config', { cache: 'no-cache' }); state.backend = r.ok && /json/i.test(r.headers.get('content-type') || ''); }
    catch (e) { state.backend = false; }
    return state.backend;
  }

  /* ---------------- config / data ---------------- */
  async function config() {
    if (state.config) return state.config;
    let cfg = embedded('mst-data-config'), src = cfg ? 'embedded' : null;
    if (!cfg && !(typeof location !== 'undefined' && location.protocol === 'file:')) {
      try { const r = await fetchFirst(['/api/config'], 'json'); cfg = r.body; src = 'api'; state.backend = true; }
      catch (e) {
        state.backend = false;
        try { const r = await fetchFirst(['/config.default.json', '../config.default.json'], 'json'); cfg = r.body; src = r.url; } catch (e2) { cfg = null; }
      }
    }
    state.config = deepMerge(FALLBACK_CONFIG, cfg || {});
    state.configSource = src || 'fallback';
    return state.config;
  }
  async function data(name) {
    if (state.data[name]) return state.data[name];
    let d = embedded('mst-data-' + name);
    if (d) { state.dataSource[name] = 'embedded'; return (state.data[name] = d); }
    const urls = (state.backend === false ? [] : ['/api/data/' + name]).concat(['/data/' + name + '.json', '../data/' + name + '.json']);
    const r = await fetchFirst(urls, 'json');
    state.dataSource[name] = r.url;
    return (state.data[name] = r.body);
  }
  async function loadAllData() {
    const out = {};
    await Promise.all(DATA_NAMES.map(async n => { out[n] = await data(n); }));
    return out;
  }

  /* ---------------- VexFlow (from config.vendor.vexflow) ---------------- */
  function staticRelative(p) {
    // config paths are relative to the repo root ("static/vendor/vexflow.js"); the page lives in static/
    return String(p || '').replace(/^\.?\/?static\//, '');
  }
  function injectScript(src) {
    return new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = src; sc.async = false; sc.dataset.mstVendor = 'vexflow';
      sc.onload = () => res(src);
      sc.onerror = () => { sc.remove(); rej(new Error('無法載入 ' + src)); };
      document.head.appendChild(sc);
    });
  }
  async function loadVexflow(cfg) {
    if (global.Vex && global.Vex.Flow) { state.vexflow = { src: 'preloaded', ok: true }; return true; }
    const v = (cfg.vendor && cfg.vendor.vexflow) || {};
    const local = v.local ? staticRelative(v.local) : null;
    const order = v.mode === 'local' ? [local, v.cdn] : [v.cdn, local];
    for (const src of order.filter(Boolean)) {
      try { await injectScript(src); if (global.Vex && global.Vex.Flow) { state.vexflow = { src, ok: true }; return true; } }
      catch (e) { /* try the next source */ }
    }
    state.vexflow = { src: null, ok: false };
    return false;
  }

  /**
   * Boot: config → VexFlow → data tables → module load(). Resolves {config, data, vexflow}.
   */
  async function boot() {
    const cfg = await config();
    const [vf, d] = await Promise.all([loadVexflow(cfg), loadAllData()]);
    global.MstTheory.load(d.theory);
    global.MstChords.load(d.chords);
    global.MstPatterns.load(d.patterns);
    global.MstSubst.load(d.subst_rules, d.progressions);
    if (global.MstSvg && global.MstSvg.setFonts) global.MstSvg.setFonts(cfg.render && cfg.render.fonts);
    if (global.MstRender && cfg.render && cfg.render.signature != null) global.MstRender.SIGNATURE.text = cfg.render.signature;
    return { config: cfg, data: d, vexflow: vf };
  }

  /* ---------------- parse (server-side, optional) ---------------- */
  async function parse(text) { return apiJson('POST', '/api/parse', { text }); }

  /* ---------------- OCR ---------------- */
  /** POST /api/ocr (multipart images[], mode, hint, model); polls /api/jobs/<id> when the answer is {job_id}.
   *  onProgress(message, fraction). Resolves {text, model, per_image, result_id?}. opts.signal aborts polling;
   *  opts.onJob(id) is called as soon as the server accepted the job (the read queue persists it to resume after a reload). */
  async function ocr(files, opts, onProgress) {
    opts = opts || {};
    const prog = onProgress || (() => {});
    const fd = new FormData();
    files.forEach((f, i) => fd.append('images[]', f, f.name || ('image' + (i + 1) + '.png')));
    if (opts.mode) fd.append('mode', opts.mode);
    if (opts.hint) fd.append('hint', opts.hint);
    if (opts.model) fd.append('model', opts.model);
    if (opts.provider) fd.append('provider', opts.provider);
    prog('上傳圖片…', 0.05);
    const r = await fetch('/api/ocr', { method: 'POST', body: fd, signal: opts.signal });
    let body = null; try { body = await r.json(); } catch (e) { body = null; }
    if (!r.ok) { const e = new Error((body && (body.detail || body.error)) || ('讀圖失敗（HTTP ' + r.status + '）')); e.status = r.status; e.hint = (body && body.hint) || ''; if (r.status === 429) e.code = 'rate_limited'; throw e; }
    if (body && body.text != null && !body.job_id) { prog('完成', 1); return body; }
    const id = body && (body.job_id || body.id);
    if (!id) throw new Error('伺服器沒有回傳結果');
    if (opts.onJob) { try { opts.onJob(id); } catch (e) { console.warn(e); } }
    return pollJob(id, opts, prog);
  }
  /** keep polling a job started earlier (e.g. before the page was reloaded) */
  async function ocrResume(id, opts, onProgress) { return pollJob(id, opts || {}, onProgress || (() => {})); }
  async function pollJob(id, opts, prog) {
    const t0 = Date.now();
    let fails = 0;
    for (;;) {
      if (opts.signal && opts.signal.aborted) throw new Error('已取消');
      await new Promise(res => setTimeout(res, opts.pollMs || 1200));
      let j;
      try { j = await apiJson('GET', '/api/jobs/' + encodeURIComponent(id)); fails = 0; }
      catch (e) {
        if (e.status === 404) {
          // the server forgot the job (restarted / pruned): its result may still be kept on disk
          const kept = await ocrResults.byJob(id).catch(() => null);
          if (kept) { prog('完成', 1); return kept; }
          throw new Error('伺服器找不到這個工作（伺服器重新啟動過？）請重試');
        }
        if (++fails > 4) throw e;
        continue;
      }
      const st = (j && (j.status || j.state)) || '';
      const frac = typeof j.progress === 'number' ? (j.progress > 1 ? j.progress / 100 : j.progress) : Math.min(0.9, 0.1 + (Date.now() - t0) / 120000);
      prog(j.message || j.detail || ('辨識中…（' + Math.round((Date.now() - t0) / 1000) + ' 秒）'), Math.max(0.08, frac));
      if (/^(done|finished|success|ok|completed)$/i.test(st) || (j.text != null && !/^(running|queued|pending)$/i.test(st))) {
        const res = Object.assign({}, j.result || j);
        if (j.result_id && !res.result_id) res.result_id = j.result_id;
        prog('完成', 1);
        return res;
      }
      if (/^(error|failed|cancel)/i.test(st)) { const e = new Error(j.error || j.detail || j.message || '讀圖失敗'); e.hint = j.hint || ''; throw e; }
    }
  }
  /** OCR results the server kept on disk (<paths.cache>/ocr-results; newest first). Need the backend. */
  const ocrResults = {
    async list(limit) { const d = await apiJson('GET', '/api/ocr/results' + (limit ? '?limit=' + encodeURIComponent(limit) : '')); return (d && d.items) || []; },
    /** → {id, text, mst, model, title, key, image_urls, library_id, ...} */
    async get(id) { return apiJson('GET', '/api/ocr/results/' + encodeURIComponent(id)); },
    /** save to the library (with page images, unverified); idempotent → library record (+created) */
    async save(id) { return apiJson('POST', '/api/ocr/results/' + encodeURIComponent(id) + '/save'); },
    /** the kept result of a job id, shaped like a job result ({text, model, result_id}); null when none */
    async byJob(jobId) {
      const d = await apiJson('GET', '/api/ocr/results?job_id=' + encodeURIComponent(jobId));
      const m = d && d.items && d.items[0];
      if (!m) return null;
      const full = await apiJson('GET', '/api/ocr/results/' + encodeURIComponent(m.id));
      return { text: full.text, model: full.model, provider: full.provider, retried: full.retried || 0, fix_error: full.fix_error || '', result_id: full.id, library_id: full.library_id || null };
    },
  };

  /* ---------------- library (Flask, else localStorage) ---------------- */
  const LS_KEY = 'mst.lib';
  function lsList() { try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch (e) { return []; } }
  function lsSave(list) { try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch (e) { } }
  function slug(s) {
    const t = String(s || '').trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[^\w㐀-鿿\-]+/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
    return t || ('song-' + Date.now().toString(36));
  }
  /** browser library rows keep {verified: {at, mst}}; expose the same fields as the server */
  function lsVerified(row) {
    const v = row.verified;
    return Object.assign({}, row, v ? { verified: true, verifiedAt: v.at, verifiedStale: v.mst !== row.mst } : { verified: false });
  }
  // .mstz song packages (docs/MST-SPEC.md §14) are made and checked by the server (zip, sha256, zip-slip checks);
  // the browser-only library (localStorage) keeps working with plain .mst text.
  const NEED_SERVER = '歌曲包（.mstz）需要連上 MuSheefacT 伺服器；瀏覽器版只能開啟／匯出 .mst 純文字';
  async function errorOf(r) {
    let d = null;
    try { d = await r.json(); } catch (e) { d = null; }
    const err = new Error((d && (d.detail || d.error)) || ('HTTP ' + r.status)); err.status = r.status; err.data = d;
    return err;
  }
  const library = {
    NEED_SERVER,
    async source() { return (await hasBackend()) ? 'api' : 'local'; },
    /** a library song as a .mstz song package (server only) → Blob */
    async exportPackage(id) {
      if (!(await hasBackend())) throw new Error(NEED_SERVER);
      const r = await fetch('/api/library/' + encodeURIComponent(id) + '/export.mstz', { cache: 'no-cache' });
      if (!r.ok) throw await errorOf(r);
      return r.blob();
    },
    /** import a .mstz (or .mst) File/Blob into the server library (never overwrites: a taken id gets a new one)
     *  → the new library record {id, title, mst, source_image_urls, verified..., imported, requested_id} */
    async importFile(file, name) {
      if (!(await hasBackend())) throw new Error(NEED_SERVER);
      const fd = new FormData();
      fd.append('file', file, name || file.name || 'song.mstz');
      const r = await fetch('/api/library/import', { method: 'POST', body: fd });
      if (!r.ok) throw await errorOf(r);
      return r.json();
    },
    /** → {source:'api'|'local', items:[{id,title,key,updatedAt,...}]} */
    async list() {
      if (await hasBackend()) {
        const d = await apiJson('GET', '/api/library');
        const items = Array.isArray(d) ? d : (d && (d.items || d.songs)) || [];
        return { source: 'api', items };
      }
      return { source: 'local', items: lsList().map(lsVerified).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) };
    },
    /** → {id, title, mst, images?, ...} */
    async get(id) {
      if (await hasBackend()) { const d = await apiJson('GET', '/api/library/' + encodeURIComponent(id)); return d && d.song ? d.song : d; }
      const row = lsList().find(x => x.id === id);
      return row ? lsVerified(row) : null;
    },
    /** 人工檢查通過: mark the stored song as checked by a person (against its stored text), or clear the mark.
     *  → the record with {verified, verifiedAt, verifiedStale} */
    async setVerified(id, on) {
      if (await hasBackend()) return apiJson('POST', '/api/library/' + encodeURIComponent(id) + '/verify', { verified: !!on });
      const list = lsList(); const row = list.find(x => x.id === id);
      if (!row) throw new Error('曲庫沒有這首');
      if (on) row.verified = { at: Date.now(), mst: row.mst }; else delete row.verified;
      lsSave(list);
      return lsVerified(row);
    },
    /** rec: {title, key, mst, images?}; id null → new: POST so the server picks a free id (never overwrites a same-titled song) */
    async save(id, rec) {
      const now = Date.now();
      if (await hasBackend()) {
        const body = Object.assign({}, rec, { updatedAt: now });
        let sid = id, d;
        if (sid) d = await apiJson('PUT', '/api/library/' + encodeURIComponent(sid), body);
        else {
          try { d = await apiJson('POST', '/api/library', body); }
          catch (e) {
            if (e.status !== 404 && e.status !== 405) throw e;
            // server without a create route: choose an unused slug ourselves, then PUT
            const taken = new Set((await library.list()).items.map(x => String(x.id)));
            const base = slug(rec.id || rec.title); sid = base;
            for (let n = 2; taken.has(sid); n++) sid = base + '-' + n;
            d = await apiJson('PUT', '/api/library/' + encodeURIComponent(sid), body);
          }
        }
        return Object.assign({ source: 'api' }, d || {}, { id: (d && d.id) || sid });
      }
      const list = lsList();
      const sid = id || ('l' + now.toString(36));
      const row = Object.assign({ id: sid }, rec, { updatedAt: now });
      const i = list.findIndex(x => x.id === sid);
      if (i >= 0 && list[i].verified) row.verified = list[i].verified; // the human check survives saves (stale once the text differs)
      if (i >= 0) list[i] = row; else list.unshift(row);
      lsSave(list);
      const vs = lsVerified(row);
      return { id: sid, source: 'local', verified: vs.verified, verifiedAt: vs.verifiedAt, verifiedStale: vs.verifiedStale };
    },
    /** 排版方案 of a library song (MST-SPEC §14.3): data = {version, layouts}, active = a layout name | null (原稿排版).
     *  Server: PUT /api/library/<id>/layouts (validated, never touches the content); browser library: kept on the row.
     *  → {version, layouts, active_layout} */
    async setLayouts(id, data, active) {
      const body = { version: (data && data.version) || 1, layouts: (data && data.layouts) || [], active_layout: active == null ? null : active };
      if (await hasBackend()) return apiJson('PUT', '/api/library/' + encodeURIComponent(id) + '/layouts', body);
      const list = lsList(); const row = list.find(x => x.id === id);
      if (!row) throw new Error('曲庫沒有這首（先按「💾 儲存」）');
      row.layout_presets = { version: body.version, layouts: body.layouts }; row.active_layout = body.active_layout;
      lsSave(list);
      return Object.assign({}, row.layout_presets, { active_layout: row.active_layout });
    },
    /** displayable URLs for a library record's source images (data URLs pass through; bare names → image route) */
    imageUrls(rec, id) {
      if (!rec) return [];
      if (Array.isArray(rec.source_image_urls)) return rec.source_image_urls.slice();
      const sid = id || rec.id;
      return (rec.images || rec.source_images || []).filter(Boolean).map(n => /^(data:|blob:|https?:|\/)/.test(n) ? n : '/api/library/' + encodeURIComponent(sid) + '/images/' + encodeURIComponent(n));
    },
    async remove(id) {
      if (await hasBackend()) { await apiJson('DELETE', '/api/library/' + encodeURIComponent(id)); return true; }
      lsSave(lsList().filter(x => x.id !== id));
      return true;
    },
  };

  /* ---------------- spec / examples ---------------- */
  async function spec() {
    const emb = typeof document !== 'undefined' && document.getElementById('mst-spec');
    if (emb) return emb.textContent;
    const r = await fetchFirst((state.backend === false ? [] : ['/api/spec']).concat(['/docs/MST-SPEC.md', '../docs/MST-SPEC.md']), 'auto');
    if (r.json) return r.body.text || r.body.spec || r.body.markdown || JSON.stringify(r.body, null, 2);
    return r.body;
  }
  /** one static examples index (data/<folder>/index.json) → list, [] when missing; bare file names are relative to the folder */
  async function staticIndex(folder) {
    try {
      const r = await fetchFirst(['/data/' + folder + '/index.json', '../data/' + folder + '/index.json'], 'json');
      return (Array.isArray(r.body) ? r.body : []).filter(it => it && it.id)
        .map(it => Object.assign({}, it, { file: it.file && !/^data\//.test(it.file) ? 'data/' + folder + '/' + it.file : it.file }));
    } catch (e) { return []; }
  }
  /** → [{id, title, subtitle, key, view, file?, local?}] (missing entries filtered).
      Public data/examples first, then the owner's untracked data/examples/local (local: true; an id clash becomes local-<id>), as mst/datafiles.py. */
  async function examples() {
    let list;
    try { if (state.backend === false) throw new Error('static'); const r = await fetchFirst(['/api/examples'], 'json'); list = Array.isArray(r.body) ? r.body : (r.body.items || r.body.examples || []); }
    catch (e) {
      const pub = await staticIndex('examples'), ids = new Set(pub.map(it => it.id));
      const loc = (await staticIndex('examples/local')).map(it => {
        const o = Object.assign({}, it, { local: true });
        if (ids.has(o.id)) o.id = 'local-' + o.id;
        ids.add(o.id); return o;
      });
      list = pub.concat(loc);
    }
    return (Array.isArray(list) ? list : []).filter(it => it && !it.missing && (it.file || it.id));
  }
  /** text of one example */
  async function example(item) {
    const id = typeof item === 'string' ? item : item.id;
    try {
      if (state.backend === false) throw new Error('static');
      const r = await fetchFirst(['/api/examples/' + encodeURIComponent(id)], 'auto');
      if (r.json) { const t = r.body.text || r.body.mst || (r.body.example && r.body.example.text); if (t) return t; }
      else if (r.body && !/<html/i.test(r.body)) return r.body;
    } catch (e) { /* static fallback */ }
    const file = item && item.file ? item.file : 'data/examples/' + id + '.mst';
    const r2 = await fetchFirst(['/' + file.replace(/^\//, ''), '../' + file.replace(/^\//, '')], 'text');
    return r2.body;
  }
  /** GET /api/update → {current, latest, newer, url, notes?, error?}; null without a backend (static / standalone) */
  async function update(force) {
    if (!(await hasBackend())) return null;
    try { return await apiJson('GET', '/api/update' + (force ? '?force=1' : '')); } catch (e) { return { newer: false, error: e.message || String(e) }; }
  }
  async function providers() { if (!(await hasBackend())) return null; try { return await apiJson('GET', '/api/ai/providers'); } catch (e) { return null; } }

  global.MstApi = { boot, config, data, loadAllData, loadVexflow, parse, ocr, ocrResume, ocrResults, library, spec, examples, example, providers, update, hasBackend, state, DATA_NAMES, slug };
})(typeof window !== 'undefined' ? window : globalThis);
