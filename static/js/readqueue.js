/* MuSheefacT read queue: many images → songs (ordered pages) → one OCR job per song, run in the background.
   groupFiles() is pure (tested in node); init() wires the #mImport dialog and the corner dock. */
(function (global) {
  'use strict';

  /* ---------------- grouping by file name ---------------- */
  // "晨光 1.png", "song_p2.jpg", "song-page3", "詩歌 第2頁", "song(2)" → base + page number.
  // Only a short number (≤ 2 digits, not the tail of a longer one like the camera counter IMG_0012) counts as a page number.
  const PAGE_RE = /^(.+?)(?:[\s_\-.]*第|[\s_\-.]+(?:p|pg|page)\.?|[\s_\-.]*)\s*(?<!\d)\(?(\d{1,2})\)?\s*(?:頁|页)?$/i;
  function splitName(name) {
    const stem = String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').trim();
    const m = PAGE_RE.exec(stem);
    if (m && m[1].trim()) return { base: m[1].trim(), page: parseInt(m[2], 10), stem };
    return { base: stem, page: null, stem };
  }
  /** files ([{name}]) → [{title, files:[…]}] : same base name = same song, pages sorted by number; unnumbered files stand alone */
  function groupFiles(files) {
    const groups = [], byBase = new Map();
    files.forEach((f, i) => {
      const s = splitName(f.name);
      if (s.page == null) { groups.push({ title: s.stem || ('圖片 ' + (i + 1)), items: [{ f, page: 0, i }] }); return; }
      const key = s.base.toLowerCase();
      let g = byBase.get(key);
      if (!g) { g = { title: s.base, items: [] }; byBase.set(key, g); groups.push(g); }
      g.items.push({ f, page: s.page, i });
    });
    return groups.map(g => ({ title: g.title, files: g.items.sort((a, b) => a.page - b.page || a.i - b.i).map(x => x.f) }));
  }

  /* ---------------- queue state ⇄ plain JSON (pure; persisted so a reload never loses results) ---------------- */
  // Stored as {v, savedAt, songs:[…]} in IndexedDB (page images as Blobs keyed by page.key) or, without IndexedDB,
  // in localStorage 'mst.readqueue' (no images). Bump QUEUE_V only together with a migration in restoreQueue().
  const QUEUE_V = 1;
  const STATUSES = ['pending', 'queued', 'running', 'done', 'error', 'cancelled'];
  function serializeQueue(songs) {
    return {
      v: QUEUE_V, savedAt: Date.now(),
      songs: (songs || []).map(s => ({
        id: s.id, title: String(s.title || ''), titleEdited: !!s.titleEdited, hint: String(s.hint || ''), status: s.status,
        pages: (s.pages || []).map(p => ({ id: p.id, key: p.key || null, name: String(p.name || (p.file && p.file.name) || ''), type: String((p.file && p.file.type) || p.type || '') })),
        result: s.result ? { text: String(s.result.text || ''), model: s.result.model || null } : null,
        info: s.info || null, error: String(s.error || ''), errHint: String(s.errHint || ''),
        savedId: s.savedId || null, jobId: s.jobId || null, resultId: s.resultId || null, opened: !!s.opened,
        msg: String(s.msg || ''), frac: +s.frac || 0,
      })),
    };
  }
  /** stored state → {songs, seq}. A song that was running with a server job id stays 'running' (resume: true → poll
   *  /api/jobs/<id> again); one still uploading (no job id yet) becomes a retryable error; queued → pending. */
  function restoreQueue(data) {
    const out = { songs: [], seq: 0 };
    if (!data || typeof data !== 'object' || data.v !== QUEUE_V || !Array.isArray(data.songs)) return out;
    const bump = n => { n = +n || 0; if (n > out.seq) out.seq = n; return n; };
    data.songs.forEach(r => {
      if (!r || typeof r !== 'object') return;
      let status = STATUSES.includes(r.status) ? r.status : 'pending';
      const s = {
        id: bump(r.id), title: String(r.title || ''), titleEdited: !!r.titleEdited, hint: String(r.hint || ''), status,
        pages: (Array.isArray(r.pages) ? r.pages : []).map(p => ({ id: bump(p && p.id), key: (p && p.key) || null, name: String((p && p.name) || ''), type: String((p && p.type) || ''), file: null, url: '' })),
        result: r.result && r.result.text ? { text: String(r.result.text), model: r.result.model || null } : null,
        info: r.info || null, error: String(r.error || ''), errHint: String(r.errHint || ''),
        savedId: r.savedId || null, jobId: r.jobId || null, resultId: r.resultId || null, opened: !!r.opened,
        msg: String(r.msg || ''), frac: +r.frac || 0, resume: false,
      };
      if (status === 'running' && s.jobId) { s.resume = true; s.msg = '重新連上伺服器的辨識工作…'; }
      else if (status === 'running') { s.status = 'error'; s.error = '重新載入頁面時這首還在上傳，伺服器沒有收到'; s.errHint = ''; }
      else if (status === 'queued') s.status = 'pending';
      if (s.status === 'done' && !s.result) { s.status = 'error'; s.error = '結果沒有保存下來'; }
      if (!s.pages.length && !s.result) return; // nothing left to show or retry
      out.songs.push(s);
    });
    return out;
  }

  /* ---------------- persistence (browser): IndexedDB, else localStorage without images ---------------- */
  const LS_QUEUE = 'mst.readqueue';
  function queueStore() {
    let dbp = null;
    const stored = new Set(); // blob keys known to be in IndexedDB
    function db() {
      if (!dbp) dbp = new Promise((res, rej) => {
        if (!global.indexedDB) { rej(new Error('no indexedDB')); return; }
        const r = global.indexedDB.open('musheefact-readqueue', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('blobs'); };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      }).then(d => new Promise(res => {
        const q = d.transaction('blobs').objectStore('blobs').getAllKeys();
        q.onsuccess = () => { (q.result || []).forEach(k => stored.add(k)); res(d); };
        q.onerror = () => res(d);
      })).catch(e => { console.warn('read queue: IndexedDB unavailable, keeping the queue in localStorage without images', e); return null; });
      return dbp;
    }
    const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return {
      async load() {
        const d = await db();
        if (d) { try { const st = await req(d.transaction('kv').objectStore('kv').get('queue')); if (st) return st; } catch (e) { console.warn(e); } }
        try { return JSON.parse(global.localStorage.getItem(LS_QUEUE) || 'null'); } catch (e) { return null; }
      },
      async blob(key) { const d = await db(); if (!d || !key) return null; try { return await req(d.transaction('blobs').objectStore('blobs').get(key)); } catch (e) { return null; } },
      /** state = serializeQueue(songs); pages = [{key, file}] currently in the queue */
      async save(state, pages) {
        const d = await db();
        if (!d) { try { global.localStorage.setItem(LS_QUEUE, JSON.stringify(state)); } catch (e) { console.warn(e); } return; }
        const t = d.transaction(['kv', 'blobs'], 'readwrite');
        const kv = t.objectStore('kv'), bl = t.objectStore('blobs');
        kv.put(state, 'queue');
        const live = new Set();
        pages.forEach(p => { if (!p.key) return; live.add(p.key); if (p.file && !stored.has(p.key)) { bl.put(p.file, p.key); stored.add(p.key); } });
        Array.from(stored).forEach(k => { if (!live.has(k)) { bl.delete(k); stored.delete(k); } });
        await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
        try { global.localStorage.removeItem(LS_QUEUE); } catch (e) { }
      },
    };
  }

  /* ---------------- browser part ---------------- */
  function init(o) {
    const $ = (s, el) => (el || document).querySelector(s);
    const API = o.API, toast = o.toast;
    const modal = $('#mImport'), listEl = $('#rqList'), dock = $('#rqDock');
    let seq = 0;
    const songs = [];
    let serviceOk = false;
    const STATUS = { pending: '待辨識', queued: '排隊中', running: '辨識中', done: '完成', error: '失敗', cancelled: '已取消' };
    const editable = s => s.status === 'pending' || s.status === 'queued' || s.status === 'error' || s.status === 'cancelled';
    const concurrency = () => { const c = o.config() && o.config().ai && o.config().ai.ocr && o.config().ai.ocr.concurrency; return Math.max(1, parseInt(c, 10) || 2); };
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const btn = (text, title, fn, cls) => { const b = el('button', 'btn small' + (cls ? ' ' + cls : ''), text); if (title) b.title = title; b.type = 'button'; b.addEventListener('click', e => { e.stopPropagation(); fn(e); }); return b; };
    const isOpen = () => modal.classList.contains('open');

    function newSong(title, files) {
      const s = { id: ++seq, title: title || ('第 ' + seq + ' 首'), titleEdited: false, hint: '', status: 'pending', pages: [], msg: '', frac: 0 };
      (files || []).forEach(f => s.pages.push(newPage(f)));
      return s;
    }
    function newPage(f) { const id = ++seq; return { id, key: 'p' + Date.now().toString(36) + '-' + id + '-' + Math.random().toString(36).slice(2, 7), file: f, name: f.name || '', type: f.type || '', url: URL.createObjectURL(f) }; }
    function dropPage(p) { try { if (p.url) URL.revokeObjectURL(p.url); } catch (e) { } }
    const pageName = p => p.name || (p.file && p.file.name) || '';

    /* ---------- persistence: the queue survives reloads (see queueStore / serializeQueue) ---------- */
    const store = queueStore();
    let restored = false, persistTimer = null;
    function persistNow() {
      if (!restored) return Promise.resolve(); // never overwrite the stored queue before it was loaded
      clearTimeout(persistTimer); persistTimer = null;
      const pages = []; songs.forEach(s => s.pages.forEach(p => pages.push(p)));
      return store.save(serializeQueue(songs), pages).catch(e => console.warn('read queue: could not persist', e));
    }
    function persist() { if (restored && !persistTimer) persistTimer = setTimeout(persistNow, 400); }
    async function restore() {
      let st = null;
      try { st = await store.load(); } catch (e) { console.warn(e); }
      const r = restoreQueue(st);
      for (const s of r.songs) {
        for (const p of s.pages) {
          const b = await store.blob(p.key);
          if (!b) continue;
          p.file = (typeof File === 'function' && !(b instanceof File)) ? new File([b], p.name || 'image.png', { type: b.type || p.type }) : b;
          p.url = URL.createObjectURL(p.file);
        }
      }
      seq = Math.max(seq, r.seq);
      songs.unshift(...r.songs);
      restored = true;
      if (r.songs.length) {
        render();
        const n = r.songs.length, nRun = r.songs.filter(s => s.resume).length;
        toast(`已還原讀圖佇列：${n} 首` + (nRun ? `（${nRun} 首重新連上辨識工作）` : ''), 3500);
        if (r.songs.some(s => s.resume)) {
          const backend = await API.hasBackend().catch(() => false);
          r.songs.filter(s => s.resume).forEach(s => { s.resume = false; if (backend) resume(s); else { s.status = 'error'; s.error = '沒有連到伺服器，無法取回這首的結果'; render(); } });
        }
      }
      persistNow();
    }

    /** add image files: grouped by name into new songs (or all into one song when oneSong) */
    function addFiles(files, oneSong) {
      files = Array.from(files || []).filter(f => f && /^image\//.test(f.type || 'image/'));
      if (!files.length) return;
      const groups = oneSong ? [{ title: splitName(files[0].name).base, files }] : groupFiles(files);
      groups.forEach(g => songs.push(newSong(g.title, g.files)));
      render();
    }

    /* ---------- service status ---------- */
    async function checkService() {
      const note = $('#readerStatusNote');
      note.textContent = '檢查讀圖服務…';
      const backend = await API.hasBackend();
      const cfg = o.config() || {}, ai = cfg.ai || {};
      const vision = ai.vision !== false && ai.supports_images !== false;
      serviceOk = backend && !!ai.provider && vision;
      if (!backend) note.textContent = '⚠️ 沒有連到 MuSheefacT 伺服器（例如用 http.server 開啟）。讀圖需要執行 run.bat / python app.py；或把圖片貼給 AI 請它「轉成 MST」，再貼回左邊編輯器。';
      else if (!ai.provider) note.textContent = '⚠️ 伺服器沒有設定 AI provider（config.ai.provider）。';
      else if (!vision) note.textContent = `⚠️ 目前的 provider「${ai.provider}」不支援圖片；請在 config.local.json 換一個支援圖片的 provider。`;
      else note.textContent = `✅ 讀圖服務：provider「${ai.provider}」` + (ai.model && ai.model.ocr ? `，預設模型 ${ai.model.ocr}` : '') + `；同時辨識 ${concurrency()} 首。`;
      updateFooter();
    }

    /* ---------- rendering ---------- */
    let dragPage = null; // {song, page}
    function render() {
      listEl.innerHTML = '';
      if (!songs.length) listEl.appendChild(el('div', 'rq-empty', '還沒有圖片。拖曳進來後，會依檔名自動分成「一首一張卡片」，卡片裡的頁面由左到右就是頁序。'));
      songs.forEach((s, idx) => listEl.appendChild(songCard(s, idx)));
      if (songs.some(editable)) listEl.appendChild(newSongZone());
      updateFooter(); updateDock(); persist();
    }
    function songCard(s, idx) {
      const card = el('div', 'rq-song st-' + s.status); card.dataset.id = s.id;
      const head = el('div', 'rq-head');
      head.appendChild(el('span', 'rq-num', String(idx + 1)));
      const t = el('input', 'ctl rq-title'); t.value = s.title; t.title = '曲名（只用來辨認；辨識後會改用譜上讀到的曲名）'; t.disabled = s.status === 'running';
      t.addEventListener('input', () => { s.title = t.value; s.titleEdited = true; updateDock(); });
      head.appendChild(t);
      head.appendChild(el('span', 'rq-count', s.pages.length + ' 頁'));
      head.appendChild(el('span', 'rq-badge b-' + s.status, STATUS[s.status]));
      const acts = el('span', 'rq-acts');
      if (editable(s)) {
        if (idx > 0 && editable(songs[idx - 1])) acts.appendChild(btn('⤴ 併入上一首', '這張卡片的頁面接到上一首後面', () => mergeUp(s)));
        if (s.status !== 'queued') acts.appendChild(btn('▶ 辨識這首', '只辨識這一首', () => start([s]), 'primary'));
      }
      if (s.status === 'running' || s.status === 'queued') acts.appendChild(btn('■ 取消', '停止等待這首的結果', () => cancel(s)));
      if (s.status === 'done') acts.appendChild(btn('↺ 重讀', '丟掉結果，回到可編輯狀態', () => { s.status = 'pending'; s.result = null; s.info = null; s.savedId = null; s.resultId = null; s.jobId = null; s.opened = false; render(); }));
      if (s.status !== 'running') acts.appendChild(btn('✕', '從佇列移除這首', () => removeSong(s), 'ghost'));
      head.appendChild(acts);
      card.appendChild(head);

      // pages strip
      const strip = el('div', 'rq-pages');
      s.pages.forEach((p, pi) => strip.appendChild(pageThumb(s, p, pi)));
      if (editable(s)) {
        strip.addEventListener('dragover', e => { if (!dragPage) return; e.preventDefault(); strip.classList.add('over'); });
        strip.addEventListener('dragleave', () => strip.classList.remove('over'));
        strip.addEventListener('drop', e => { strip.classList.remove('over'); if (!dragPage) return; e.preventDefault(); e.stopPropagation(); movePage(dragPage, s, s.pages.length); });
      }
      card.appendChild(strip);

      if (editable(s)) {
        const hint = el('input', 'ctl rq-hint'); hint.placeholder = '這首的提示（可空白）例：E♭ 大調、第一行是前奏'; hint.value = s.hint;
        hint.addEventListener('input', () => { s.hint = hint.value; });
        card.appendChild(hint);
      }
      const st = el('div', 'rq-status'); card.appendChild(st);
      fillStatus(s, st);
      return card;
    }
    function pageThumb(s, p, pi) {
      const box = el('div', 'rq-page'); box.title = pageName(p);
      if (p.url) {
        const img = el('img'); img.src = p.url; img.alt = ''; img.draggable = false;
        img.addEventListener('click', () => lightbox(s, pi));
        box.appendChild(img);
      } else box.appendChild(el('div', 'rq-nopic', '（這個瀏覽器沒有保存圖片）'));
      box.appendChild(el('span', 'rq-pno', '第 ' + (pi + 1) + ' 頁'));
      box.appendChild(el('span', 'rq-fname', pageName(p) || '（貼上的圖片）'));
      if (editable(s)) {
        box.draggable = true;
        box.addEventListener('dragstart', e => { dragPage = { song: s, page: p }; box.classList.add('dragging'); try { e.dataTransfer.setData('text/plain', 'page'); e.dataTransfer.effectAllowed = 'move'; } catch (er) { } });
        box.addEventListener('dragend', () => { dragPage = null; box.classList.remove('dragging'); });
        box.addEventListener('dragover', e => { if (!dragPage) return; e.preventDefault(); e.stopPropagation(); const r = box.getBoundingClientRect(); box.classList.toggle('ins-l', e.clientX < r.left + r.width / 2); box.classList.toggle('ins-r', e.clientX >= r.left + r.width / 2); });
        box.addEventListener('dragleave', () => box.classList.remove('ins-l', 'ins-r'));
        box.addEventListener('drop', e => {
          if (!dragPage) return; e.preventDefault(); e.stopPropagation();
          const after = box.classList.contains('ins-r'); box.classList.remove('ins-l', 'ins-r');
          movePage(dragPage, s, pi + (after ? 1 : 0));
        });
        const tools = el('div', 'rq-ptools');
        if (pi > 0) tools.appendChild(btn('◀', '往前一頁', () => movePage({ song: s, page: p }, s, pi - 1)));
        if (pi < s.pages.length - 1) tools.appendChild(btn('▶', '往後一頁', () => movePage({ song: s, page: p }, s, pi + 2)));
        if (pi > 0) tools.appendChild(btn('✂', '從這頁起拆成新的一首', () => splitAt(s, pi)));
        tools.appendChild(btn('✕', '移除這頁', () => { s.pages.splice(pi, 1); dropPage(p); if (!s.pages.length) songs.splice(songs.indexOf(s), 1); render(); }));
        box.appendChild(tools);
      }
      return box;
    }
    function newSongZone() {
      const z = el('div', 'rq-newsong', '＋ 把頁面拖到這裡 → 變成新的一首');
      z.addEventListener('dragover', e => { if (!dragPage) return; e.preventDefault(); z.classList.add('over'); });
      z.addEventListener('dragleave', () => z.classList.remove('over'));
      z.addEventListener('drop', e => {
        z.classList.remove('over'); if (!dragPage) return; e.preventDefault(); e.stopPropagation();
        const ns = newSong(splitName(pageName(dragPage.page)).base); songs.push(ns); movePage(dragPage, ns, 0);
      });
      return z;
    }
    function fillStatus(s, st) {
      st.innerHTML = '';
      if (s.status === 'queued') st.appendChild(el('div', 'note', '等前面的歌辨識完就開始。'));
      if (s.status === 'running') {
        const pg = el('div', 'progress'); const bar = el('div'); bar.style.width = Math.round((s.frac || 0) * 100) + '%'; pg.appendChild(bar);
        st.appendChild(pg); st.appendChild(el('div', 'note', s.msg || '辨識中…'));
      }
      if (s.status === 'error' || s.status === 'cancelled') {
        const box = el('div', s.status === 'error' ? 'rq-err' : 'rq-warn');
        box.appendChild(el('b', null, s.status === 'error' ? '辨識失敗：' : '已取消'));
        if (s.error) box.appendChild(document.createTextNode(s.error));
        if (s.errHint) box.appendChild(el('div', 'note', s.errHint));
        box.appendChild(el('div', 'note', '可以調整頁面或提示後再按「▶ 辨識這首」重試。'));
        st.appendChild(box);
      }
      if (s.status === 'done' && s.info) {
        const i = s.info;
        const line = el('div', 'rq-result');
        const txt = [`${i.notes} 個音符`, i.key ? 'Key ' + i.key : ''].filter(Boolean).join(' · ');
        line.appendChild(el('span', null, (i.title ? '《' + i.title + '》 ' : '') + txt));
        const acts = el('span', 'rq-acts');
        acts.appendChild(btn(s.opened ? '再開一次' : '開啟到編輯器', '用這份結果取代（或接在）編輯器內容，並切到驗證模式', () => openResult(s), 'primary'));
        acts.appendChild(btn(s.savedId ? '✓ 已存曲庫' : '存進曲庫', '存成曲庫裡的一首（含原稿圖片）', () => saveResult(s)));
        line.appendChild(acts);
        st.appendChild(line);
        const probs = [];
        if (i.warnings) probs.push(`${i.warnings} 個格式／拍數提醒`);
        if (i.uncertain) probs.push(`${i.uncertain} 處 AI 不確定（# ?）`);
        (i.emptyPages || []).forEach(n => probs.push(`第 ${n} 頁沒有讀到內容，請確認頁序或重讀`));
        if (i.retried) probs.push(`驗證沒過，已請模型自動修正 ${i.retried} 次`);
        if (i.fixError) probs.push(`自動修正失敗，以下是未修正的結果：${i.fixError}`);
        if (probs.length) { const w = el('div', 'rq-warn'); w.appendChild(el('b', null, '請在「驗證」確認：')); w.appendChild(document.createTextNode(probs.join('；'))); st.appendChild(w); }
        else st.appendChild(el('div', 'note', '沒有偵測到拍數或格式問題（仍請對照原圖看過一次）。'));
      }
    }
    function updateStatus(s) {
      const card = listEl.querySelector(`.rq-song[data-id="${s.id}"]`);
      if (!card) return;
      card.className = 'rq-song st-' + s.status;
      const b = card.querySelector('.rq-badge'); if (b) { b.className = 'rq-badge b-' + s.status; b.textContent = STATUS[s.status] + (s.status === 'running' ? ' ' + Math.round((s.frac || 0) * 100) + '%' : ''); }
      fillStatus(s, card.querySelector('.rq-status'));
      updateFooter(); updateDock(); persist();
    }
    function updateFooter() {
      const startable = songs.filter(s => editable(s) && s.status !== 'queued' && s.pages.length);
      const b = $('#btnRead');
      b.textContent = startable.length > 1 ? `開始辨識（${startable.length} 首）` : '開始辨識';
      b.disabled = !serviceOk || !startable.length;
      $('#btnReadCancel').disabled = !songs.some(s => s.status === 'running' || s.status === 'queued');
      $('#btnRqClear').disabled = !songs.some(s => s.status === 'done');
      const ed = songs.filter(editable);
      $('#btnRqOne').disabled = ed.length < 2; $('#btnRqEach').disabled = !ed.some(s => s.pages.length > 1);
      const nPages = songs.reduce((a, s) => a + s.pages.length, 0);
      $('#rqSummary').textContent = songs.length ? `${songs.length} 首、${nPages} 頁` : '';
    }
    function counts() {
      const c = { running: 0, queued: 0, done: 0, error: 0, pending: 0, cancelled: 0 };
      songs.forEach(s => { c[s.status]++; });
      return c;
    }
    function updateDock() {
      const c = counts();
      const active = c.running + c.queued;
      const show = !isOpen() && (active || c.done || c.error || c.pending);
      dock.style.display = show ? '' : 'none';
      if (!show) return;
      const run = songs.find(s => s.status === 'running');
      const parts = [];
      if (active) parts.push(`⏳ ${active} 首辨識中` + (run ? `（${Math.round((run.frac || 0) * 100)}%）` : ''));
      if (c.done) parts.push(`✅ ${c.done} 首完成`);
      if (c.error) parts.push(`⚠️ ${c.error} 首失敗`);
      if (c.pending && !active) parts.push(`📝 ${c.pending} 首待辨識`);
      $('#rqDockText').textContent = parts.join(' · ');
      const all = songs.filter(s => s.status !== 'pending' && s.status !== 'cancelled');
      const frac = all.length ? all.reduce((a, s) => a + (s.status === 'running' ? (s.frac || 0) : s.status === 'queued' ? 0 : 1), 0) / all.length : 0;
      $('#rqDockBar').style.width = Math.round(frac * 100) + '%';
      dock.classList.toggle('has-err', !!c.error);
    }

    /* ---------- editing ---------- */
    function movePage(dp, target, index) {
      const from = dp.song, p = dp.page;
      const fi = from.pages.indexOf(p); if (fi < 0) return;
      from.pages.splice(fi, 1);
      if (from === target && fi < index) index--;
      target.pages.splice(Math.max(0, Math.min(index, target.pages.length)), 0, p);
      if (!from.pages.length) songs.splice(songs.indexOf(from), 1);
      dragPage = null;
      render();
    }
    function splitAt(s, pi) {
      const ns = newSong(splitName(pageName(s.pages[pi])).base + '（拆出）');
      ns.pages = s.pages.splice(pi);
      songs.splice(songs.indexOf(s) + 1, 0, ns);
      render();
    }
    function mergeUp(s) {
      const i = songs.indexOf(s); if (i < 1) return;
      songs[i - 1].pages.push(...s.pages); songs.splice(i, 1); render();
    }
    function removeSong(s) {
      if (s.abort) s.abort.abort();
      s.pages.forEach(dropPage); songs.splice(songs.indexOf(s), 1); render();
    }
    $('#btnRqOne').addEventListener('click', () => {
      const ed = songs.filter(editable); if (ed.length < 2) return;
      const first = ed[0]; ed.slice(1).forEach(s => { first.pages.push(...s.pages); songs.splice(songs.indexOf(s), 1); });
      render();
    });
    $('#btnRqEach').addEventListener('click', () => {
      songs.filter(editable).forEach(s => {
        if (s.pages.length < 2) return;
        const rest = s.pages.splice(1).map(p => { const ns = newSong(splitName(pageName(p)).stem); ns.pages = [p]; ns.hint = s.hint; return ns; });
        songs.splice(songs.indexOf(s) + 1, 0, ...rest);
      });
      render();
    });
    $('#btnRqClear').addEventListener('click', () => { songs.filter(s => s.status === 'done').forEach(s => { s.pages.forEach(dropPage); songs.splice(songs.indexOf(s), 1); }); render(); });

    /* ---------- lightbox (check page order) ---------- */
    const lb = $('#rqLightbox');
    let lbSong = null, lbIdx = 0;
    function lightbox(s, i) { lbSong = s; lbIdx = i; lb.style.display = ''; showLb(); }
    function showLb() {
      const p = lbSong.pages[lbIdx]; if (!p) { lb.style.display = 'none'; return; }
      $('img', lb).src = p.url;
      $('.rq-lb-cap', lb).textContent = `${lbSong.title} — 第 ${lbIdx + 1} / ${lbSong.pages.length} 頁 · ${pageName(p)}`;
    }
    lb.addEventListener('click', e => {
      const a = e.target.dataset && e.target.dataset.lb;
      if (a === 'prev' && lbIdx > 0) { lbIdx--; showLb(); }
      else if (a === 'next' && lbIdx < lbSong.pages.length - 1) { lbIdx++; showLb(); }
      else if (!a || a === 'close') lb.style.display = 'none';
    });

    /* ---------- running ---------- */
    function start(list) {
      if (!serviceOk) { toast('讀圖服務無法使用'); return; }
      const noPics = list.filter(s => editable(s) && s.pages.length && s.pages.some(p => !p.file));
      if (noPics.length) toast(`《${noPics[0].title}》有頁面的圖片沒有保存在這個瀏覽器，請移除那幾頁後重新加入圖片`, 5000);
      list.filter(s => editable(s) && s.pages.length && !noPics.includes(s)).forEach(s => { s.status = 'queued'; s.error = s.errHint = ''; s.autoOpen = false; });
      // a single song started from the open dialog opens itself when done (the old one-shot flow)
      const queued = songs.filter(s => s.status === 'queued' || s.status === 'running');
      if (queued.length === 1 && isOpen()) queued[0].autoOpen = true;
      render(); pump();
    }
    function pump() {
      let running = songs.filter(s => s.status === 'running').length;
      for (const s of songs) {
        if (running >= concurrency()) break;
        if (s.status !== 'queued') continue;
        running++; run(s);
      }
    }
    async function run(s) {
      s.status = 'running'; s.frac = 0.02; s.msg = '上傳圖片…'; s.abort = new AbortController(); s.jobId = null; s.resultId = null;
      render();
      const g = $('#readHint').value.trim();
      const hint = [g, s.hint.trim(), s.pages.length > 1 ? `這 ${s.pages.length} 張圖是同一首歌，依序為第 1～${s.pages.length} 頁。` : ''].filter(Boolean).join('\n');
      await track(s, API.ocr(s.pages.map(p => p.file), {
        mode: $('#selReadMode').value, model: $('#selReadModel').value || undefined, hint, signal: s.abort.signal,
        onJob: id => { s.jobId = id; persistNow(); }, // from here on a reload resumes this job instead of losing it
      }, progressOf(s)));
    }
    /** a song that was running when the page was reloaded: keep polling its server job */
    async function resume(s) {
      s.status = 'running'; s.abort = new AbortController();
      render();
      await track(s, API.ocrResume(s.jobId, { signal: s.abort.signal }, progressOf(s)));
    }
    const progressOf = s => (m, f) => { if (s.status !== 'running') return; s.msg = m; s.frac = f; updateStatus(s); };
    async function track(s, promise) {
      try {
        const res = await promise;
        if (s.status !== 'running') return; // cancelled / removed meanwhile
        const text = String((res && res.text) || '').trim();
        if (!text) throw new Error('AI 沒有回傳任何樂譜內容');
        s.result = { text: text + '\n', model: res.model };
        s.resultId = res.result_id || null;
        if (res.library_id) s.savedId = res.library_id;
        s.info = analyse(s.result.text, res);
        if (s.info.title && !s.titleEdited) s.title = s.info.title;
        s.status = 'done';
        persistNow();
        if (o.autoSave()) await saveResult(s, true);
        if (s.autoOpen && isOpen()) openResult(s);
        else if (!isOpen()) toast(`📷《${s.title}》辨識完成` + (s.savedId ? '，已存進曲庫' : '') + (s.info.warnings + s.info.uncertain ? `，有 ${s.info.warnings + s.info.uncertain} 處要確認` : '') + '（點角落的小條開啟）', 4500);
      } catch (e) {
        if (s.status !== 'running') return;
        console.error(e);
        const aborted = (e && e.name === 'AbortError') || /已取消/.test(e && e.message);
        s.status = aborted ? 'cancelled' : 'error';
        s.error = aborted ? '' : (e && e.message ? e.message : String(e)) + (e && e.code === 'rate_limited' ? '（請求太頻繁，請稍後再試）' : '');
        s.errHint = (e && e.hint) || '';
        if (!aborted && !isOpen()) toast(`⚠️《${s.title}》辨識失敗：${s.error}`, 5000);
      } finally {
        s.abort = null;
        if (songs.includes(s)) render(); else updateDock();
        persistNow();
        pump();
      }
    }
    function analyse(text, res) {
      let song = null;
      try { song = global.MstParser.parse(text); } catch (e) { return { notes: 0, warnings: 1, uncertain: 0, emptyPages: [], retried: res.retried || 0 }; }
      const per = Array.isArray(res.per_image) ? res.per_image : [];
      return {
        title: song.meta && song.meta.title || '', key: song.key && song.key.name || '',
        notes: song.notesCount || 0,
        warnings: (song.warnings || []).length,
        uncertain: (song.issues || []).filter(x => x.kind === 'uncertain').length,
        emptyPages: per.filter(p => p && p.chars === 0).map(p => p.index),
        retried: res.retried || 0,
        fixError: res.fix_error || '',
      };
    }
    function cancel(s) {
      if (s.abort) s.abort.abort();
      s.status = 'cancelled'; s.error = ''; render(); pump();
    }
    $('#btnRead').addEventListener('click', () => start(songs.slice()));
    $('#btnReadCancel').addEventListener('click', () => songs.filter(s => s.status === 'running' || s.status === 'queued').forEach(cancel));

    /* ---------- results ---------- */
    async function images(s) {
      if (s.dataUrls) return s.dataUrls;
      if (s.pages.some(p => !p.file) && s.resultId && API.ocrResults) { // pictures not kept in this browser: the server's copy
        try { const r = await API.ocrResults.get(s.resultId); if (r && r.image_urls && r.image_urls.length) return (s.dataUrls = r.image_urls); } catch (e) { console.warn(e); }
      }
      s.dataUrls = (await Promise.all(s.pages.filter(p => p.file).map(p => fileToDataUrl(p.file)))).filter(Boolean);
      return s.dataUrls;
    }
    async function openResult(s) {
      await o.openResult({ text: s.result.text, images: await images(s), model: s.result.model, append: $('#selReadInto').value === 'append', libId: s.savedId || null });
      s.opened = true;
      closeModal(); render();
    }
    async function saveResult(s, quiet) {
      if (s.savedId) { if (!quiet) toast('這首已經存在曲庫了'); return; }
      if (s.resultId && API.ocrResults) {
        // the server already keeps this result with the original page images: save that copy (idempotent → never twice)
        try {
          const r = await API.ocrResults.save(s.resultId);
          s.savedId = r.id;
          toast(`已存到曲庫：${r.title || s.title}`);
          updateStatus(s); persistNow(); refreshRecent();
          return;
        } catch (e) { if (e.status !== 404) { toast('存進曲庫失敗：' + (e.message || e)); updateStatus(s); return; } }
      }
      const rec = { title: s.info.title || s.title || '未命名', key: s.info.key, mst: s.result.text };
      const imgs = await images(s); const bytes = imgs.reduce((a, u) => a + u.length, 0);
      if (imgs.length && bytes < 900000) rec.images = imgs;
      try {
        const r = await API.library.save(null, rec);
        s.savedId = r.id;
        toast(`已存到曲庫：${rec.title}`);
      } catch (e) { toast('存進曲庫失敗：' + (e.message || e)); }
      updateStatus(s); persistNow();
    }

    /* ---------- 最近的讀圖結果 (kept by the server in <paths.cache>/ocr-results, see mst/ocr_results.py) ---------- */
    const recent = $('#rqRecent'), recentList = $('#rqRecentList');
    async function refreshRecent() {
      if (!recent || !recent.open) return;
      recentList.innerHTML = '';
      recentList.appendChild(el('div', 'note', '載入中…'));
      let items;
      try { items = await API.ocrResults.list(20); }
      catch (e) { recentList.innerHTML = ''; recentList.appendChild(el('div', 'note', '無法讀取：' + (e.message || e))); return; }
      recentList.innerHTML = '';
      if (!items.length) { recentList.appendChild(el('div', 'note', '還沒有讀圖結果。')); return; }
      items.forEach(m => {
        const row = el('div', 'lib-item rq-recent-item');
        const t = el('div', 't');
        const b = el('b', null, m.title || (m.image_names && m.image_names[0]) || m.id);
        const sm = el('small', null, [new Date(m.createdAt).toLocaleString(), m.key ? 'Key ' + m.key : '', `${m.notes || 0} 個音符`, `${(m.images || []).length} 頁`, m.model || ''].filter(Boolean).join(' · '));
        t.appendChild(b); t.appendChild(sm);
        row.appendChild(t);
        row.appendChild(btn('開啟', '開到編輯器（取代目前內容），切到驗證模式', async () => {
          try {
            const r = await API.ocrResults.get(m.id);
            await o.openResult({ text: r.text, images: r.image_urls || [], model: r.model, append: $('#selReadInto').value === 'append', libId: r.library_id || null });
            closeModal();
          } catch (e) { toast('無法開啟：' + (e.message || e)); }
        }, 'primary'));
        const sv = btn(m.library_id ? '✓ 已存曲庫' : '存進曲庫', '存成曲庫裡的一首（含原稿圖片），未人工確認', async () => {
          try { const r = await API.ocrResults.save(m.id); sv.textContent = '✓ 已存曲庫'; toast((r.created ? '已存到曲庫：' : '曲庫裡已經有這首：') + (r.title || m.title)); }
          catch (e) { toast('存進曲庫失敗：' + (e.message || e)); }
        });
        row.appendChild(sv);
        recentList.appendChild(row);
      });
    }
    if (recent) recent.addEventListener('toggle', refreshRecent);

    /* ---------- open / minimize ---------- */
    function open(files) {
      if (files && files.length) addFiles(files);
      modal.classList.add('open');
      render(); checkService();
      API.hasBackend().then(b => { if (recent) recent.style.display = b && API.ocrResults ? '' : 'none'; refreshRecent(); }).catch(() => { });
    }
    function closeModal() { modal.classList.remove('open'); updateDock(); }
    // the dialog never cancels work: ×, the backdrop and 「縮小」 all just hide it; the dock in the corner brings it back
    new MutationObserver(() => updateDock()).observe(modal, { attributes: true, attributeFilter: ['class'] });
    $('#btnRqMin').addEventListener('click', closeModal);
    dock.addEventListener('click', () => open());
    // finished / failed / running-on-the-server songs survive a reload (persisted); only an upload in flight would be lost
    window.addEventListener('beforeunload', e => { persistNow(); if (songs.some(s => s.status === 'running' && !s.jobId)) { e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('pagehide', () => { persistNow(); });

    const drop = $('#dropZone');
    drop.addEventListener('click', () => $('#fileImages').click());
    drop.addEventListener('dragover', e => { if (dragPage) return; e.preventDefault(); e.stopPropagation(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { if (dragPage) return; e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); addFiles(e.dataTransfer.files, $('#chkRqOneSong').checked); });
    $('#fileImages').addEventListener('change', e => { addFiles(e.target.files, $('#chkRqOneSong').checked); e.target.value = ''; });
    // files dropped anywhere on the open dialog go into the queue too
    modal.addEventListener('dragover', e => { if (!dragPage && e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
    modal.addEventListener('drop', e => { if (dragPage || !e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); addFiles(e.dataTransfer.files, $('#chkRqOneSong').checked); });

    // if restoring fails, persistence stays off for this page (never overwrite a stored queue we could not read)
    const ready = restore().catch(e => console.warn('read queue: restore failed, not persisting this session', e));
    return { open, addFiles, songs, ready, persistNow };
  }

  function fileToDataUrl(f) {
    return new Promise(res => {
      const img = new Image(); const url = URL.createObjectURL(f);
      img.onload = () => { const max = 1600; const sc = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.82)); };
      img.onerror = () => res(null); img.src = url;
    }).catch(() => null);
  }

  global.MstReadQueue = { groupFiles, splitName, serializeQueue, restoreQueue, QUEUE_V, init };
})(typeof window !== 'undefined' ? window : globalThis);
