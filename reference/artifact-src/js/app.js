/* Mustisheet app shell */
(function () {
  'use strict';
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const T = window.MstTheory, P = window.MstParser, R = window.MstRender, S = window.MstSvg;
  const PT = window.MstPatterns, A = window.MstAudio, PR = window.MstPractice, SB = window.MstSubst;
  const PRISTINE_HTML = '<!DOCTYPE html>\n' + document.documentElement.outerHTML; // before any dynamic changes
  const STANDALONE = !!document.querySelector('meta[name="mustisheet-standalone"]');
  const EMBED = document.getElementById('mst-embedded');

  const state = { text: '', song: null, view: 'staff', key: '', capo: 0, chordStyle: 'name', fingerStyle: 'diagram', fingers: false, lyrics: true, zoom: 'fit', density: 'auto', chartStyle: 'beats', capoMode: 'shape', jianpuDo: 'movable', pages: [], dirtyApply: null, libId: null, practice: false, pattern: '', patternOnScore: true, substUndo: [], mode: 'edit', sourceImages: [] };
  const el = {
    editor: $('#editor'), pages: $('#pages'), warnings: $('#warnings'), status: $('#status'), info: $('#editorInfo'),
    selKey: $('#selKey'), selCapo: $('#selCapo'), selChordStyle: $('#selChordStyle'), selZoom: $('#selZoom'),
    selFinger: $('#selFinger'), optFingers: $('#optFingers'), optLyrics: $('#optLyrics'),
    practiceBar: $('#practiceBar'), btnPlay: $('#btnPlay'), inpBpm: $('#inpBpm'), rngBpm: $('#rngBpm'), selLoopSec: $('#selLoopSec'), selPattern: $('#selPattern'), inpPatternCustom: $('#inpPatternCustom'), practiceNote: $('#practiceNote'),
    main: $('#main'), panePreview: $('#panePreview'), paneEditor: $('#paneEditor'),
  };

  /* ---------- helpers ---------- */
  let toastT = null;
  function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 2600); }
  function openModal(id) { $(id).classList.add('open'); }
  function closeModal(id) { $(id).classList.remove('open'); }
  $$('.modal-bg').forEach(m => { m.addEventListener('click', e => { if (e.target === m) m.classList.remove('open'); }); $$('[data-close]', m).forEach(b => b.addEventListener('click', () => m.classList.remove('open'))); });
  $$('.menu').forEach(m => {
    m.querySelector(':scope > .btn').addEventListener('click', e => { e.stopPropagation(); $$('.menu').forEach(o => { if (o !== m) o.classList.remove('open'); }); m.classList.toggle('open'); });
  });
  document.addEventListener('click', () => $$('.menu').forEach(o => o.classList.remove('open')));
  function safeName(s) { return (s || 'mustisheet').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'mustisheet'; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }

  /* ---------- key / capo selects ---------- */
  const KEYS_MAJ = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const KEYS_MIN = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];
  function fillKeySelect() {
    const minor = state.song && state.song.key.mode === 'minor';
    const keys = minor ? KEYS_MIN : KEYS_MAJ;
    const orig = state.song ? state.song.key.name : 'C';
    const cur = state.key;
    el.selKey.innerHTML = '';
    const o0 = document.createElement('option'); o0.value = ''; o0.textContent = `原調 (${T.prettyChordName(orig)})`; el.selKey.appendChild(o0);
    keys.forEach(k => { const o = document.createElement('option'); o.value = k; o.textContent = T.prettyChordName(k); el.selKey.appendChild(o); });
    el.selKey.value = keys.includes(cur) ? cur : '';
  }
  (function fillCapo() { for (let i = 0; i <= 9; i++) { const o = document.createElement('option'); o.value = i; o.textContent = i === 0 ? '無' : String(i); el.selCapo.appendChild(o); } })();

  /* ---------- parse + render ---------- */
  let renderTimer = null;
  function scheduleRender(delay) { clearTimeout(renderTimer); renderTimer = setTimeout(renderNow, delay === undefined ? 350 : delay); }
  function renderNow() {
    state.text = el.editor.value;
    lsSet('mst.draft', state.text);
    let song;
    try { song = P.parse(state.text); } catch (e) { console.error(e); showWarnings([{ line: 0, msg: '解析失敗：' + e.message }]); return; }
    state.song = song;
    fillKeySelect();
    showWarnings(song.warnings);
    el.info.textContent = song.meta.title ? `· ${song.meta.title}` : '';
    updateViewAvailability(song);
    const pat = (state.view === 'chords' || state.view === 'arp') ? viewPattern() : (state.practice && state.patternOnScore ? currentPattern() : null);
    const opts = { view: state.view, key: state.key || null, capo: state.capo, capoMode: state.capoMode, chordStyle: state.chordStyle, diagrams: state.fingerStyle === 'diagram', digits: state.fingerStyle === 'digits', fingers: state.fingers, showLyrics: state.lyrics, pattern: pat, staffScale: state.density, chartStyle: state.chartStyle, jianpuDo: state.jianpuDo };
    let pages;
    try { pages = R.render(song, opts); } catch (e) { console.error(e); el.status.textContent = '渲染錯誤：' + e.message; return; }
    state.pages = pages;
    el.pages.innerHTML = '';
    pages.forEach(p => el.pages.appendChild(p));
    applyZoom();
    el.status.textContent = `${pages.length} 頁 · ${song.notesCount} 音符` + (song.warnings.length ? ` · ${song.warnings.length} 個提醒` : '');
    if (state.practice) { fillLoopSections(); if (PR.player.running) restartPlayback(true); }
    if (window.MstEdit) { window.MstEdit.attach(pages, song, state.mode); if (state.mode === 'verify') fillVerifyList(); }
    updateGutter(); markCaretLine();
  }
  /* ---------- modes ---------- */
  function setMode(mode) {
    if (!['edit', 'verify', 'practice'].includes(mode)) mode = 'edit';
    const prev = state.mode; state.mode = mode;
    $$('#modeSeg button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    document.body.classList.remove('mode-edit', 'mode-verify', 'mode-practice'); document.body.classList.add('mode-' + mode);
    el.editor.readOnly = mode === 'practice';
    el.editor.title = mode === 'practice' ? '練習模式：頁面已鎖定，回到「編輯」才能改' : '';
    if (mode === 'practice' && !state.practice) togglePractice(true);
    else if (mode !== 'practice' && state.practice) togglePractice(false);
    else renderNow();
    if (mode === 'verify') { fillVerifyList(); if (window.innerWidth <= 860) showMobile('editor'); }
    if (prev !== mode && window.MstEdit) window.MstEdit.clearSel();
  }
  $$('#modeSeg button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  function fillVerifyList() {
    const list = $('#verifyList'), cnt = $('#verifyCount');
    list.innerHTML = '';
    if (!state.song || !window.MstEdit) return;
    const issues = window.MstEdit.computeIssues();
    cnt.textContent = issues.length ? `還有 ${issues.length} 項` : '';
    if (!issues.length) { const d = document.createElement('div'); d.className = 'vdone'; d.textContent = '✓ 沒有待確認的項目，這份譜檢查完畢。'; list.appendChild(d); }
    issues.forEach(is => {
      const d = document.createElement('div'); d.className = 'vitem';
      const tag = document.createElement('span'); tag.className = 'tag' + (is.kind === 'warning' ? ' warn' : is.kind === 'check' ? ' check' : ''); tag.textContent = is.kind === 'warning' ? '格式' : is.kind === 'check' ? '檢查' : '不確定';
      const ln = document.createElement('span'); ln.className = 'ln'; ln.textContent = `第 ${is.ln + 1} 行`;
      const tx = document.createElement('span'); tx.textContent = is.text;
      const act = document.createElement('span'); act.className = 'act';
      if (is.kind === 'uncertain') { const ok = document.createElement('button'); ok.className = 'btn small'; ok.textContent = '✓ 正確'; ok.title = '移除這個標記'; ok.addEventListener('click', e => { e.stopPropagation(); window.MstEdit.resolveIssue(is); }); act.appendChild(ok); }
      const fx = document.createElement('button'); fx.className = 'btn small ghost'; fx.textContent = '去修正'; fx.addEventListener('click', e => { e.stopPropagation(); setMode('edit'); window.MstEdit.selectText(is.ln, 0); el.editor.focus(); revealLine(is.ln); });
      act.appendChild(fx);
      d.appendChild(tag); d.appendChild(ln); d.appendChild(tx); d.appendChild(act);
      d.addEventListener('click', () => { revealLine(is.ln); });
      list.appendChild(d);
    });
    const imgs = $('#verifyImgs'), il = $('#verifyImgList');
    imgs.style.display = state.sourceImages.length ? '' : 'none';
    il.innerHTML = '';
    state.sourceImages.forEach(src => { const im = document.createElement('img'); im.src = src; im.addEventListener('click', () => im.classList.toggle('big')); il.appendChild(im); });
  }
  /** scroll the preview to the first measure that belongs to text line ln and flash it */
  function revealLine(ln) {
    if (!state.song) return;
    let target = null;
    state.song.sections.forEach(sec => sec.lines.forEach(line => {
      if (target) return;
      if (line.type === 'melody' && (line.src === ln || line.lyrics.some(v => v.src === ln))) target = line.measures.find(m => m._box) || null;
    }));
    if (!target || !target._box) return;
    const b = target._box, svg = state.pages[b.page]; if (!svg) return;
    const scale = parseFloat((el.pages.style.transform.match(/scale\(([\d.]+)\)/) || [0, 1])[1]) || 1;
    const pane = el.panePreview;
    const top = svg.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop + b.top * scale;
    pane.scrollTo({ top: Math.max(0, top - 80), behavior: 'smooth' });
    svg.querySelectorAll('.flash').forEach(e => e.remove());
    const r = S.el('rect', { x: b.x0, y: b.top, width: b.x1 - b.x0, height: b.bottom - b.top, fill: 'rgba(26,111,214,.18)', rx: 3, class: 'flash', 'pointer-events': 'none' }, svg);
    setTimeout(() => r.remove(), 1600);
    if (window.innerWidth <= 860) showMobile('preview');
  }
  /* ---------- editor: line numbers + caret ↔ score ---------- */
  function updateGutter() {
    const g = $('#gutter'); if (!g) return;
    const n = el.editor.value.split('\n').length;
    const cur = caretLine();
    let html = '';
    for (let i = 1; i <= n; i++) html += (i === cur + 1 ? '<span class="cur">' + i + '</span>' : i) + '\n';
    g.innerHTML = html;
    g.scrollTop = el.editor.scrollTop;
  }
  function caretLine() { const v = el.editor.value.slice(0, el.editor.selectionStart); return (v.match(/\n/g) || []).length; }
  let caretMarks = [];
  function markCaretLine() {
    caretMarks.forEach(e => e.remove()); caretMarks = [];
    if (!state.song || state.mode === 'practice' || document.activeElement !== el.editor) return;
    const ln = caretLine();
    state.song.sections.forEach(sec => sec.lines.forEach(line => {
      if (line.type !== 'melody' || !(line.src === ln || line.lyrics.some(v => v.src === ln))) return;
      line.measures.forEach(m => { if (!m._box) return; const b = m._box, svg = state.pages[b.page]; if (!svg) return; caretMarks.push(S.el('rect', { x: b.x0, y: b.top, width: b.x1 - b.x0, height: b.bottom - b.top, fill: 'none', stroke: 'rgba(26,111,214,.45)', 'stroke-dasharray': '4,3', rx: 3, 'pointer-events': 'none' }, svg)); });
    }));
  }
  el.editor.addEventListener('scroll', () => { $('#gutter').scrollTop = el.editor.scrollTop; });
  ['click', 'keyup', 'focus'].forEach(ev => el.editor.addEventListener(ev, () => { updateGutter(); markCaretLine(); }));
  el.editor.addEventListener('blur', () => setTimeout(() => { caretMarks.forEach(e => e.remove()); caretMarks = []; }, 150));
  /** which views the song has enough information for */
  function songInfo(song) {
    let melody = false, chords = false;
    song.sections.forEach(sec => sec.lines.forEach(line => {
      if (line.type === 'melody') { line.measures.forEach(m => { if (m.notes.some(n => !n.implicit && n.kind !== 'rest')) melody = true; if (m.chords.length) chords = true; }); }
      else if (line.type === 'chordlyric') { if (line.segments.some(sg => sg.chord)) chords = true; }
    }));
    return { melody, chords };
  }
  function updateViewAvailability(song) {
    const info = songInfo(song);
    const ok = { staff: info.melody, jianpu: info.melody, piano: info.chords, chords: true, arp: info.chords };
    $$('#viewSeg button').forEach(b => { const v = b.dataset.view; b.disabled = !ok[v]; b.title = ok[v] ? '' : (v === 'piano' || v === 'arp' ? '這份譜沒有和弦資訊' : '這份譜沒有旋律資訊（只有和弦與歌詞）'); });
    if (!ok[state.view]) { const first = ['staff', 'piano', 'jianpu', 'chords', 'arp'].find(v => ok[v]); setView(first); }
  }
  function setView(v) { $$('#viewSeg button').forEach(x => x.classList.toggle('active', x.dataset.view === v)); state.view = v; updateOptVisibility(); fillViewPatternSelect(); }
  function showWarnings(ws) {
    el.warnings.innerHTML = '';
    ws.forEach(w => {
      const d = document.createElement('div');
      const ln = document.createElement('span'); ln.className = 'ln'; ln.textContent = w.line ? `第 ${w.line} 行` : '';
      d.appendChild(ln); d.appendChild(document.createTextNode(w.msg));
      d.addEventListener('click', () => gotoLine(w.line));
      el.warnings.appendChild(d);
    });
  }
  function gotoLine(n) {
    if (!n) return;
    const lines = el.editor.value.split('\n');
    let pos = 0; for (let i = 0; i < n - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    el.editor.focus(); el.editor.setSelectionRange(pos, pos + (lines[n - 1] || '').length);
    const lh = 20; el.editor.scrollTop = Math.max(0, (n - 4) * lh);
    if (window.innerWidth <= 860) showMobile('editor');
  }
  function applyZoom() {
    const z = state.zoom;
    const paneW = el.panePreview.clientWidth;
    const avail = paneW - (window.innerWidth <= 860 ? 16 : 36);
    const scale = z === 'fit' ? Math.min(1.4, avail / R.PAGE.w) : parseFloat(z);
    el.pages.style.transformOrigin = 'top left';
    el.pages.style.transform = `scale(${scale})`;
    el.pages.style.width = R.PAGE.w + 'px';
    const h = el.pages.scrollHeight;
    el.pages.style.marginBottom = `${Math.round((scale - 1) * h)}px`;
    el.pages.style.marginLeft = `${Math.max(0, Math.round((avail - R.PAGE.w * scale) / 2))}px`;
  }
  window.addEventListener('resize', () => applyZoom());

  el.editor.addEventListener('input', () => scheduleRender());
  el.editor.addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); const s = el.editor.selectionStart; el.editor.setRangeText('  ', s, el.editor.selectionEnd, 'end'); scheduleRender(); }
  });

  /* ---------- controls ---------- */
  $$('#viewSeg button').forEach(b => b.addEventListener('click', () => { if (b.disabled) return; setView(b.dataset.view); renderNow(); }));
  function updateOptVisibility() {
    const chords = state.view === 'chords';
    $('#optDiagramsWrap').style.display = chords ? '' : 'none';
    $('#optFingersWrap').style.display = chords && state.fingerStyle === 'diagram' ? '' : 'none';
    $('#optDensityWrap').style.display = (state.view === 'staff' || state.view === 'piano') ? '' : 'none';
    $('#optChartWrap').style.display = chords ? '' : 'none';
  }
  // 簡譜 digits are scale degrees of the key shown (1=do … 5=sol … 7=ti); they never change with transposition or capo.
  try { localStorage.removeItem('mst.jianpuDo'); localStorage.removeItem('mst.hintJianpuDo'); } catch (e) {}
  function hintJianpuDo() {}
  el.selKey.addEventListener('change', () => { state.key = el.selKey.value; renderNow(); hintJianpuDo(); });
  $('#btnKeyUp').addEventListener('click', () => shiftKey(1));
  $('#btnKeyDown').addEventListener('click', () => shiftKey(-1));
  function shiftKey(n) {
    if (!state.song) return;
    const cur = state.key ? T.parseKey(state.key) : state.song.key;
    const nk = T.transposeKey(cur, n);
    state.key = nk.name === state.song.key.name ? '' : nk.name;
    fillKeySelect(); renderNow(); hintJianpuDo();
  }
  el.selCapo.addEventListener('change', () => { state.capo = +el.selCapo.value; renderNow(); hintJianpuDo(); });
  el.selChordStyle.addEventListener('change', () => { state.chordStyle = el.selChordStyle.value; renderNow(); });
  el.selFinger.addEventListener('change', () => { state.fingerStyle = el.selFinger.value; updateOptVisibility(); renderNow(); });
  el.optFingers.addEventListener('change', () => { state.fingers = el.optFingers.checked; renderNow(); });
  el.optLyrics.addEventListener('change', () => { state.lyrics = el.optLyrics.checked; renderNow(); });
  el.selZoom.addEventListener('change', () => { state.zoom = el.selZoom.value; applyZoom(); });
  $('#selDensity').addEventListener('change', e => { state.density = e.target.value; renderNow(); });
  $('#selChart').addEventListener('change', e => { state.chartStyle = e.target.value; renderNow(); });
  $('#selCapoMode').addEventListener('change', e => { state.capoMode = e.target.value; renderNow(); });
  /** the key the music actually sounds in (capo in 升音高 mode raises it) */
  function soundKeyName() { const written = state.key || (state.song ? state.song.key.name : 'C'); return state.capo && state.capoMode === 'raise' ? T.transposeKey(T.parseKey(written), state.capo).name : written; }
  $('#btnApplyKey').addEventListener('click', () => {
    if (!state.song) return;
    const semis = state.key ? T.keyDistance(state.song.key, T.parseKey(state.key)) : 0;
    const capo = state.capo;
    let total = semis - capo; // write chords as played shapes when capo is set
    if (!semis && !capo) { toast('目前沒有移調或 Capo，文字不需要變更'); return; }
    state.dirtyApply = el.editor.value;
    let txt = P.transposeText(el.editor.value, semis);
    if (capo) {
      // keep sounding key in header, write capo + shape chords
      txt = P.transposeText(txt, -capo);
      const target = state.key ? T.parseKey(state.key) : state.song.key;
      txt = txt.replace(/^(\s*key\s*:\s*)(\S+)/m, `$1${target.name}`);
      txt = /^capo\s*:/m.test(txt) ? txt.replace(/^capo\s*:.*$/m, `capo: ${capo}`) : txt.replace(/^(\s*key\s*:.*)$/m, `$1\ncapo: ${capo}`);
      toast(`已寫入：key ${T.prettyChordName(target.name)}、capo ${capo}、和弦改為按法`);
    } else toast('已把移調寫進文字');
    el.editor.value = txt;
    state.key = ''; state.capo = 0; el.selCapo.value = '0';
    $('#btnUndoApply').style.display = '';
    renderNow();
  });
  $('#btnUndoApply').addEventListener('click', () => { if (state.dirtyApply != null) { el.editor.value = state.dirtyApply; state.dirtyApply = null; $('#btnUndoApply').style.display = 'none'; renderNow(); } });

  /* ---------- import menu ---------- */
  $('#menuImport').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'example') loadExample(b.dataset.id);
    else if (act === 'builtin') builtinList().then(list => { const it = list.find(x => x.id === b.dataset.id); if (it) openBuiltin(it); });
    else if (act === 'new') { el.editor.value = 'title: 新歌\nkey: C\ntime: 4/4\ntempo: 80\n\n[Verse]\n| [C] 1 2 3 4 | [G] 5 - - 0 |\nw: 一二三四 五\n'; state.libId = null; renderNow(); }
    else if (act === 'open-file') $('#fileOpen').click();
    else if (act === 'read-image') openImport();
  });
  function loadExample(id) {
    const ex = window.MST_EXAMPLES && window.MST_EXAMPLES[id];
    if (!ex) { toast('找不到範例'); return; }
    openSongText(ex.text, ex.view || 'staff');
  }
  function openSongText(text, view) {
    el.editor.value = text; state.libId = null; state.key = ''; state.capo = 0; el.selCapo.value = '0'; fillKeySelect(); state.sourceImages = [];
    if (state.mode === 'practice') setMode('edit');
    if (view) setView(view);
    renderNow();
    if (window.innerWidth <= 860) showMobile('preview');
  }
  /* built-in songs: examples/index.json (published next to the app; not available in a standalone file) */
  let _builtin = null;
  async function builtinList() {
    if (_builtin) return _builtin;
    if (STANDALONE) return (_builtin = []);
    try { const r = await fetch('examples/index.json'); _builtin = r.ok ? await r.json() : []; } catch (e) { _builtin = []; }
    return _builtin;
  }
  async function openBuiltin(item) {
    try {
      const r = await fetch(item.file); if (!r.ok) throw new Error(r.status);
      openSongText((await r.text()).trim() + '\n', item.view || 'staff');
      toast('已開啟 ' + item.title);
    } catch (e) { toast('無法載入 ' + item.title); }
  }
  async function fillExampleMenu() {
    const list = await builtinList(); if (!list.length) return;
    const menu = $('#exampleMenu'); menu.innerHTML = '';
    list.forEach(it => { const b = document.createElement('button'); b.dataset.act = 'builtin'; b.dataset.id = it.id; b.textContent = `${it.title}${it.subtitle ? '（' + it.subtitle + '）' : ''} · ${T.prettyChordName(it.key || '')}`; menu.appendChild(b); });
  }
  $('#fileOpen').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    const txt = await f.text();
    loadTextFile(txt, f.name);
    e.target.value = '';
  });
  function loadTextFile(txt, name) {
    let mst = txt;
    if (/<html/i.test(txt)) {
      const m = new RegExp(reEsc(EMB_OPEN) + '([\\s\\S]*?)' + reEsc(SCRIPT_END)).exec(txt);
      if (!m) { toast('這個 HTML 裡沒有 Mustisheet 資料'); return; }
      mst = m[1].replace(/<\\\//g, '</');
    }
    el.editor.value = mst.trim() + '\n'; state.libId = null; renderNow();
    toast('已開啟 ' + name);
  }
  // drag & drop onto the editor / preview
  ['dragover', 'drop'].forEach(ev => document.addEventListener(ev, e => {
    if (ev === 'dragover') { e.preventDefault(); return; }
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length) return;
    if (files.every(f => /^image\//.test(f.type))) { openImport(files); return; }
    files[0].text().then(t => loadTextFile(t, files[0].name));
  }));

  /* ---------- reader (image → mst) ---------- */
  let readFiles = [], readAbort = null;
  async function openImport(files) {
    openModal('#mImport');
    readFiles = files || [];
    renderThumbs();
    const note = $('#readerStatusNote');
    note.textContent = '檢查此頁面能否呼叫 Claude…';
    const ok = await window.MstReader.available();
    if (ok) { note.textContent = '✅ 可以在這個頁面直接讀圖（第一次會請你同意使用 Claude；用的是你自己的帳號）。'; }
    else { note.innerHTML = '⚠️ 此環境無法直接呼叫 Claude 讀圖。替代作法：把圖片貼到 claude.ai 的聊天，請 Claude「轉成 Mustisheet」，再把結果貼回左邊編輯器。'; }
    $('#btnRead').disabled = !ok || !readFiles.length;
  }
  function renderThumbs() {
    const t = $('#thumbs'); t.innerHTML = '';
    readFiles.forEach(f => { const img = document.createElement('img'); img.src = URL.createObjectURL(f); img.title = f.name; t.appendChild(img); });
    $('#btnRead').disabled = !readFiles.length || $('#btnRead').dataset.busy === '1';
  }
  const drop = $('#dropZone');
  drop.addEventListener('click', () => $('#fileImages').click());
  drop.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); readFiles = Array.from(e.dataTransfer.files).filter(f => /^image\//.test(f.type)); renderThumbs(); });
  $('#fileImages').addEventListener('change', e => { readFiles = Array.from(e.target.files); renderThumbs(); e.target.value = ''; });
  document.addEventListener('paste', e => {
    const items = Array.from(e.clipboardData && e.clipboardData.items || []).filter(i => i.type.startsWith('image/'));
    if (!items.length) return;
    if (document.activeElement === el.editor) return;
    readFiles = items.map(i => i.getAsFile()).filter(Boolean);
    openImport(readFiles);
  });
  $('#btnRead').addEventListener('click', async () => {
    if (!readFiles.length) return;
    const btn = $('#btnRead'); btn.disabled = true; btn.dataset.busy = '1'; $('#btnReadCancel').disabled = false;
    readAbort = new AbortController();
    const prog = $('#readProg'), msg = $('#readMsg');
    try {
      const mst = await window.MstReader.readImages(readFiles, {
        mode: $('#selReadMode').value, model: $('#selReadModel').value, effort: 'medium', onModel: (m) => { const n = $('#readerStatusNote'); if (n) n.textContent = '實際使用模型：' + m; }, spec: window.MST_SPEC_PROMPT || window.MST_SPEC || '', hint: $('#readHint').value.trim(), signal: readAbort.signal,
        onProgress: (m, f) => { msg.textContent = m; prog.style.width = Math.round(f * 100) + '%'; },
      });
      const append = $('#selReadInto').value === 'append' && el.editor.value.trim();
      if (append) el.editor.value = el.editor.value.replace(/\s+$/, '') + '\n\n' + mst;
      else el.editor.value = mst;
      state.libId = null;
      const urls = await Promise.all(readFiles.map(fileToDataUrl));
      state.sourceImages = append ? state.sourceImages.concat(urls) : urls;
      renderNow();
      closeModal('#mImport');
      const nIss = (state.song.issues || []).length + state.song.warnings.length;
      toast(`辨識完成：${state.song.notesCount} 個音符` + (nIss ? `，${nIss} 個地方請在「驗證」確認` : ''), 4000);
      setMode('verify');
    } catch (e) {
      console.error(e);
      msg.textContent = '失敗：' + (e && e.message ? e.message : e) + (e && e.code === 'rate_limited' ? '（請稍後再試）' : '');
    } finally { btn.disabled = false; btn.dataset.busy = '0'; $('#btnReadCancel').disabled = true; readAbort = null; }
  });
  $('#btnReadCancel').addEventListener('click', () => { if (readAbort) readAbort.abort(); });
  function fileToDataUrl(f) {
    return new Promise(res => {
      const img = new Image(); const url = URL.createObjectURL(f);
      img.onload = () => { const max = 1600; const sc = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.82)); };
      img.onerror = () => res(null); img.src = url;
    }).then(u => u).catch(() => null);
  }
  $('#btnVerifyRecheck').addEventListener('click', () => renderNow());

  /* ---------- export ---------- */
  let _downloads = null, _dlProbed = false;
  async function getDownloads() {
    if (_dlProbed) return _downloads; _dlProbed = true;
    try { if (window.claude && window.claude.use) _downloads = await Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(() => r(null), 8000))]); } catch (e) { _downloads = null; }
    return _downloads;
  }
  async function saveBlob(blob, filename, previewUrl) {
    const dl = await getDownloads();
    if (dl) { try { await dl.save({ filename, data: blob }); toast('已下載 ' + filename); return true; } catch (e) { console.warn(e); } }
    // plain browser (standalone file) → anchor download
    try {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      if (STANDALONE || !window.claude) { toast('已下載 ' + filename); return true; }
    } catch (e) { }
    // fallback: show preview to save manually
    $('#exportTitle').textContent = filename;
    $('#exportNote').textContent = '這個環境不能直接下載。圖片可以右鍵／長按「另存圖片」；文字可以全選複製。';
    const body = $('#exportBody'); body.innerHTML = '';
    if (blob.type.startsWith('image/')) { const img = document.createElement('img'); img.src = previewUrl || URL.createObjectURL(blob); body.appendChild(img); }
    else { const ta = document.createElement('textarea'); ta.style.width = '100%'; ta.style.height = '50vh'; ta.value = await blob.text(); body.appendChild(ta); }
    openModal('#mExport');
    return false;
  }
  function pageCanvas(svg, scale) { return S.rasterize(svg, scale, '#fff'); }
  function canvasToBlob(c) { return new Promise(r => c.toBlob(r, 'image/png')); }
  async function exportPngPages() {
    if (!state.pages.length) return;
    const base = safeName(state.song.meta.title) + (state.key ? '_' + state.key : '') + '_' + state.view;
    for (let i = 0; i < state.pages.length; i++) {
      const c = pageCanvas(state.pages[i], 3);
      const blob = await canvasToBlob(c);
      const ok = await saveBlob(blob, `${base}${state.pages.length > 1 ? '_p' + (i + 1) : ''}.png`, c.toDataURL('image/png'));
      if (!ok) break;
    }
  }
  async function exportPngLong() {
    if (!state.pages.length) return;
    const scale = 3;
    const cs = state.pages.map(p => pageCanvas(p, scale));
    const out = document.createElement('canvas'); out.width = cs[0].width; out.height = cs.reduce((a, c) => a + c.height, 0);
    const ctx = out.getContext('2d'); let y = 0; cs.forEach(c => { ctx.drawImage(c, 0, y); y += c.height; });
    const blob = await canvasToBlob(out);
    await saveBlob(blob, safeName(state.song.meta.title) + '_' + state.view + '_long.png', out.toDataURL('image/png'));
  }
  // tag strings are assembled at runtime so that this source never contains them literally
  const EMB_OPEN = '<scr' + 'ipt id="mst-embedded" type="text/plain">';
  const SCRIPT_END = '</scr' + 'ipt>';
  const META_STANDALONE = '<meta name="mustisheet-' + 'standalone" content="1">';
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
  async function buildStandaloneHtml() {
    let html = PRISTINE_HTML;
    // strip any previous embedded data / marker (operate before inlining scripts)
    html = html.replace(new RegExp(reEsc(EMB_OPEN) + '[\\s\\S]*?' + reEsc(SCRIPT_END) + '\\s*', 'g'), '');
    html = html.replace(new RegExp(reEsc(META_STANDALONE) + '\\s*', 'g'), '');
    const data = el.editor.value.replace(/<\/script/gi, '<\\/script');
    const inject = META_STANDALONE + '\n' + EMB_OPEN + '\n' + data + '\n' + SCRIPT_END + '\n</head>';
    html = html.replace('</head>', () => inject);
    // inline external scripts
    const srcs = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g)).map(m => m[1]);
    for (const src of srcs) {
      if (STANDALONE) continue; // already inline
      let code = '';
      try { code = await (await fetch(src)).text(); } catch (e) { throw new Error('無法讀取 ' + src); }
      code = code.replace(/<\/script/gi, '<\\/script');
      const inlined = '<scr' + 'ipt>/* ' + src + ' */\n' + code + '\n' + SCRIPT_END;
      html = html.replace('<script src="' + src + '"></script>', () => inlined);
    }
    return html;
  }
  async function exportHtml() {
    try {
      const html = await buildStandaloneHtml();
      await saveBlob(new Blob([html], { type: 'text/html' }), safeName(state.song && state.song.meta.title) + '.mustisheet.html');
    } catch (e) { toast('匯出失敗：' + e.message); }
  }
  let _jspdf = null;
  function loadJsPdf() {
    if (_jspdf) return Promise.resolve(_jspdf);
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve((_jspdf = window.jspdf.jsPDF));
    return new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
      sc.onload = () => { if (window.jspdf && window.jspdf.jsPDF) res((_jspdf = window.jspdf.jsPDF)); else rej(new Error('jsPDF 載入失敗')); };
      sc.onerror = () => rej(new Error('無法載入 jsPDF（沒有網路？）'));
      document.head.appendChild(sc);
    });
  }
  async function exportPdf() {
    if (!state.pages.length) return;
    toast('正在產生 PDF…');
    let JsPDF;
    try { JsPDF = await loadJsPdf(); } catch (e) { toast(e.message + '，改為匯出 PNG 每頁一張', 4000); return exportPngPages(); }
    const doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    for (let i = 0; i < state.pages.length; i++) {
      const c = pageCanvas(state.pages[i], 2.5);
      if (i) doc.addPage();
      doc.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
    }
    const name = safeName(state.song.meta.title) + (state.key ? '_' + state.key : '') + '_' + state.view + '.pdf';
    const blob = doc.output('blob');
    await saveBlob(blob, name);
  }
  $('#menuExport').addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    if (!state.song) { toast('先放一首歌進來'); return; }
    const act = b.dataset.act;
    if (act === 'png-pages') exportPngPages();
    else if (act === 'png-long') exportPngLong();
    else if (act === 'pdf') exportPdf();
    else if (act === 'html') exportHtml();
    else if (act === 'mst') saveBlob(new Blob([el.editor.value], { type: 'text/plain' }), safeName(state.song.meta.title) + '.mst');
    else if (act === 'copy-mst') { try { await navigator.clipboard.writeText(el.editor.value); toast('已複製'); } catch (err) { el.editor.select(); toast('請按 Ctrl/Cmd+C 複製'); } }
  });

  /* ---------- library (db) ---------- */
  let _db = null, _dbProbed = false;
  async function getDb() {
    if (_dbProbed) return _db; _dbProbed = true;
    try { if (window.claude && window.claude.use) _db = await Promise.race([window.claude.use('db'), new Promise(r => setTimeout(() => r(null), 10000))]); } catch (e) { _db = null; }
    return _db;
  }
  function localLib() { try { return JSON.parse(lsGet('mst.lib') || '[]'); } catch (e) { return []; } }
  function localLibSave(list) { lsSet('mst.lib', JSON.stringify(list)); }
  async function listSongs() {
    const db = await getDb();
    if (db) {
      const snap = await db.collection('songs').orderBy('updatedAt', 'desc').limit(300).get();
      return { source: 'db', items: snap.docs.map(d => Object.assign({ id: d.id }, d.data())) };
    }
    return { source: 'local', items: localLib().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) };
  }
  async function saveSong() {
    if (!state.song) return;
    const title = state.song.meta.title || '未命名';
    const rec = { title, key: state.song.key.name, mst: el.editor.value, updatedAt: Date.now() };
    const imgs = state.sourceImages.filter(Boolean); const bytes = imgs.reduce((a, u) => a + u.length, 0);
    if (imgs.length && bytes < 900000) rec.images = imgs;
    const db = await getDb();
    try {
      if (db) {
        const ref = state.libId ? db.collection('songs').doc(state.libId) : db.collection('songs').doc();
        await ref.set(rec); state.libId = ref.id;
        toast(`已存到曲庫：${title}`);
      } else {
        const list = localLib();
        const id = state.libId || ('l' + Date.now().toString(36));
        const i = list.findIndex(x => x.id === id);
        const row = Object.assign({ id }, rec);
        if (i >= 0) list[i] = row; else list.unshift(row);
        localLibSave(list); state.libId = id;
        toast(`已存到本機曲庫（此瀏覽器）：${title}`);
      }
    } catch (e) { toast('儲存失敗：' + (e.message || e)); }
  }
  $('#btnSaveLib').addEventListener('click', saveSong);
  $('#btnLibrary').addEventListener('click', async () => {
    openModal('#mLib');
    const note = $('#libNote'), list = $('#libList');
    note.textContent = '載入中…'; list.innerHTML = '';
    builtinList().then(items => {
      const bl = $('#builtinList'); bl.innerHTML = '';
      if (!items.length) { bl.innerHTML = '<div class="lib-item"><div class="t"><small>（此版本沒有內建譜例）</small></div></div>'; return; }
      items.forEach(it => {
        const d = document.createElement('div'); d.className = 'lib-item';
        const t = document.createElement('div'); t.className = 't';
        const b = document.createElement('b'); b.textContent = it.title + (it.subtitle ? '  ' + it.subtitle : '');
        const sm = document.createElement('small'); sm.textContent = (it.key ? 'Key ' + T.prettyChordName(it.key) : '') + (it.view === 'chords' ? ' · 和弦譜（無旋律）' : ' · 旋律＋和弦');
        t.appendChild(b); t.appendChild(sm);
        const bo = document.createElement('button'); bo.className = 'btn small'; bo.textContent = '開啟';
        bo.addEventListener('click', () => { openBuiltin(it); closeModal('#mLib'); });
        d.appendChild(t); d.appendChild(bo); bl.appendChild(d);
      });
    });
    try {
      const r = await listSongs();
      note.textContent = r.source === 'db' ? `共用曲庫（存在這個 artifact 裡，Claude 也讀得到）· ${r.items.length} 首` : `本機曲庫（只存在這個瀏覽器）· ${r.items.length} 首`;
      if (!r.items.length) list.innerHTML = '<div class="lib-item"><div class="t"><small>還沒有歌。按左上方「💾 儲存」把目前的歌存進來。</small></div></div>';
      r.items.forEach(it => {
        const d = document.createElement('div'); d.className = 'lib-item';
        const t = document.createElement('div'); t.className = 't';
        const b = document.createElement('b'); b.textContent = it.title || '未命名';
        const sm = document.createElement('small'); sm.textContent = `${it.key ? 'Key ' + it.key + ' · ' : ''}${it.updatedAt ? new Date(it.updatedAt).toLocaleString() : ''}`;
        t.appendChild(b); t.appendChild(sm);
        const bo = document.createElement('button'); bo.className = 'btn small'; bo.textContent = '開啟';
        bo.addEventListener('click', () => { el.editor.value = it.mst || ''; state.libId = it.id; state.sourceImages = it.images || []; renderNow(); closeModal('#mLib'); if (window.innerWidth <= 860) showMobile('preview'); });
        const bd = document.createElement('button'); bd.className = 'btn small ghost'; bd.textContent = '刪除';
        bd.addEventListener('click', async () => {
          if (!confirmInline(bd)) return;
          try {
            const db = await getDb();
            if (db && r.source === 'db') await db.collection('songs').doc(it.id).delete();
            else localLibSave(localLib().filter(x => x.id !== it.id));
            d.remove(); if (state.libId === it.id) state.libId = null;
          } catch (e) { toast('刪除失敗：' + (e.message || e)); }
        });
        d.appendChild(t); d.appendChild(bo); d.appendChild(bd); list.appendChild(d);
      });
    } catch (e) { note.textContent = '曲庫無法讀取：' + (e.message || e); }
  });
  function confirmInline(btn) { if (btn.dataset.confirm === '1') return true; btn.dataset.confirm = '1'; btn.textContent = '確定刪除？'; setTimeout(() => { btn.dataset.confirm = '0'; btn.textContent = '刪除'; }, 2500); return false; }

  /* ---------- spec ---------- */
  function mdToHtml(md) {
    const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    const lines = md.split('\n'); let out = '', i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (/^```/.test(l)) { let j = i + 1, buf = []; while (j < lines.length && !/^```/.test(lines[j])) buf.push(lines[j++]); out += '<pre>' + esc(buf.join('\n')) + '</pre>'; i = j + 1; continue; }
      if (/^\|/.test(l)) { let rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]); rows = rows.filter(r => !/^\|\s*-/.test(r)); out += '<table>' + rows.map((r, k) => '<tr>' + r.replace(/^\||\|$/g, '').split('|').map(c => (k ? '<td>' : '<th>') + inline(c.trim()) + (k ? '</td>' : '</th>')).join('') + '</tr>').join('') + '</table>'; continue; }
      const h = /^(#{1,3})\s+(.*)$/.exec(l); if (h) { out += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`; i++; continue; }
      if (/^\s*[-*]\s+/.test(l)) { let items = []; while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, '')); out += '<ul>' + items.map(x => '<li>' + inline(x) + '</li>').join('') + '</ul>'; continue; }
      if (/^\s*\d+\.\s+/.test(l)) { let items = []; while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\.\s+/, '')); out += '<ol>' + items.map(x => '<li>' + inline(x) + '</li>').join('') + '</ol>'; continue; }
      if (/^---+$/.test(l)) { out += '<hr>'; i++; continue; }
      if (!l.trim()) { i++; continue; }
      let buf = [l]; i++; while (i < lines.length && lines[i].trim() && !/^(#|```|\||\s*[-*]\s|\s*\d+\.\s|---)/.test(lines[i])) buf.push(lines[i++]);
      out += '<p>' + inline(buf.join(' ')) + '</p>';
    }
    return out;
  }
  $('#btnSpec').addEventListener('click', () => { $('#specBody').innerHTML = mdToHtml(window.MST_SPEC || '（規格載入失敗）'); openModal('#mSpec'); });
  /* ---------- practice mode ---------- */
  function fillPatternSelect() {
    const sel = el.selPattern; const cur = sel.value;
    sel.innerHTML = '';
    const add = (parent, v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; parent.appendChild(o); };
    add(sel, '', '無（整拍伴奏）');
    const song = state.song;
    if (song && (song.meta.strum || song.meta.arp)) add(sel, 'file', '譜上指定：' + (song.meta.arp ? '分散 ' + song.meta.arp : '刷法 ' + song.meta.strum));
    const tsig = song ? song.time : { num: 4, den: 4 };
    const g1 = document.createElement('optgroup'); g1.label = '刷法（Strum）';
    PT.RHYTHMS.filter(r => PT.fits(r, tsig)).forEach(r => add(g1, 'r:' + r.id, r.name + '  ' + r.s));
    const g2 = document.createElement('optgroup'); g2.label = '分散和弦（Arpeggio）';
    PT.PICKS.filter(p => PT.fits(p, tsig)).forEach(p => add(g2, 'p:' + p.id, p.name));
    sel.appendChild(g1); sel.appendChild(g2);
    add(sel, 'custom', '自訂…');
    sel.value = Array.from(sel.options).some(o => o.value === cur) ? cur : (song && (song.meta.strum || song.meta.arp) ? 'file' : '');
    state.pattern = sel.value;
    el.inpPatternCustom.style.display = state.pattern === 'custom' ? '' : 'none';
  }
  function parseCustomPattern(str) {
    const t = (str || '').replace(/[\s|]/g, '');
    if (!t) return null;
    const isArp = /[Tt123P]/.test(t) && !/[DUBX]/.test(t.replace(/T/g, ''));
    const tokens = Array.from(t).filter(c => (isArp ? /[Tt123P\-]/ : /[DUBbX\-]/).test(c));
    if (!tokens.length) return null;
    const pp = PT.parsePattern(tokens.join(''), state.song ? state.song.time : null);
    return { kind: isArp ? 'arp' : 'strum', tokens, spb: pp.spb, name: tokens.join(''), s: isArp ? null : tokens.join(''), seq: isArp ? tokens.join('') : null };
  }
  /** the selected pattern as {kind, tokens, spb, acc, name, s|seq} or null */
  function currentPattern() {
    const v = state.pattern; const song = state.song;
    if (!v) return null;
    if (v === 'custom') return parseCustomPattern(el.inpPatternCustom.value);
    if (v === 'file') { if (!song) return null; if (song.meta.arp) return parseCustomPattern(song.meta.arp); if (song.meta.strum) return parseCustomPattern(song.meta.strum); return null; }
    if (v.startsWith('r:')) { const r = PT.strumById(v.slice(2)); if (!r) return null; return { kind: 'strum', tokens: Array.from(r.s), spb: r.spb, acc: r.acc, name: r.name, s: r.s, swing: r.swing }; }
    if (v.startsWith('p:')) { const p = PT.pickById(v.slice(2)); if (!p) return null; const pp = PT.parsePattern(p.seq, song ? song.time : null, p.spb); return { kind: 'arp', tokens: pp.tokens, spb: pp.spb, name: p.seq, seq: p.seq }; }
    return null;
  }
  /** the pattern a guitar view draws (and, in practice mode, plays): the shared selection, with sensible defaults */
  function viewPattern() {
    const p = currentPattern();
    if (state.view === 'arp') {
      if (p && p.kind === 'arp') return p;
      const song = state.song; const d = song && song.meta.arp ? parseCustomPattern(song.meta.arp) : null; if (d && d.kind === 'arp') return d;
      const tsig = song ? song.time : { num: 4, den: 4 };
      const seq = tsig.den === 8 ? 'T12312' : tsig.num === 3 ? 'T12321' : 'T1213121';
      return { kind: 'arp', tokens: Array.from(seq), spb: tsig.den === 8 ? 1 : 2, name: seq, seq };
    }
    if (state.view === 'chords') { if (p && p.kind === 'strum') return p; const song = state.song; const d = song && song.meta.strum ? parseCustomPattern(song.meta.strum) : null; return d && d.kind === 'strum' ? d : null; }
    return p;
  }
  function fillViewPatternSelect() {
    const sel = $('#selViewPattern'); if (!sel) return;
    const wrap = $('#optViewPatternWrap'); const guitar = state.view === 'chords' || state.view === 'arp';
    wrap.style.display = guitar ? '' : 'none'; if (!guitar) return;
    sel.innerHTML = '';
    const add = (v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); };
    const song = state.song; const tsig = song ? song.time : { num: 4, den: 4 };
    if (state.view === 'chords') { add('', '斜線（每拍一下）'); if (song && song.meta.strum) add('file', '譜上指定：' + song.meta.strum); PT.RHYTHMS.filter(r => PT.fits(r, tsig)).forEach(r => add('r:' + r.id, r.name + '  ' + r.s)); }
    else { add('', '預設 T1213121'); if (song && song.meta.arp) add('file', '譜上指定：' + song.meta.arp); PT.PICKS.filter(p => PT.fits(p, tsig)).forEach(p => add('p:' + p.id, p.name)); }
    add('custom', '自訂…');
    const cur = state.pattern; sel.value = Array.from(sel.options).some(o => o.value === cur) ? cur : '';
    el.inpPatternCustom.style.display = state.pattern === 'custom' ? '' : 'none';
  }
  $('#selViewPattern').addEventListener('change', e => { state.pattern = e.target.value; if (state.pattern === 'custom' && !state.practice) { const v = prompt('自訂伴奏型（刷法 D U B b X -，或分散 T t 1 2 3 P -）', el.inpPatternCustom.value || (state.view === 'arp' ? 'T1213121' : 'D-DU-UDU')); if (v != null) el.inpPatternCustom.value = v; } if (state.practice) { el.selPattern.value = Array.from(el.selPattern.options).some(o => o.value === state.pattern) ? state.pattern : ''; el.inpPatternCustom.style.display = state.pattern === 'custom' ? '' : 'none'; } renderNow(); });
  function fillLoopSections() {
    const sel = el.selLoopSec; const cur = sel.value;
    sel.innerHTML = '<option value="">全曲</option>';
    if (!state.song) return;
    state.song.sections.forEach((sec, i) => { if (!sec.lines.some(l => l.type === 'melody' || l.type === 'chordlyric')) return; const o = document.createElement('option'); o.value = String(i); o.textContent = sec.name || `段落 ${i + 1}`; sel.appendChild(o); });
    if (Array.from(sel.options).some(o => o.value === cur)) sel.value = cur;
  }
  function togglePractice(on) {
    state.practice = on === undefined ? !state.practice : on;
    el.practiceBar.classList.toggle('open', state.practice);
    if (state.practice) { fillPatternSelect(); fillLoopSections(); if (state.song && state.song.meta.tempo && !el.inpBpm.dataset.touched) setBpmUi(state.song.meta.tempo); }
    else stopPlayback();
    renderNow(); applyZoom();
  }
  function playFromMeasure(lnSrc, mi) {
    if (!state.song) return;
    setMode('practice');
    const tl = buildTl();
    const pm = tl.played.find(p => p.m && p.m.line && p.m.line.src === lnSrc && p.m.line.measures.indexOf(p.m.m) === mi);
    el.selLoopSec.value = '';
    if (PR.player.running) PR.stop();
    startPlayback(pm ? pm.start : undefined);
  }
  function setBpmUi(v) { v = Math.max(30, Math.min(240, Math.round(v))); el.inpBpm.value = v; el.rngBpm.value = v; PR.setBpm(v); }
  el.inpBpm.addEventListener('change', () => { el.inpBpm.dataset.touched = '1'; setBpmUi(+el.inpBpm.value || 80); });
  el.rngBpm.addEventListener('input', () => { el.inpBpm.dataset.touched = '1'; setBpmUi(+el.rngBpm.value); });
  let taps = [];
  $('#btnTap').addEventListener('click', () => {
    const now = performance.now(); taps = taps.filter(t => now - t < 3000); taps.push(now);
    if (taps.length >= 2) { const iv = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); setBpmUi(60000 / iv); el.inpBpm.dataset.touched = '1'; }
  });
  el.selPattern.addEventListener('change', () => { state.pattern = el.selPattern.value; el.inpPatternCustom.style.display = state.pattern === 'custom' ? '' : 'none'; fillViewPatternSelect(); renderNow(); });
  el.inpPatternCustom.addEventListener('input', () => scheduleRender(400));
  $('#optPatternOnScore').addEventListener('change', e => { state.patternOnScore = e.target.checked; renderNow(); });
  ['optLoop', 'optCountIn', 'optMetro', 'optChordSound', 'optMelody', 'optRepeats', 'selTone', 'selLoopSec'].forEach(id => $('#' + id).addEventListener('change', () => {
    PR.player.loop = $('#optLoop').checked; PR.player.metro = $('#optMetro').checked; PR.player.chord = $('#optChordSound').checked; PR.player.melody = $('#optMelody').checked; PR.player.tone = $('#selTone').value;
    if ((id === 'selLoopSec' || id === 'optRepeats') && PR.player.running) restartPlayback(false);
  }));
  $('#rngVol').addEventListener('input', e => A.setVolumes({ vol: e.target.value / 100 }));

  function buildTl() {
    const pat = (state.view === 'chords' || state.view === 'arp') ? viewPattern() : currentPattern();
    return PR.buildTimeline(state.song, { key: soundKeyName(), repeats: $('#optRepeats').checked, strum: pat && pat.kind === 'strum' ? pat : null, arp: pat && pat.kind === 'arp' ? pat : null, override: state.chordOverride || null });
  }
  function rangeOf(tl) {
    const v = el.selLoopSec.value;
    if (v !== '') { const secs = tl.sections.filter(s => String(s.si) === v); if (secs.length) return { from: secs[0].startTick, to: secs[secs.length - 1].endTick }; }
    return { from: 0, to: tl.total };
  }
  function startPlayback(fromTick) {
    if (!state.song) return;
    A.unlock();
    const tl = buildTl();
    if (!tl.played.length) { toast('這份譜沒有可以播放的小節'); return; }
    const r = rangeOf(tl);
    const start = fromTick != null && fromTick >= r.from && fromTick < r.to ? fromTick : r.from;
    PR.start(state.song, tl, {
      bpm: +el.inpBpm.value || 80, startTick: start, loopFrom: r.from, endTick: r.to, loop: $('#optLoop').checked, countIn: $('#optCountIn').checked && fromTick == null,
      metro: $('#optMetro').checked, chord: $('#optChordSound').checked, melody: $('#optMelody').checked, tone: $('#selTone').value, capo: state.capo, customChords: state.song.meta.chords,
      cursorCb: drawCursor, onStop: () => { el.btnPlay.textContent = '▶ 播放'; el.btnPlay.classList.remove('on'); el.practiceNote.textContent = ''; },
    });
    el.btnPlay.textContent = '■ 停止'; el.btnPlay.classList.add('on');
    if (state.capo) toast(state.capoMode === 'raise' ? `Capo ${state.capo}：指型照譜，實際音高 ${T.prettyChordName(soundKeyName())}` : `Capo ${state.capo}：音高照譜上的調，和弦按 ${T.prettyChordName(T.transposeKey(T.parseKey(state.key || state.song.key.name), -state.capo).name)} 指型`, 2500);
    if (!A.ctx || A.ctx.state !== 'running') el.practiceNote.textContent = '（此環境無法出聲，只顯示游標）';
  }
  function stopPlayback() { PR.stop(); }
  /* render the whole song (as ▶ from the start would play it, minus count-in/loop) to an audio file */
  let _exportingAudio = false;
  async function exportAudio(opts) {
    opts = opts || {};
    if (!state.song || _exportingAudio) return null;
    if (!window.MstAudioExport) { toast('音檔輸出模組未載入'); return null; }
    const tl = buildTl();
    if (!tl.played.length) { toast('這份譜沒有可以播放的小節'); return null; }
    const bpm = +el.inpBpm.value || 80;
    const btn = $('#btnExportAudio');
    _exportingAudio = true; if (btn) btn.disabled = true;
    toast('正在輸出音檔…', 60000);
    try {
      const r = await window.MstAudioExport.renderWav({ tl, song: state.song, bpm, tone: $('#selTone').value, metro: $('#optMetro').checked, chord: $('#optChordSound').checked, melody: $('#optMelody').checked, capo: state.capo, customChords: state.song.meta.chords });
      const filename = safeName(state.song.meta.title) + '-' + safeName(soundKeyName()) + (state.capo ? '-capo' + state.capo : '') + '-' + bpm + 'bpm.' + r.ext;
      const mmss = Math.floor(r.seconds / 60) + ':' + String(Math.round(r.seconds % 60)).padStart(2, '0');
      if (!opts.noSave) { const ok = await saveBlob(r.blob, filename); if (ok) toast('已輸出 ' + filename + '（' + mmss + '）', 4000); }
      else toast('已輸出 ' + filename + '（' + mmss + '）', 4000);
      return Object.assign({ filename, duration: r.seconds, timelineSeconds: tl.total * 60 / bpm / PR.Q }, r);
    } catch (e) { console.error(e); toast('輸出音檔失敗：' + e.message, 4000); return null; }
    finally { _exportingAudio = false; if (btn) btn.disabled = false; }
  }
  $('#btnExportAudio').addEventListener('click', () => exportAudio());
  function restartPlayback(keepTick) {
    if (!PR.player.running) return;
    const cur = PR.currentTick();
    const t = keepTick && !cur.countIn ? Math.floor(cur.tick) : null;
    PR.stop(); startPlayback(t == null ? undefined : t);
  }
  el.btnPlay.addEventListener('click', () => { if (PR.player.running) stopPlayback(); else startPlayback(); });
  document.addEventListener('keydown', e => { if (e.code === 'Space' && state.practice && document.activeElement !== el.editor && !/input|select|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); el.btnPlay.click(); } });

  /* cursor on the score */
  let cursorEls = [], lastSys = null;
  function clearCursor() { cursorEls.forEach(c => c.remove()); cursorEls = []; lastSys = null; }
  function drawCursor(cur) {
    if (!cur) { clearCursor(); return; }
    if (cur.countIn) { const f = Math.max(0, Math.min(1, cur.frac || 0)); el.practiceNote.textContent = '預備拍 ' + '●'.repeat(Math.min(8, Math.floor(f * 4) + 1)); return; }
    const loc = PR.locate(PR.player.tl, cur.tick);
    if (!loc) return;
    const svg = state.pages[loc.page]; if (!svg) return;
    if (!cursorEls.length || cursorEls[0].ownerSVGElement !== svg) {
      clearCursor();
      const bar = S.el('rect', { x: 0, y: 0, width: 0, height: 0, class: 'mst-cursor-bar' }, svg);
      const r = S.el('rect', { x: 0, y: 0, width: 3, height: 10, rx: 1.5, class: 'mst-cursor' }, svg);
      cursorEls = [r, bar];
    }
    const [r, bar] = cursorEls;
    r.setAttribute('x', loc.x - 1.5); r.setAttribute('y', loc.sysTop); r.setAttribute('height', loc.sysH);
    if (loc.pm && loc.pm.m && loc.pm.m.m) { /* measure highlight */ }
    const sysKey = loc.page + ':' + Math.round(loc.sysTop);
    if (sysKey !== lastSys) { lastSys = sysKey; scrollToSystem(svg, loc); }
    const pm = loc.pm;
    const chordAt = pm.chordAt ? pm.chordAt.filter(c => pm.start + c.tick <= cur.tick).pop() : null;
    el.practiceNote.textContent = (chordAt && chordAt.parsed ? '♪ ' + T.prettyChordName(T.chordToString(chordAt.parsed)) : '') + (pm.sec && pm.sec.name ? '  ' + pm.sec.name : '');
  }
  function scrollToSystem(svg, loc) {
    const pane = el.panePreview;
    const scale = parseFloat((el.pages.style.transform.match(/scale\(([\d.]+)\)/) || [0, 1])[1]) || 1;
    const top = svg.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop + loc.sysTop * scale;
    const bottom = top + loc.sysH * scale;
    if (top < pane.scrollTop + 10 || bottom > pane.scrollTop + pane.clientHeight - 10) pane.scrollTo({ top: Math.max(0, top - 40), behavior: 'smooth' });
  }

  /* ---------- chord substitution ---------- */
  $('#btnSubst').addEventListener('click', openSubst);
  function openSubst() {
    if (!state.song) return;
    openModal('#mSubst');
    const sg = SB.suggestions(state.song);
    const list = $('#substList'); list.innerHTML = '';
    if (!sg.chords.length) list.innerHTML = '<div class="subst-row"><small>這份譜沒有和弦</small></div>';
    sg.chords.forEach(c => {
      const row = document.createElement('div'); row.className = 'subst-row';
      const b = document.createElement('b'); b.textContent = T.prettyChordName(c.name);
      const cnt = document.createElement('span'); cnt.className = 'cnt'; cnt.textContent = `${c.count} 處`;
      row.appendChild(b); row.appendChild(cnt);
      if (!c.alts.length) { const sm = document.createElement('small'); sm.textContent = '（沒有建議）'; row.appendChild(sm); }
      else {
        const sel = document.createElement('select'); sel.className = 'ctl';
        c.alts.forEach(a => { const o = document.createElement('option'); o.value = a.name; o.textContent = `${T.prettyChordName(a.name)} — ${a.why}`; sel.appendChild(o); });
        const btn = document.createElement('button'); btn.className = 'btn small'; btn.textContent = '套用';
        btn.addEventListener('click', () => {
          const all = $('#optSubstAll').checked;
          const r = SB.replaceChord(el.editor.value, c.name, sel.value, all);
          if (!r.n) { toast('找不到可替換的和弦'); return; }
          pushSubstUndo(); el.editor.value = r.text; renderNow();
          toast(`${T.prettyChordName(c.name)} → ${T.prettyChordName(sel.value)}（${r.n} 處）`);
          b.textContent = T.prettyChordName(sel.value); c.name = sel.value;
        });
        row.appendChild(sel); row.appendChild(btn);
      }
      list.appendChild(row);
    });
    const pl = $('#passList'); pl.innerHTML = '';
    if (!sg.passing.length) pl.innerHTML = '<div class="pass-row"><small>這首歌的和弦進行沒有合適的過渡和弦位置（或已經有了）。</small></div>';
    sg.passing.forEach(g => {
      const row = document.createElement('div'); row.className = 'pass-row';
      const b = document.createElement('b'); b.textContent = `${T.prettyChordName(g.from)} → ${T.prettyChordName(g.to)}`;
      const ins = document.createElement('span'); ins.innerHTML = `插入 <b>${T.prettyChordName(g.insert)}</b>`;
      const why = document.createElement('small'); why.textContent = g.why + `（${g.pairs.length} 處）`;
      const btn = document.createElement('button'); btn.className = 'btn small'; btn.textContent = '插入';
      btn.addEventListener('click', () => {
        const r = SB.applyPassing(el.editor.value, g);
        if (!r.n) { toast('這些位置太短，放不下過渡和弦'); return; }
        pushSubstUndo(); el.editor.value = r.text; renderNow(); toast(`已插入 ${T.prettyChordName(g.insert)}（${r.n} 處）`); btn.disabled = true;
      });
      row.appendChild(b); row.appendChild(ins); row.appendChild(btn); row.appendChild(why);
      pl.appendChild(row);
    });
    $('#btnSubstUndo').disabled = !state.substUndo.length;
    fillExperiment();
  }
  /* ---- whole-section progression experiment ---- */
  function fillExperiment() {
    const secSel = $('#expSec'), progSel = $('#expProg');
    const keepSec = secSel.value;
    secSel.innerHTML = '';
    state.song.sections.forEach((sec, i) => { if (!SB.sectionChords(state.song, i).length) return; const o = document.createElement('option'); o.value = String(i); o.textContent = sec.name || `段落 ${i + 1}`; secSel.appendChild(o); });
    if (Array.from(secSel.options).some(o => o.value === keepSec)) secSel.value = keepSec;
    if (progSel.options.length <= 1) {
      SB.PROGRESSIONS.forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.name; progSel.appendChild(o); });
      const oc = document.createElement('option'); oc.value = 'custom'; oc.textContent = '自訂（在下方輸入）'; progSel.appendChild(oc);
    }
    showExperiment();
  }
  function experimentPlan() {
    const si = +$('#expSec').value; const v = $('#expProg').value;
    const occs = SB.sectionChords(state.song, si);
    let names = [];
    if (v === 'custom') { const inp = $('#expCustom'); names = (inp ? inp.value : '').trim().split(/\s+/).filter(Boolean); if (names.some(n => /^[#b]?[1-7]/.test(n))) names = SB.progressionChords(state.song.key, names.join(' ')); }
    else if (v) { const p = SB.PROGRESSIONS.find(x => x.id === v); names = p ? SB.progressionChords(state.song.key, p.spec) : []; }
    return { si, occs, plan: SB.planProgression(occs, names), names };
  }
  function showExperiment() {
    const box = $('#expChords'); if (!state.song || !$('#expSec').options.length) { box.textContent = '這首歌沒有和弦可以替換。'; return; }
    const { plan, names } = experimentPlan();
    let custom = $('#expCustom');
    if ($('#expProg').value === 'custom') { if (!custom) { custom = document.createElement('input'); custom.id = 'expCustom'; custom.className = 'ctl'; custom.placeholder = '例：1 5 6m 4 或 F C Dm Bb'; custom.style.width = '220px'; custom.addEventListener('input', showExperiment); $('#expProg').parentNode.after(custom); } }
    else if (custom) custom.remove();
    box.innerHTML = '';
    plan.forEach((p, i) => {
      const sp = document.createElement('span'); sp.style.marginRight = '10px';
      const changed = p.name !== p.occ.name;
      sp.innerHTML = `<b style="font-family:'Times New Roman',serif;color:${changed ? '#1a4f8a' : '#8a2a1a'}">${T.prettyChordName(p.occ.name)}</b>${changed ? ' → <b style="font-family:\'Times New Roman\',serif;color:#1f7a3a">' + T.prettyChordName(p.name) + '</b>' : ''}`;
      box.appendChild(sp);
    });
    if (!names.length) { const sm = document.createElement('small'); sm.textContent = '（選一個進行，或自訂）'; box.appendChild(sm); }
  }
  $('#expSec').addEventListener('change', showExperiment);
  $('#expProg').addEventListener('change', showExperiment);
  function experimentPlay(useOverride) {
    if (!state.song) return;
    const { si, plan } = experimentPlan();
    const ov = new Map();
    if (useOverride) plan.forEach(p => { if (p.name !== p.occ.name) ov.set(p.occ.ref, T.parseChord(p.name)); });
    state.chordOverride = ov.size ? ov : null;
    if (!state.practice) togglePractice(true);
    el.selLoopSec.value = String(si); $('#optLoop').checked = true;
    if (PR.player.running) PR.stop();
    startPlayback();
    toast(useOverride && ov.size ? '試聽新的進行（循環）' : '試聽原本的進行（循環）');
  }
  $('#btnExpPlay').addEventListener('click', () => experimentPlay(true));
  $('#btnExpOrig').addEventListener('click', () => experimentPlay(false));
  $('#btnExpApply').addEventListener('click', () => {
    const { plan } = experimentPlan();
    const n = plan.filter(p => p.occ.src && p.name !== p.occ.name).length;
    if (!n) { toast('沒有要改的和弦'); return; }
    pushSubstUndo(); state.chordOverride = null; if (PR.player.running) PR.stop();
    el.editor.value = SB.applyPlan(el.editor.value, plan); renderNow(); toast(`已套用：${n} 個和弦`); openSubst();
  });
  $('#mSubst .close').addEventListener('click', () => { if (state.chordOverride) { state.chordOverride = null; if (PR.player.running) PR.stop(); } });
  function pushSubstUndo() { state.substUndo.push(el.editor.value); $('#btnSubstUndo').disabled = false; }
  $('#btnSubstUndo').addEventListener('click', () => { if (!state.substUndo.length) return; el.editor.value = state.substUndo[0]; state.substUndo = []; renderNow(); openSubst(); toast('已復原'); });

  /* ---------- layout: resizer + mobile ---------- */
  (function () {
    const r = $('#resizer'); let dragging = false;
    r.addEventListener('mousedown', e => { dragging = true; e.preventDefault(); });
    window.addEventListener('mousemove', e => { if (!dragging) return; const w = Math.max(300, Math.min(window.innerWidth * 0.6, e.clientX)); el.paneEditor.style.width = w + 'px'; applyZoom(); });
    window.addEventListener('mouseup', () => { dragging = false; });
  })();
  function showMobile(which) {
    el.main.classList.toggle('show-editor', which === 'editor'); el.main.classList.toggle('show-preview', which === 'preview');
    $('#tabEditor').classList.toggle('active', which === 'editor'); $('#tabPreview').classList.toggle('active', which === 'preview');
    $('#tabEditor').textContent = state.mode === 'verify' ? '✅ 驗證清單' : '📝 文字';
    applyZoom();
  }
  $('#tabEditor').addEventListener('click', () => showMobile(el.main.classList.contains('show-editor') ? 'preview' : 'editor'));
  $('#tabPreview').addEventListener('click', () => showMobile('preview'));
  $('#fabPlay').addEventListener('click', () => el.btnPlay.click());
  new MutationObserver(() => { const on = el.btnPlay.classList.contains('on'); $('#fabPlay').textContent = on ? '■' : '▶'; $('#fabPlay').classList.toggle('on', on); }).observe(el.btnPlay, { attributes: true, attributeFilter: ['class'] });
  // phone: start on the score, the text editor slides up from the tab bar
  if (window.innerWidth <= 860) showMobile('preview');

  /* ---------- boot ---------- */
  function boot() {
    updateOptVisibility();
    // version = artifact-rev in <head> (YYYY-MM-DD.N, N = publish count that day) → footer + sheet signature
    { const mv = document.querySelector('meta[name="artifact-rev"]'); const rev = mv && /\d{4}-\d\d-\d\d\.\d+/.test(mv.content) ? mv.content.replace(/-/g, '.').replace(/\.(\d+)$/, '.v$1') : '';
      const sv = $('#siteVersion'); if (sv && rev) sv.textContent = '版本 ' + rev;
      if (rev && window.MstRender && window.MstRender.SIGNATURE) window.MstRender.SIGNATURE.text += ' ‧ ' + rev; }
    let initial = null;
    if (EMBED) initial = EMBED.textContent.trim() + '\n';
    else if (lsGet('mst.draft') && lsGet('mst.draft').trim()) initial = lsGet('mst.draft');
    if (initial) { el.editor.value = initial; renderNow(); }
    else loadExample('staff');
    if (STANDALONE) { $('#btnLibrary').style.display = 'none'; $$('#menuImport [data-act="read-image"]').forEach(b => b.style.display = 'none'); }
    else fillExampleMenu();
    if (window.innerWidth <= 860) showMobile('preview');
    document.fonts && document.fonts.ready.then(() => scheduleRender(50));
  }
  boot();
  window.MstApp = { state, renderNow, loadTextFile, saveSong, buildStandaloneHtml, exportPngPages, exportPdf, togglePractice, startPlayback, stopPlayback, exportAudio, currentPattern, setView, setMode, playFromMeasure, revealLine };
  if (window.MstEdit) window.MstEdit.init({ editor: el.editor, renderNow, toast, pane: el.panePreview, getState: () => state, onIssueChange: () => { if (state.mode === 'verify') fillVerifyList(); } });
  document.body.classList.add('mode-edit');
})();
