/* MuSheefacT app shell: UI state, import/export, library, practice bar, dialogs.
   Data, config and VexFlow come from MstApi.boot() (api.js); no artifact-platform (claude.ai) APIs are used. */
(function () {
  'use strict';
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const T = window.MstTheory, P = window.MstParser, R = window.MstRender, S = window.MstSvg;
  const PT = window.MstPatterns, A = window.MstAudio, PR = window.MstPractice, SB = window.MstSubst;
  const API = window.MstApi, SER = window.MstSerializer;
  const PRISTINE_HTML = '<!DOCTYPE html>\n' + document.documentElement.outerHTML; // before any dynamic changes
  const STANDALONE = !!document.querySelector('meta[name="musheefact-standalone"], meta[name="musheetfact-standalone"], meta[name="musheefect-standalone"], meta[name="mustisheet-standalone"]');
  let CFG = null, booted = false;
  const NEW_SONG = 'mst: 2\ntitle: 新歌\nkey: C\ntime: 4/4\ntempo: 80\n\n[Verse]\n| [C] 1 2 3 4 | [G] 5 - - 0 |\nw: 一二三四 五\n';
  const EMBED = document.getElementById('mst-embedded');

  const state = { text: '', song: null, view: 'staff', key: '', capo: 0, chordStyle: 'name', chordBand: false, hiddenChords: new Set(), fingerStyle: 'diagram', fingers: false, lyrics: true, zoom: 'fit', density: 'auto', perLine: 'source', chartStyle: 'beats', capoMode: 'raise', jianpuDo: 'movable', pages: [], layouts: { version: 1, layouts: [] }, activeLayout: null, layoutsUnsaved: false, dirtyApply: null, libId: null, practice: false, pattern: '', patternOnScore: true, substUndo: [], mode: 'edit', sourceImages: [], verified: null, savedText: null };
  /* 純享 (focus) mode: full-screen practice, see the ---------- focus ---------- section */
  const FOCUS = { on: false, fs: false, fit: 'width', follow: true, followT: null, idleT: null, cue: null, boxes: null, top: false, spread: false, sp: null };
  const el = {
    paneEditor: $('#paneEditor'), editor: $('#editor'), pages: $('#pages'), warnings: $('#warnings'), status: $('#status'), info: $('#editorInfo'),
    selKey: $('#selKey'), selCapo: $('#selCapo'), selChordStyle: $('#selChordStyle'), selZoom: $('#selZoom'),
    selFinger: $('#selFinger'), optFingers: $('#optFingers'), optLyrics: $('#optLyrics'), optChordBand: $('#optChordBand'),
    practiceBar: $('#practiceBar'), btnPlay: $('#btnPlay'), inpBpm: $('#inpBpm'), rngBpm: $('#rngBpm'), selLoopSec: $('#selLoopSec'), selPattern: $('#selPattern'), inpPatternCustom: $('#inpPatternCustom'), practiceNote: $('#practiceNote'),
    main: $('#main'), panePreview: $('#panePreview'), paneEditor: $('#paneEditor'),
  };

  /* ---------- helpers ---------- */
  let toastT = null;
  function toast(msg, ms, inFocus) { if (FOCUS.on && !inFocus) return; const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 2600); }
  function openModal(id) { $(id).classList.add('open'); }
  function closeModal(id) { $(id).classList.remove('open'); }
  $$('.modal-bg').forEach(m => { m.addEventListener('click', e => { if (e.target === m) m.classList.remove('open'); }); $$('[data-close]', m).forEach(b => b.addEventListener('click', () => m.classList.remove('open'))); });
  $$('.menu').forEach(m => {
    m.querySelector(':scope > .btn').addEventListener('click', e => { e.stopPropagation(); $$('.menu').forEach(o => { if (o !== m) o.classList.remove('open'); }); m.classList.toggle('open'); });
  });
  document.addEventListener('click', () => $$('.menu').forEach(o => o.classList.remove('open')));
  function safeName(s) { return (s || 'musheefact').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'musheefact'; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }
  // browser data adjuster (static/js/migrate.js): upgrade what older versions left in localStorage before anything reads it
  const LS_MIGRATION = window.MstMigrate ? window.MstMigrate.run() : null;
  if (LS_MIGRATION && LS_MIGRATION.error) console.warn('localStorage migration stopped:', LS_MIGRATION.error);

  /* ---------- key / capo selects ---------- */
  // key choices = data/theory.json transpose_key_names (major / minor spellings)
  function fillKeySelect() {
    const minor = state.song && state.song.key.mode === 'minor';
    const names = T.TRANSPOSE_KEY_NAMES || { major: [], minor: [] };
    const keys = minor ? names.minor.map(k => k + 'm') : names.major.slice();
    const orig = state.song ? state.song.key.name : 'C';
    const cur = state.key;
    el.selKey.innerHTML = '';
    const o0 = document.createElement('option'); o0.value = ''; o0.textContent = `原調 (${T.prettyChordName(orig)})`; el.selKey.appendChild(o0);
    keys.forEach(k => { const o = document.createElement('option'); o.value = k; o.textContent = T.prettyChordName(k); el.selKey.appendChild(o); });
    el.selKey.value = keys.includes(cur) ? cur : '';
    syncKeyUi();
  }
  (function fillCapo() { for (let i = 0; i <= 9; i++) { const o = document.createElement('option'); o.value = i; o.textContent = i === 0 ? '無' : String(i); el.selCapo.appendChild(o); } })();
  /* The key model (one rule, no modes): 譜面調 = the key the score shows (chords, notes, 簡譜 1=); Capo = fret; what you
     hear = 譜面調 + Capo. Changing 譜面調 moves score and sound together; a capo keeps the score (its chords are the shapes
     you press) and raises the sound — the score header then says 原調 → 實際調. */
  /** the key the score shows */
  function shownKeyName() { return state.key || (state.song ? state.song.key.name : 'C'); }
  /** capo options say what each fret sounds like; the chip says what you hear; 保持原調音高 when a capo moved it */
  function syncKeyUi() {
    const info = $('#keyInfo');
    if (!state.song) { info.textContent = ''; return; }
    const shown = T.parseKey(shownKeyName()), orig = state.song.key.name;
    Array.from(el.selCapo.options).forEach(o => { const c = +o.value; o.textContent = c ? `${c}（實際 ${T.prettyChordName(T.transposeKey(shown, c).name)}）` : '無'; });
    el.selCapo.value = String(state.capo);
    const snd = soundKeyName(), changed = snd !== orig;
    info.textContent = changed ? `原調 ${T.prettyChordName(orig)} → 實際 ${T.prettyChordName(snd)}` : `實際 ${T.prettyChordName(snd)}（原調）`;
    info.classList.toggle('changed', changed);
  }

  /* ---------- parse + render ---------- */
  let renderTimer = null;
  function scheduleRender(delay) { clearTimeout(renderTimer); renderTimer = setTimeout(renderNow, delay === undefined ? 350 : delay); }
  /** the options the page is rendered with (renderNow and the layout tools' off-screen trial render use the same) */
  function renderOpts() {
    const pat = (state.view === 'chords' || state.view === 'arp') ? viewPattern() : (state.view === 'tab' || state.view === 'bass' || state.view === 'pianofull') ? null : (state.practice && state.patternOnScore ? currentPattern() : null);
    return { view: state.view, key: state.key || null, capo: state.capo, capoMode: state.capoMode, chordStyle: state.chordStyle, chordBand: state.chordBand, hiddenChords: state.hiddenChords, diagrams: state.fingerStyle === 'diagram', digits: state.fingerStyle === 'digits', fingers: state.fingers, showLyrics: state.lyrics, pattern: pat, staffScale: state.density, perLine: 'source', layout: activePreset() || undefined, densities: densityValues(), chartStyle: state.chartStyle, jianpuDo: state.jianpuDo, linePattern: linePatternFor, tieReach: CFG && CFG.render ? CFG.render.tie_reach : undefined, diagramSize: CFG && CFG.render ? CFG.render.staff_diagram_size : undefined };
  }
  /** the 密度 menu's fixed levels, roomy → tight (縮成一頁 searches them in this order) */
  function densityValues() { return Array.from($('#selDensity').options).map(o => +o.value).filter(v => v > 0).sort((a, b) => b - a); }
  function renderNow() {
    if (!booted) return;
    state.text = el.editor.value;
    if (!state.text.trim()) { showStart(); return; }
    lsSet('mst.draft', state.text);
    let song;
    try { song = P.parse(state.text); } catch (e) { console.error(e); showWarnings([{ line: 0, msg: '解析失敗：' + e.message }]); return; }
    state.song = song;
    fillKeySelect();
    showWarnings(song.warnings);
    updateTitleInfo();
    updateViewAvailability(song);
    updateOptVisibility();
    const opts = renderOpts();
    let pages;
    try { pages = R.render(song, opts); } catch (e) { console.error(e); showLayoutNote(null); el.status.textContent = '渲染錯誤：' + e.message; el.pages.innerHTML = ''; const d = document.createElement('div'); d.className = 'vf-missing'; d.textContent = '這個視圖無法顯示：' + e.message; el.pages.appendChild(d); return; }
    state.pages = pages;
    fillLayoutSelect(); showLayoutNote(pages);
    el.pages.innerHTML = '';
    pages.forEach(p => el.pages.appendChild(p));
    applyZoom();
    el.status.textContent = `${pages.length} 頁 · ${song.notesCount} 音符` + (song.warnings.length ? ` · ${song.warnings.length} 個提醒` : '');
    if (state.practice) { fillLoopSections(); if (PR.player.running) restartPlayback(true); }
    if (window.MstEdit) { window.MstEdit.attach(pages, song, state.mode); fillVerifyList(); }
    fillImages();
    updateGutter(); markCaretLine();
  }
  /** empty editor → start screen (the saved draft is kept, not overwritten, and can be restored from here) */
  function showStart() {
    state.song = P.parse(''); state.pages = []; showLayoutNote(null);
    try { fillKeySelect(); } catch (e) { }
    fillImages(); $('#verifyBadge').textContent = ''; $('#verifyList').innerHTML = ''; $('#verifyCount').textContent = '';
    showWarnings([]); el.info.textContent = ''; el.status.textContent = '';
    el.pages.innerHTML = '';
    const box = document.createElement('div'); box.className = 'preview-empty start';
    box.innerHTML = '<b>MuSheefacT</b><br>從圖片、檔案或空白開始一份樂譜。';
    const row = document.createElement('div'); row.className = 'start-acts';
    const add = (text, fn, primary) => { const b = document.createElement('button'); b.className = 'btn' + (primary ? ' primary' : ''); b.textContent = text; b.addEventListener('click', fn); row.appendChild(b); };
    if (!STANDALONE) add('📷 讀圖（PNG/JPG → 樂譜）', () => openImport(), true);
    add('📁 開啟 .mst', () => $('#fileOpen').click());
    add('✨ 新的空白樂譜', () => openSongText(NEW_SONG));
    if (!STANDALONE) add('📚 曲庫', () => $('#btnLibrary').click());
    box.appendChild(row);
    const draft = lsGet('mst.draft');
    if (draft && draft.trim()) {
      const m = /^title:\s*(.+)$/m.exec(draft);
      const d = document.createElement('div'); d.className = 'start-draft';
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = '↩ 還原上次草稿' + (m ? '：' + m[1].trim() : '');
      b.addEventListener('click', () => { el.editor.value = draft; resetSongUndo(); renderNow(); });
      d.appendChild(b); box.appendChild(d);
    }
    el.pages.appendChild(box);
    updateGutter();
  }
  /* ---------- 排版方案 (layout presets, docs/MST-SPEC.md §14.3) ----------
     A song = its text (whose own line breaks are 「原稿排版」: read-only, always there) + named presets that only say how
     to lay it out: which measures start a row (breaks), page breaks, density, spacing, fit to N pages. Choosing or editing
     a preset never changes the text. state.layouts = {version, layouts: [...]}, state.activeLayout = name | null (原稿).
     The old 「每行」 choices (照原稿 / 依段落填滿 / 縮成一頁 / N 小節) are the starting points of a new preset. */
  const LY = window.MstLayouts;
  const isVex = v => v === 'staff' || v === 'piano' || v === 'pianofull' || (v === 'bass' && !(state.song && state.song.instrument === 'bass'));
  function activePreset() { return LY.find(state.layouts, state.activeLayout); }
  /** 'ok' (made for this text) | 'soft' (text changed, same number of measures) | 'stale' (measure count changed or unknown) */
  function presetState(p) {
    if (!p || !LY.isStale(p, el.editor.value)) return 'ok';
    let n = -1; try { n = LY.measureIndex(state.song).count; } catch (e) { n = -1; }
    return p.measures != null && p.measures === n ? 'soft' : 'stale';
  }
  function layoutNames() { return state.layouts.layouts.map(l => l.name); }
  function layoutSnap() { return { layouts: JSON.parse(JSON.stringify(state.layouts.layouts)), active: state.activeLayout }; }
  /** fingerprint of the current text (MST-SPEC §14.3 based_on_sha) + its measure count (informative, kept in the preset) */
  function layoutStamp() { let n = 0; try { n = LY.measureIndex(state.song || P.parse(el.editor.value)).count; } catch (e) { n = 0; } return { based_on_sha: LY.sha256(el.editor.value), measures: n }; }
  function setLayoutsFrom(presets, active) {
    const list = presets && Array.isArray(presets.layouts) ? presets.layouts.filter(l => l && l.name).map(l => LY.normalize(l)) : [];
    state.layouts = { version: LY.VERSION, layouts: list };
    state.activeLayout = active && list.some(l => l.name === active) ? active : null;
    state.layoutsUnsaved = false;
    fillLayoutSelect(); syncDensitySelect(); showLayoutSaved('');
  }
  /** the 排版 select: 原稿排版, the presets (⚠ = made for other content), ＋ 新增…, 管理… */
  function fillLayoutSelect() {
    const sel = $('#selLayout'); if (!sel) return;
    sel.innerHTML = '';
    const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); return o; };
    add('', '原稿排版');
    state.layouts.layouts.forEach(l => add('p:' + l.name, (presetState(l) === 'stale' ? '⚠ ' : '') + l.name));
    add('__sep', '──────').disabled = true;
    add('__new', '＋ 新增排版方案…');
    add('__manage', '管理排版方案…');
    sel.value = state.activeLayout ? 'p:' + state.activeLayout : '';
    $('#optLayoutWrap').classList.toggle('on', !!state.activeLayout);
  }
  $('#selLayout').addEventListener('change', e => {
    const v = e.target.value;
    e.target.value = state.activeLayout ? 'p:' + state.activeLayout : '';
    if (v === '__new') { openLayoutNew(); return; }
    if (v === '__manage') { openLayoutManager(); return; }
    setActiveLayout(v ? v.slice(2) : null);
  });
  /** a layouts change made here (switch, density, rename, …): one undo step (the score's Ctrl+Z), render, save */
  function changeLayouts(fn, msg) {
    const before = layoutSnap();
    fn();
    const after = layoutSnap();
    if (window.MstEdit && window.MstEdit.recordLayout) window.MstEdit.recordLayout(before, after, msg);
    afterLayoutsChange();
  }
  function afterLayoutsChange() {
    if (window.MstEdit) window.MstEdit.clearSel();
    fillLayoutSelect(); syncDensitySelect(); renderNow(); persistLayouts();
    if ($('#mLayouts').classList.contains('open')) fillLayoutManager();
  }
  function setActiveLayout(name) {
    if ((name || null) === state.activeLayout) return;
    changeLayouts(() => { state.activeLayout = name || null; }, name ? `換成排版方案「${name}」` : '換成原稿排版');
    toast(name ? `排版方案「${name}」（只換排版，文字沒變）` : '原稿排版：照 .mst 文字的換行');
  }
  /** replace the active preset (排版 tools) */
  function putActivePreset(p) {
    const i = state.layouts.layouts.findIndex(l => l.name === state.activeLayout);
    if (i < 0) return;
    const clean = LY.normalize(p); delete clean.wasFit; delete clean.wasAuto;
    state.layouts.layouts[i] = clean;
    afterLayoutsChange();
  }
  /** spacing as stored: only the knobs that differ from the default */
  function spacingDiff(sp) { const d = R._.SPACING_DEFAULT, out = {}; Object.keys(sp || {}).forEach(k => { if (k in d && +sp[k] !== d[k]) out[k] = +sp[k]; }); return out; }
  const uniqSorted = a => Array.from(new Set(a)).sort((x, y) => x - y);
  /** a new preset. from: 'source' (the text's line breaks) | 'fill' | '2'…'6' (measures per row) | 'fit1' / 'fit2' (pages).
   *  The rows of the chosen start are computed off-screen and frozen into breaks; fit presets stay dynamic. */
  function makePreset(name, from, density) {
    const text = el.editor.value, song = P.parse(text), vex = isVex(state.view);
    const p = Object.assign({ name, density: 'auto', fit: null, breaks: [], page_breaks: [], spacing: {} }, layoutStamp());
    if (from === 'fit1' || from === 'fit2') { p.fit = { pages: from === 'fit1' ? 1 : 2 }; p.density = density && density !== 'auto' ? +density : 'auto'; return p; }
    const pages = R.render(song, Object.assign(renderOpts(), { layout: undefined, perLine: from, staffScale: density || 'auto' }));
    p.breaks = uniqSorted((pages.rows || []).map(r => r.g).filter(g => g > 0));
    p.density = vex ? (density && density !== 'auto' ? +density : (+pages.k || 0.85)) : (density && density !== 'auto' ? +density : 'auto');
    return p;
  }
  /** add a preset and make it the active one (one undo step) */
  function addPreset(p, msg) {
    changeLayouts(() => { state.layouts.layouts.push(LY.normalize(p)); state.activeLayout = p.name; }, msg || `建立排版方案「${p.name}」`);
  }
  /** the preset as drawn now, for editing: fit → its rows, density and spacing; 自動 → the density chosen */
  function frozenPreset() {
    const p = activePreset(), lay = state.pages && state.pages.layout;
    if (!p || !lay) return p;
    if (!p.fit && (p.density !== 'auto' || lay.density == null)) return Object.assign({}, p); // jianpu etc.: no density to fix
    const out = Object.assign({}, p, { wasFit: !!p.fit, wasAuto: !p.fit && p.density === 'auto' });
    if (lay.density != null) out.density = lay.density;
    if (p.fit) {
      const ad = LY.adoptRows(lay.rows, p.page_breaks);
      Object.assign(out, { fit: null, breaks: ad.starts, page_breaks: ad.pb, spacing: spacingDiff(lay.spacing) });
    }
    return out;
  }
  /** render a preset off-screen with the page's options (nothing on the page changes) → pages | null */
  function trialLayout(preset) {
    try { return R.render(P.parse(el.editor.value), Object.assign(renderOpts(), { layout: preset })); }
    catch (e) { console.warn('trial render failed', e); return null; }
  }
  /* --- 密度 follows the active preset --- */
  function syncDensitySelect() {
    const sel = $('#selDensity'), p = activePreset();
    sel.querySelectorAll('option[data-tmp]').forEach(o => o.remove());
    const v = p ? (p.density === 'auto' ? 'auto' : String(p.density)) : state.density;
    if (!Array.from(sel.options).some(o => o.value === v)) { const o = document.createElement('option'); o.value = v; o.dataset.tmp = '1'; o.textContent = Math.round(+v * 100) + '%'; sel.appendChild(o); }
    sel.value = v;
  }
  /* --- the note above the score: which preset, pages, stale / rows that do not fit --- */
  const BREAK_NAMES = { chordlyric: '行和弦歌詞', text: '行說明文字', ref: '個段落引用（>>）', staves: '行有第二聲部／TAB／鋼琴譜', rows: '處上下兩行歌詞段數不同', wt: '行有翻譯（wt:）', overflow: '行歌詞比音符多', section: '個段落標題（這個視圖不跨段落接）' };
  function densityLabel(k) { const o = Array.from($('#selDensity').options).find(x => !x.dataset.tmp && +x.value === +k); return o ? o.textContent.replace(/（.*）$/, '').trim() : Math.round(k * 100) + '%'; }
  /** 原稿排版 that spills onto more pages: if 縮成一頁 really fits, offer it in one click (a new 「一頁版」 preset; text untouched).
   *  The trial render is cached per text/view/density and runs after the page is drawn so typing stays smooth. */
  let onePageCache = { key: null, ok: false }, onePageT = null;
  function offerOnePage(pages) {
    clearTimeout(onePageT);
    if (!pages || pages.length < 2 || pages.length > 3 || !state.song || state.mode === 'practice') return;
    const key = state.view + '|' + state.density + '|' + state.key + '|' + state.capo + '|' + el.editor.value;
    const show = () => {
      if (!onePageCache.ok || activePreset()) return;
      const box = $('#layoutNote'); box.innerHTML = ''; box.className = 'layout-note'; box.hidden = false;
      const t = document.createElement('span'); t.textContent = `原稿排版有 ${pages.length} 頁。整首可以縮成一頁（只改排版、不改文字，隨時可切回原稿排版）：`;
      const btn = document.createElement('button'); btn.className = 'btn small primary'; btn.textContent = '📄 縮成一頁';
      btn.addEventListener('click', () => {
        if (state.layouts.layouts.length >= 20) { toast('一首歌最多 20 個排版方案'); return; }
        const p = makePreset(LY.uniqueName('一頁版', layoutNames()), 'fit1', 'auto');
        addPreset(p, `建立排版方案「${p.name}」：縮成一頁`);
      });
      box.appendChild(t); box.appendChild(btn);
    };
    if (onePageCache.key === key) { show(); return; }
    onePageT = setTimeout(() => {
      let ok = false;
      try {
        const lay = { name: '_try', density: 'auto', fit: { pages: 1 }, breaks: [], page_breaks: [], spacing: {} };
        const r = R.render(P.parse(el.editor.value), Object.assign(renderOpts(), { layout: lay }));
        ok = !!(r && r.length === 1);
      } catch (e) { ok = false; }
      onePageCache = { key, ok };
      show();
    }, 250);
  }
  function showLayoutNote(pages) {
    const box = $('#layoutNote'), auto = $('#selDensity option[value="auto"]');
    const p = activePreset(), lay = p && pages && pages.layout;
    if (auto) auto.textContent = lay && lay.auto && lay.density ? `自動（${densityLabel(lay.density)}）` : '自動';
    box.innerHTML = ''; box.className = 'layout-note';
    if (!lay) { box.hidden = true; offerOnePage(pages); return; }
    const fmt = x => (Math.ceil(x * 10 - 1e-6) / 10).toFixed(1);
    const parts = [];
    const head = document.createElement('b'); head.textContent = `排版方案「${p.name}」`;
    parts.push(lay.density ? `密度「${densityLabel(lay.density)}」` : '', `${pages.length} 頁`);
    if (p.fit) {
      const spName = ['', '行距稍緊', '行距較緊', '行距與頁邊最緊'][lay.spacingLevel] || '';
      if (lay.one) parts.push(`縮成 ${p.fit.pages} 頁` + (spName ? `（${spName}）` : ''));
      else {
        const tight = lay.tried[lay.tried.length - 1] || { used: lay.used };
        parts.push(`縮成 ${p.fit.pages} 頁做不到：最緊也要 ${fmt(tight.used)} 頁` + (lay.longest ? `，最長的一段「${lay.longest.name}」要 ${fmt(lay.longest.frac)} 頁` : ''));
        const why = Object.keys(lay.breaks || {}).filter(k => lay.breaks[k] && BREAK_NAMES[k]).map(k => lay.breaks[k] + ' ' + BREAK_NAMES[k]);
        if (why.length) parts.push('各自佔一行、不能接在一起的：' + why.join('、'));
        box.classList.add('warn');
      }
    }
    if (lay.forced.length) {
      const f = lay.forced[0];
      parts.push(`有 ${lay.forced.length} 行在這個密度放不下，畫面上被拆開了（第 ${f.g} 小節開始那一行${f.need ? `最少要 ${f.need}px，只有 ${f.avail}px` : ''}）：換緊一點的「密度」，或在「📐 排版」少放一小節`);
      box.classList.add('warn');
    }
    const stale = presetState(p);
    box.appendChild(head); box.appendChild(document.createTextNode('：' + parts.filter(Boolean).join('・') + '。只改排版、不改文字。'));
    if (stale !== 'ok') {
      // the text changed since the preset was made: a warning when the measure count changed (breaks may be off by
      // some measures), a soft note when it is the same (e.g. a lyric fixed)
      if (stale === 'stale') box.classList.add('warn');
      const w = document.createElement('div'); w.className = 'stale' + (stale === 'soft' ? ' soft' : '');
      w.textContent = (stale === 'soft' ? `內容改過（小節數一樣：${lay.count}），排版應該還對；` : '⚠ 內容改過，排版需要檢查：' + (p.measures != null ? `這個方案做的時候有 ${p.measures} 小節，現在 ${lay.count} 小節，換行可能錯位。` : '這個方案是照舊的內容做的，小節號可能對不上。')) + (lay.dropped ? `有 ${lay.dropped} 個換行點超過最後一小節，已略過。` : '');
      const b = document.createElement('button'); b.className = 'btn small'; b.textContent = '已檢查，標記為最新';
      b.title = '這個方案照現在的內容看過了：更新它的內容指紋（based_on_sha）';
      b.addEventListener('click', () => markPresetChecked(p.name));
      w.appendChild(b); box.appendChild(w);
    }
    box.hidden = false;
  }
  function markPresetChecked(name) {
    changeLayouts(() => { const l = LY.find(state.layouts, name); if (l) Object.assign(l, layoutStamp()); }, `排版方案「${name}」標記為最新`);
    toast(`排版方案「${name}」已標記為照目前的內容檢查過`);
  }
  /* --- saving: library songs save presets right away; others with 💾 儲存 (the song and its presets together) --- */
  let layoutSaveT = null, layoutSavedT = null;
  function showLayoutSaved(msg, warn) {
    const s = $('#layoutSaved'); if (!s) return;
    clearTimeout(layoutSavedT);
    s.textContent = msg || ''; s.hidden = !msg; s.classList.toggle('warn', !!warn);
    if (msg && !warn) layoutSavedT = setTimeout(() => { s.hidden = true; }, 2500);
  }
  function persistLayouts() {
    clearTimeout(layoutSaveT);
    if (!state.libId) {
      state.layoutsUnsaved = state.layouts.layouts.length > 0 || state.activeLayout != null;
      if (state.layoutsUnsaved) showLayoutSaved(STANDALONE ? '排版方案只留在這個頁面（離線檔不存排版）' : '排版方案還沒存：按「💾 儲存」把歌和排版一起存進曲庫', true);
      return;
    }
    const id = state.libId, data = { version: LY.VERSION, layouts: state.layouts.layouts }, active = state.activeLayout;
    layoutSaveT = setTimeout(async () => {
      try { await API.library.setLayouts(id, data, active); if (state.libId === id) { state.layoutsUnsaved = false; showLayoutSaved('排版已儲存'); } }
      catch (e) { showLayoutSaved('排版沒有存成功：' + (e.message || e), true); }
    }, 400);
  }
  /* --- dialogs: 新增 / 管理 --- */
  function openLayoutNew(from) {
    if (!state.song || !el.editor.value.trim()) { toast('先開一首歌'); return; }
    $('#layNewName').value = LY.uniqueName(from === 'source' ? '原稿換行' : '我的排版', layoutNames());
    $('#layNewFrom').value = from || 'source';
    const ds = $('#layNewDensity'); ds.innerHTML = '';
    Array.from($('#selDensity').options).filter(o => !o.dataset.tmp).forEach(o => { const c = document.createElement('option'); c.value = o.value; c.textContent = o.value === 'auto' ? '自動' : o.textContent; ds.appendChild(c); });
    const p = activePreset();
    ds.value = p ? (p.density === 'auto' ? 'auto' : String(p.density)) : state.density;
    if (!ds.value) ds.value = 'auto';
    updateLayoutNewHint();
    openModal('#mLayoutNew');
    setTimeout(() => { $('#layNewName').focus(); $('#layNewName').select(); }, 30);
  }
  function updateLayoutNewHint() {
    const from = $('#layNewFrom').value, vex = isVex(state.view);
    $('#layNewDensityWrap').style.display = vex ? '' : 'none';
    $('#layNewHint').textContent = (from === 'source' ? '用 .mst 文字現在的換行當起點（以前用換行工具改過文字的歌，可以把那個換行留成一個方案）。'
      : from === 'fill' ? '同一段落的行接起來，照寬度換行。'
        : /^fit/.test(from) ? '整首接起來（段落標題畫在該小節上方），從寬鬆到很緊湊找放得進的密度和行距；內容改了也會自動重新縮。在「📐 排版」調整後會改成固定換行。'
          : `每行 ${from} 小節（段落開頭另起一行）。`) + (vex ? '' : ' 簡譜沒有密度：密度只在五線譜類視圖用。');
  }
  $('#layNewFrom').addEventListener('change', updateLayoutNewHint);
  $('#layNewName').addEventListener('keydown', e => { if (e.key === 'Enter') $('#layNewOk').click(); });
  $('#layNewOk').addEventListener('click', () => {
    const chk = LY.checkName($('#layNewName').value, layoutNames());
    if (chk.error) { toast(chk.error); return; }
    if (state.layouts.layouts.length >= 20) { toast('一首歌最多 20 個排版方案'); return; }
    let p;
    try { p = makePreset(chk.name, $('#layNewFrom').value, $('#layNewDensity').value); } catch (e) { toast('建立失敗：' + (e.message || e)); return; }
    closeModal('#mLayoutNew');
    addPreset(p);
    toast(`已建立排版方案「${p.name}」（文字沒變）`);
  });
  /** 把目前的換行另存成排版方案: a preset from the text's own line breaks (for songs whose text was re-flowed before) */
  function saveSourceAsPreset() {
    if (!state.song || !el.editor.value.trim()) { toast('先開一首歌'); return; }
    if (state.layouts.layouts.length >= 20) { toast('一首歌最多 20 個排版方案'); return; }
    const p = makePreset(LY.uniqueName('原稿換行', layoutNames()), 'source', state.activeLayout ? 'auto' : state.density);
    addPreset(p, `把目前的換行另存成「${p.name}」`);
    toast(`已把目前的換行存成排版方案「${p.name}」`);
  }
  function openLayoutManager() { fillLayoutManager(); openModal('#mLayouts'); }
  function fillLayoutManager() {
    const list = $('#layList'); list.innerHTML = '';
    const row = (name, info, acts, cls) => {
      const d = document.createElement('div'); d.className = 'lay-item' + (cls ? ' ' + cls : '');
      const t = document.createElement('div'); t.className = 't';
      const b = document.createElement('b'); b.textContent = name; t.appendChild(b);
      const sm = document.createElement('small'); sm.textContent = info; t.appendChild(sm);
      d.appendChild(t); acts.forEach(a => a && d.appendChild(a)); list.appendChild(d);
    };
    const mk = (txt, fn, ghost, title) => { const b = document.createElement('button'); b.className = 'btn small' + (ghost ? ' ghost' : ''); b.textContent = txt; if (title) b.title = title; b.addEventListener('click', fn); return b; };
    row('原稿排版', '.mst 文字自己的換行（唯讀）', [state.activeLayout ? mk('使用', () => setActiveLayout(null)) : null], state.activeLayout ? '' : 'active');
    state.layouts.layouts.forEach(l => {
      const stale = presetState(l) !== 'ok';
      const info = [l.fit ? `縮成 ${l.fit.pages} 頁` : l.breaks.length ? `${l.breaks.length} 行` : '照寬度換行', l.density === 'auto' ? '密度自動' : `密度 ${densityLabel(l.density)}`, l.page_breaks.length ? `${l.page_breaks.length} 個換頁` : '', stale ? (presetState(l) === 'soft' ? '內容改過（小節數一樣）' : '⚠ 內容改過，排版需要檢查') : ''].filter(Boolean).join('・');
      const del = mk('刪除', () => {
        if (!confirm(`刪除排版方案「${l.name}」？\n（只刪排版，不動文字；刪了可以用 Ctrl+Z 復原）`)) return;
        changeLayouts(() => { state.layouts.layouts = state.layouts.layouts.filter(x => x.name !== l.name); if (state.activeLayout === l.name) state.activeLayout = null; }, `刪除排版方案「${l.name}」`);
        toast(`已刪除排版方案「${l.name}」`);
      }, true);
      row(l.name, info, [
        state.activeLayout !== l.name ? mk('使用', () => setActiveLayout(l.name)) : null,
        mk('改名', () => {
          const v = prompt('新的名稱', l.name); if (v == null) return;
          const chk = LY.checkName(v, layoutNames(), l.name); if (chk.error) { toast(chk.error); return; }
          if (chk.name === l.name) return;
          changeLayouts(() => { const x = LY.find(state.layouts, l.name); x.name = chk.name; if (state.activeLayout === l.name) state.activeLayout = chk.name; }, `改名「${l.name}」→「${chk.name}」`);
        }),
        mk('複製', () => {
          if (state.layouts.layouts.length >= 20) { toast('一首歌最多 20 個排版方案'); return; }
          const c = Object.assign(JSON.parse(JSON.stringify(l)), { name: LY.copyName(l.name, layoutNames()) });
          changeLayouts(() => { state.layouts.layouts.push(c); }, `複製「${l.name}」`);
        }),
        stale ? mk('已檢查', () => markPresetChecked(l.name), false, '照現在的內容看過了：標記為最新') : null,
        del,
      ], state.activeLayout === l.name ? 'active' : '');
    });
    if (!state.layouts.layouts.length) { const p = document.createElement('p'); p.className = 'note'; p.textContent = '還沒有排版方案。按「＋ 新增排版方案…」，或在「📐 排版」模式直接調整（會先問要不要建立）。'; list.appendChild(p); }
  }
  $('#laySaveSource').addEventListener('click', () => { saveSourceAsPreset(); fillLayoutManager(); });
  $('#layAddNew').addEventListener('click', () => { closeModal('#mLayouts'); openLayoutNew(); });
  /** for edit.js (排版 tools): the active preset, snapshots for undo, create / freeze / put / trial */
  const LAYOUT_API = {
    active: activePreset,
    snapshot: layoutSnap,
    restore(s) { state.layouts = { version: LY.VERSION, layouts: JSON.parse(JSON.stringify(s.layouts)) }; state.activeLayout = s.active; afterLayoutsChange(); },
    nextName: () => LY.uniqueName('我的排版', layoutNames()),
    /** a preset from the rows drawn now (原稿排版 → 我的排版 N) */
    createFromRows(name) {
      if (state.layouts.layouts.length >= 20) { toast('一首歌最多 20 個排版方案'); return false; }
      const pages = state.pages, rows = (pages && pages.rows) || [];
      if (!rows.length) return false;
      const vex = isVex(state.view);
      const p = Object.assign({ name, density: vex ? (+pages.k || 0.85) : (state.density !== 'auto' ? +state.density : 'auto'), fit: null, breaks: uniqSorted(rows.map(r => r.g).filter(g => g > 0)), page_breaks: [], spacing: {} }, layoutStamp());
      state.layouts.layouts.push(LY.normalize(p)); state.activeLayout = name;
      afterLayoutsChange();
      return true;
    },
    frozen: frozenPreset,
    stamp: layoutStamp,
    put: putActivePreset,
    trial: trialLayout,
  };
  /* ---------- modes ---------- */
  function setMode(mode) {
    if (!['edit', 'layout', 'verify', 'practice'].includes(mode)) mode = 'edit';
    const prev = state.mode; state.mode = mode;
    $$('#modeSeg button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    document.body.classList.remove('mode-edit', 'mode-layout', 'mode-verify', 'mode-practice'); document.body.classList.add('mode-' + mode);
    el.editor.readOnly = mode === 'practice';
    el.editor.title = mode === 'practice' ? '練習模式：頁面已鎖定，回到「編輯」才能改' : '';
    if (mode !== 'practice' && FOCUS.on) exitFocus();
    if (mode === 'practice' && !state.practice) togglePractice(true);
    else if (mode !== 'practice' && state.practice) togglePractice(false);
    else renderNow();
    if (mode === 'verify') { setTab(state.sourceImages.length && el.paneEditor.dataset.tab === 'images' ? 'images' : 'verify'); if (window.innerWidth <= 860) showMobile('editor'); }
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
      const fx = document.createElement('button'); fx.className = 'btn small ghost'; fx.textContent = '去修正'; fx.addEventListener('click', e => { e.stopPropagation(); setTab('text'); window.MstEdit.selectText(is.ln, 0); el.editor.focus(); revealLine(is.ln); });
      act.appendChild(fx);
      d.appendChild(tag); d.appendChild(ln); d.appendChild(tx); d.appendChild(act);
      d.addEventListener('click', () => { revealLine(is.ln); });
      list.appendChild(d);
    });
    const vb = $('#verifyBadge'); vb.textContent = issues.length ? String(issues.length) : '✓'; vb.className = 'ibadge' + (issues.length ? '' : ' ok');
    fillStamp(issues.length);
  }
  /* ---------- 人工檢查通過: a person checked this song against the original (stored on the library entry) ---------- */
  /** state.verified = {at, text} — text = the editor text it was confirmed for (null: confirmed for an older version) */
  function verifiedNow() { return !!(state.verified && state.verified.text != null && state.verified.text === el.editor.value); }
  function setVerifiedFrom(rec, text) {
    state.verified = rec && rec.verified ? { at: rec.verifiedAt || Date.now(), text: rec.verifiedStale ? null : text } : null;
  }
  function fillStamp(nIssues) {
    const box = $('#verifyStamp'); box.innerHTML = ''; box.className = 'vstamp';
    if (!state.song || !el.editor.value.trim()) return;
    const msg = document.createElement('span'); const btn = document.createElement('button'); btn.className = 'btn small';
    const fresh = verifiedNow();
    box.className = 'vstamp' + (fresh ? ' ok' : state.verified ? ' stale' : '');
    if (fresh) {
      msg.innerHTML = '✅ <b>人工檢查通過</b> · ' + new Date(state.verified.at).toLocaleDateString();
      btn.textContent = '取消標記'; btn.classList.add('ghost'); btn.onclick = () => markVerified(false);
    } else if (state.verified) {
      msg.innerHTML = '⚠️ <b>確認後有修改</b>，請對照原稿再確認一次';
      btn.textContent = '✓ 重新標記通過'; btn.onclick = () => markVerified(true, nIssues);
    } else {
      msg.textContent = state.libId ? '還沒有人工確認：對照原稿看過、清單處理完，就標記通過。' : '存進曲庫後可以標記「人工檢查通過」，之後在曲庫一眼看出哪些譜可以放心用。';
      btn.textContent = state.libId ? '✓ 標記人工檢查通過' : '💾 存進曲庫並標記通過'; btn.onclick = () => markVerified(true, nIssues);
    }
    box.appendChild(msg); box.appendChild(btn);
  }
  async function markVerified(on, nIssues) {
    if (on && nIssues && !confirm(`驗證清單還有 ${nIssues} 項沒處理，仍要標記「人工檢查通過」嗎？`)) return;
    try {
      if (on && (!state.libId || el.editor.value !== state.savedText)) await saveSong(true); // the mark is for the stored text
      if (!state.libId) return;
      const r = await API.library.setVerified(state.libId, on);
      setVerifiedFrom(r, el.editor.value);
      toast(on ? '已標記：人工檢查通過' : '已取消人工檢查標記');
      fillVerifyList(); updateTitleInfo();
    } catch (e) { toast('標記失敗：' + (e.message || e)); }
  }
  function updateTitleInfo() {
    const t = state.song && state.song.meta.title;
    el.info.textContent = t ? `· ${t}` + (verifiedNow() ? ' ✅' : '') : '';
  }
  /* ---------- left inspector tabs: 文字 / 驗證 / 原稿 — independent of the mode, so text stays editable while checking ---------- */
  function setTab(tab) {
    if (!['text', 'verify', 'images'].includes(tab)) tab = 'text';
    el.paneEditor.dataset.tab = tab;
    $$('#paneEditor .itab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    if (tab === 'verify') fillVerifyList();
    if (tab === 'text') updateGutter();
  }
  $$('#paneEditor .itab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  let imgsShown = null;
  function fillImages() {
    if (imgsShown === state.sourceImages) return;
    imgsShown = state.sourceImages;
    const il = $('#verifyImgList'); il.innerHTML = '';
    state.sourceImages.forEach(src => { const im = document.createElement('img'); im.src = src; im.draggable = false; im.alt = ''; il.appendChild(im); });
    $('#imgEmpty').style.display = state.sourceImages.length ? 'none' : '';
    $('.vimg-hint').style.display = state.sourceImages.length ? '' : 'none';
    const ib = $('#imagesBadge'); ib.textContent = state.sourceImages.length ? String(state.sourceImages.length) : ''; ib.className = 'ibadge plain';
  }
  /* original images: drag to pan, click toggles 2×, Ctrl+wheel / ＋－ zoom around the cursor */
  (function () {
    const il = $('#verifyImgList'), pane = $('#verifyImgs'); // il scrolls both ways
    let zoom = 1, drag = null;
    function setZoom(z, cx, cy) {
      z = Math.max(0.5, Math.min(4, Math.round(z * 100) / 100));
      const r = il.getBoundingClientRect();
      if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
      const fx = (il.scrollLeft + cx - r.left) / zoom, fy = (il.scrollTop + cy - r.top) / zoom;
      zoom = z; il.style.setProperty('--imgz', z); $('#imgZoomLbl').textContent = Math.round(z * 100) + '%';
      il.scrollLeft = fx * z - (cx - r.left); il.scrollTop = fy * z - (cy - r.top);
    }
    $$('#verifyImgs [data-zoom]').forEach(b => b.addEventListener('click', () => { const d = +b.dataset.zoom; setZoom(d === 0 ? 1 : zoom * (d > 0 ? 1.25 : 0.8)); }));
    pane.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 0.9), e.clientX, e.clientY); }, { passive: false });
    il.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.tagName !== 'IMG') return;
      drag = { x: e.clientX, y: e.clientY, sl: il.scrollLeft, st: il.scrollTop, moved: false, id: e.pointerId };
      e.preventDefault();
    });
    window.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true; il.classList.add('panning');
      il.scrollLeft = drag.sl - dx; il.scrollTop = drag.st - dy;
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null; il.classList.remove('panning');
      if (!d.moved && e.type === 'pointerup') setZoom(zoom > 1.05 ? 1 : 2, e.clientX, e.clientY);
    };
    window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  })();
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
      line.measures.forEach(m => { if (!m._box) return; const b = m._box, svg = state.pages[b.page]; if (!svg) return; caretMarks.push(S.el('rect', { x: b.x0, y: b.top, width: b.x1 - b.x0, height: b.bottom - b.top, fill: 'none', stroke: 'rgba(26,111,214,.45)', 'stroke-dasharray': '4,3', rx: 3, 'pointer-events': 'none', class: 'caretmark' }, svg)); });
    }));
  }
  el.editor.addEventListener('scroll', () => { $('#gutter').scrollTop = el.editor.scrollTop; });
  ['click', 'keyup', 'focus'].forEach(ev => el.editor.addEventListener(ev, () => { updateGutter(); markCaretLine(); }));
  el.editor.addEventListener('blur', () => setTimeout(() => { caretMarks.forEach(e => e.remove()); caretMarks = []; }, 150));
  /** which views the song has enough information for */
  function songInfo(song) {
    let melody = false, chords = false, tab = false, lh = false, rh = false, bass = false;
    song.sections.forEach(sec => sec.lines.forEach(line => {
      if (line.type === 'melody') {
        line.measures.forEach(m => { if (m.notes.some(n => !n.implicit && n.kind !== 'rest')) melody = true; if (m.chords.length) chords = true; });
        if (line.tab) tab = true; if (line.lh) lh = true; if (line.rh) rh = true; if (line.bass) bass = true;
      }
      else if (line.type === 'chordlyric') { if (line.segments.some(sg => sg.chord)) chords = true; }
    }));
    return { melody, chords, tab, lh, rh, bass };
  }
  const VIEW_ORDER = ['staff', 'piano', 'jianpu', 'chords', 'arp', 'tab', 'pianofull', 'bass'];
  function viewOk(song) {
    const info = songInfo(song);
    const vf = !!(window.Vex && window.Vex.Flow);
    const bassTab = song.instrument === 'bass';
    return {
      ok: { staff: info.melody && vf, jianpu: info.melody, piano: (info.chords || info.rh || info.lh) && vf, chords: true, arp: info.chords || info.tab, tab: info.tab, pianofull: info.melody && info.lh && vf, bass: info.bass && (vf || bassTab) },
      why: {
        staff: !vf ? 'VexFlow 未載入，五線譜無法顯示' : '這份譜沒有旋律資訊（只有和弦與歌詞）', jianpu: '這份譜沒有旋律資訊（只有和弦與歌詞）',
        piano: !vf ? 'VexFlow 未載入' : '這份譜沒有和弦資訊', arp: '這份譜沒有和弦資訊', tab: '這份譜沒有 tab: 明寫六線譜',
        pianofull: !vf ? 'VexFlow 未載入' : '需要旋律與 lh: 左手聲部', bass: !vf && !bassTab ? 'VexFlow 未載入' : '這份譜沒有 bass: 低音聲部',
      },
    };
  }
  function updateViewAvailability(song) {
    const { ok, why } = viewOk(song);
    $$('#viewSeg button').forEach(b => { const v = b.dataset.view; b.disabled = !ok[v]; b.title = ok[v] ? (b.dataset.tip || '') : why[v]; });
    if (!ok[state.view]) { const first = VIEW_ORDER.find(v => ok[v]); setView(first); }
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
    if (FOCUS.on && FOCUS.spread) { buildSpread(); return; }
    const z = state.zoom;
    const paneW = el.panePreview.clientWidth;
    const pcs = FOCUS.on ? getComputedStyle(el.panePreview) : null;
    const avail = paneW - (FOCUS.on ? (parseFloat(pcs.paddingLeft) || 0) + (parseFloat(pcs.paddingRight) || 0) : window.innerWidth <= 860 ? 16 : 36);
    let scale = z === 'fit' ? Math.min(1.4, avail / R.PAGE.w) : parseFloat(z);
    if (FOCUS.on) { // 純享: fit the width (capped), or a whole page in the viewport
      const fitW = avail / R.PAGE.w;
      scale = FOCUS.fit === 'page' ? Math.min(fitW, (el.panePreview.clientHeight - 16) / R.PAGE.h) : Math.min(1.8, fitW);
    }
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
  $$('#viewSeg button').forEach(b => { b.dataset.tip = b.title || ''; b.addEventListener('click', () => { if (b.disabled) return; setView(b.dataset.view); renderNow(); }); });
  function songHasChords(song) {
    if (!song) return false;
    for (const sec of song.sections) for (const l of sec.lines) {
      if (l.type === 'melody' && l.measures.some(m => m.chords.some(c => c.parsed && !c.parsed.nc && !c.parsed.optional))) return true;
      if (l.type === 'chordlyric' && l.segments.some(sg => sg.chord)) return true;
    }
    return false;
  }
  function updateOptVisibility() {
    const chords = state.view === 'chords';
    $('#optDiagramsWrap').style.display = chords ? '' : 'none';
    $('#optFingersWrap').style.display = chords && state.fingerStyle === 'diagram' ? '' : 'none';
    $('#optDensityWrap').style.display = (state.view === 'staff' || state.view === 'piano' || state.view === 'pianofull' || state.view === 'bass') ? '' : 'none';
    $('#optChartWrap').style.display = chords ? '' : 'none';
    // 和弦名＋按法圖 is drawn by 五線譜, 簡譜 and 簡易和弦五線譜 (other views show the names): offer it there only
    const od = el.selChordStyle.querySelector('option[value="diagram"]');
    // 本首和弦圖: one diagram band on the first page; 五線譜 / 簡易和弦五線譜 / 簡譜 with chords in the song (the guitar views have diagrams already)
    $('#optChordBandWrap').style.display = (state.view === 'staff' || state.view === 'piano' || state.view === 'jianpu') && songHasChords(state.song) ? '' : 'none';
    updateChordPick();
    if (od) { const dv = state.view === 'staff' || state.view === 'jianpu' || state.view === 'piano'; od.hidden = !dv; od.disabled = !dv; }
  }
  // 簡譜 digits are scale degrees of the key shown (1=do … 5=sol … 7=ti); they never change with transposition or capo.
  // (the old mst.jianpuDo / mst.hintJianpuDo keys are removed by static/js/migrate.js)
  function hintJianpuDo() {}
  el.selKey.addEventListener('change', () => { state.key = el.selKey.value; syncKeyUi(); renderNow(); hintJianpuDo(); });
  $('#btnKeyUp').addEventListener('click', () => shiftKey(1));
  $('#btnKeyDown').addEventListener('click', () => shiftKey(-1));
  function shiftKey(n) {
    if (!state.song) return;
    const cur = state.key ? T.parseKey(state.key) : state.song.key;
    const nk = T.transposeKey(cur, n);
    state.key = nk.name === state.song.key.name ? '' : nk.name;
    fillKeySelect(); renderNow(); hintJianpuDo();
  }
  el.selCapo.addEventListener('change', () => { state.capo = +el.selCapo.value; syncKeyUi(); renderNow(); hintJianpuDo(); if (PR.player.running) restartForKey(); });
  /** the sound key changed while playing: carry on from the current measure in the new key */
  function restartForKey() {
    const c = PR.currentTick(); const t = c && !c.countIn ? c.tick : null;
    const tl = PR.player.tl, pm = tl && t != null ? tl.played.find(p => t >= p.start && t < p.start + p.ticks) : null;
    stopPlayback(); startPlayback(pm ? pm.start : undefined, { countIn: false });
  }
  // 和弦顯示 is remembered in this browser (localStorage 'mst.chordStyle'); 和弦名＋按法圖 draws guitar diagrams in 五線譜 / 簡譜 / 簡易和弦五線譜
  { const cs = lsGet('mst.chordStyle'); if (cs && Array.from(el.selChordStyle.options).some(o => o.value === cs)) { state.chordStyle = cs; el.selChordStyle.value = cs; } }
  el.selChordStyle.addEventListener('change', () => { state.chordStyle = el.selChordStyle.value; lsSet('mst.chordStyle', state.chordStyle); renderNow(); });
  el.selFinger.addEventListener('change', () => { state.fingerStyle = el.selFinger.value; updateOptVisibility(); renderNow(); });
  el.optFingers.addEventListener('change', () => { state.fingers = el.optFingers.checked; renderNow(); });
  // 本首和弦圖 is remembered in this browser (localStorage 'mst.chordBand'); default off
  state.chordBand = lsGet('mst.chordBand') === '1'; el.optChordBand.checked = state.chordBand;
  el.optChordBand.addEventListener('change', () => { state.chordBand = el.optChordBand.checked; lsSet('mst.chordBand', state.chordBand ? '1' : '0'); renderNow(); });
  /* 選和弦圖 panel: which chords get a guitar diagram. Session only (state.hiddenChords, keyed by the shape name shown on
     the score, cleared when another song is opened, never stored); the chord names stay. Everything drawn — the screen,
     PNG, PDF, the print — follows it. */
  var CHORD_PICK_VIEWS = ['staff', 'piano', 'jianpu', 'chords', 'arp', 'tab'];
  var cpSig = '';
  function updateChordPick() {
    const wrap = $('#menuChordPick');
    const show = !!state.song && CHORD_PICK_VIEWS.includes(state.view) && songHasChords(state.song);
    wrap.hidden = !show;
    if (!show) { cpSig = ''; return; }
    const list = R.diagramChords(state.song, renderOpts());
    const hid = list.filter(c => state.hiddenChords.has(c.key)).length;
    $('#btnChordPick').textContent = (hid ? `和弦圖 ${list.length - hid}/${list.length}` : '選和弦圖') + ' ▾';
    const sig = list.map(c => c.key + '=' + c.label).join('|');
    const box = $('#cpList');
    if (sig !== cpSig) {           // rebuild only when the song's chords changed (keeps the panel steady while ticking boxes)
      cpSig = sig; box.innerHTML = '';
      list.forEach(c => {
        const lab = document.createElement('label'); lab.className = 'cp-chip';
        const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.key = c.key;
        lab.appendChild(cb); lab.appendChild(document.createTextNode(c.label)); box.appendChild(lab);
      });
    }
    box.querySelectorAll('input').forEach(cb => { cb.checked = !state.hiddenChords.has(cb.dataset.key); cb.parentNode.classList.toggle('off', !cb.checked); });
    const guitarViews = state.view === 'chords' || state.view === 'arp' || state.view === 'tab';   // those draw diagrams by 按法, the others by 和弦顯示 / 本首和弦圖
    const diagOn = guitarViews ? state.fingerStyle === 'diagram' : (state.chordBand || state.chordStyle === 'diagram');
    $('#cpNote').textContent = diagOn ? '只影響按法圖；和弦名稱照樣顯示。換歌或重開會還原成全部顯示。'
      : '現在沒有畫按法圖：選「和弦名＋按法圖」或勾「本首和弦圖」之後，這裡的選擇才看得到。';
  }
  $('#menuChordPick .dd').addEventListener('click', e => e.stopPropagation());   // ticking a box keeps the panel open
  $('#cpList').addEventListener('change', e => {
    const cb = e.target.closest('input[data-key]'); if (!cb) return;
    if (cb.checked) state.hiddenChords.delete(cb.dataset.key); else state.hiddenChords.add(cb.dataset.key);
    renderNow();
  });
  $('#cpAll').addEventListener('click', () => { state.hiddenChords.clear(); renderNow(); });
  $('#cpNone').addEventListener('click', () => { R.diagramChords(state.song, renderOpts()).forEach(c => state.hiddenChords.add(c.key)); renderNow(); });
  el.optLyrics.addEventListener('change', () => { state.lyrics = el.optLyrics.checked; renderNow(); });
  el.selZoom.addEventListener('change', () => { state.zoom = el.selZoom.value; applyZoom(); });
  // 密度: the display density of 原稿排版, or (a preset is active) that preset's density — an undoable preset change
  $('#selDensity').addEventListener('change', e => {
    const v = e.target.value, p = activePreset();
    if (!p) { state.density = v; renderNow(); return; }
    changeLayouts(() => { const l = LY.find(state.layouts, p.name); if (l) l.density = v === 'auto' ? 'auto' : +v; }, `排版方案「${p.name}」密度改成「${v === 'auto' ? '自動' : densityLabel(v)}」`);
  });
  $('#selChart').addEventListener('change', e => { state.chartStyle = e.target.value; renderNow(); });
  /** the key the music actually sounds in: 譜面調 + Capo */
  function soundKeyName() { const shown = shownKeyName(); return state.capo ? T.transposeKey(T.parseKey(shown), state.capo).name : shown; }
  $('#btnApplyKey').addEventListener('click', () => {
    if (!state.song) return;
    const semis = state.key ? T.keyDistance(state.song.key, T.parseKey(state.key)) : 0;
    const capo = state.capo, fileCapo = state.song.meta.capo || 0;
    if (!semis && capo === fileCapo) { toast('目前沒有移調或 Capo，文字不需要變更'); return; }
    state.dirtyApply = el.editor.value;
    // the text becomes the score as shown: key + chords in 譜面調; a capo is kept as `capo: N` (you hear 譜面調 + N)
    let txt = semis ? P.transposeText(el.editor.value, semis) : el.editor.value;
    txt = txt.replace(/^capo-mode\s*:.*\r?\n?/m, '').replace(/^capo\s*:.*\r?\n?/m, '');
    if (capo) txt = txt.replace(/^(\s*key\s*:.*)$/m, `$1\ncapo: ${capo}`);
    toast(capo ? `已寫入：key ${T.prettyChordName(shownKeyName())}（和弦照這個調按）、capo: ${capo}，聽起來 ${T.prettyChordName(soundKeyName())}` : `已把移調寫進文字：key ${T.prettyChordName(shownKeyName())}`, 3500);
    el.editor.value = txt;
    state.key = ''; el.selCapo.value = String(capo);
    $('#btnUndoApply').style.display = '';
    renderNow();
  });
  $('#btnUndoApply').addEventListener('click', () => { if (state.dirtyApply != null) { el.editor.value = state.dirtyApply; state.dirtyApply = null; $('#btnUndoApply').style.display = 'none'; renderNow(); } });

  /* ---------- import menu ---------- */
  $('#menuImport').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'builtin') builtinList().then(list => { const it = list.find(x => x.id === b.dataset.id); if (it) openBuiltin(it); });
    else if (act === 'new') { openSongText(NEW_SONG); }
    else if (act === 'open-file') $('#fileOpen').click();
    else if (act === 'read-image') openImport();
  });
  /** undo stacks / trial chord overrides belong to the previous song: drop them when another song replaces the text */
  function resetSongUndo() {
    state.dirtyApply = null; $('#btnUndoApply').style.display = 'none';
    state.substUndo = []; $('#btnSubstUndo').disabled = true;
    if (window.MstEdit && window.MstEdit.resetUndo) window.MstEdit.resetUndo();
    if (state.chordOverride) { state.chordOverride = null; if (PR.player.running) PR.stop(); }
  }
  /** open text in the editor; applies the file's v2 display hints (views, capo, transpose-display); an old capo-mode: shape text is converted first */
  function openSongText(text, view) {
    { const mc = P.migrateCapoText(text); if (mc.changed) { text = mc.text; toast('舊的 capo-mode 已轉成新規則：和弦照譜顯示、聲音 = 譜面調 + Capo（記得存檔）', 4000); } }
    el.editor.value = text; state.libId = null; state.verified = null; state.savedText = null; state.hiddenChords.clear(); state.key = ''; state.capo = 0; el.selCapo.value = '0'; state.sourceImages = [];
    setLayoutsFrom(null, null);
    resetSongUndo();
    let hint = null;
    try { hint = P.parse(text); } catch (e) { hint = null; }
    if (hint) {
      if (hint.transposeDisplay) state.key = T.transposeKey(hint.key, hint.transposeDisplay).name;
      // `capo: N` in the file: the chords are what you press (譜面調 = key), it sounds N higher
      const fc = hint.meta.capo || 0;
      if (fc > 0 && fc <= 9) state.capo = fc;
      if (!view && hint.views && hint.views.length) view = hint.views[0];
      state.song = hint;
    }
    fillKeySelect();
    if (state.mode === 'practice') setMode('edit');
    if (view && VIEW_ORDER.includes(view)) setView(view);
    renderNow();
    if (window.innerWidth <= 860) showMobile('preview');
  }
  /* built-in songs: MstApi.examples() (Flask /api/examples, else data/examples/index.json + data/examples/local/index.json; local items carry local: true) */
  let _builtin = null;
  async function builtinList() {
    if (_builtin) return _builtin;
    if (STANDALONE) return (_builtin = []);
    try { _builtin = await API.examples(); } catch (e) { _builtin = []; }
    return _builtin;
  }
  async function openBuiltin(item) {
    try {
      const text = await API.example(item);
      openSongText(String(text).trim() + '\n', item.view || null);
      toast('已開啟 ' + item.title);
    } catch (e) { toast('無法載入 ' + item.title); }
  }
  async function fillExampleMenu() {
    const list = await builtinList();
    const menu = $('#exampleMenu'); menu.innerHTML = '';
    if (!list.length) { const b = document.createElement('button'); b.disabled = true; b.textContent = '（沒有內建譜例）'; menu.appendChild(b); return; }
    list.forEach(it => { const b = document.createElement('button'); b.dataset.act = 'builtin'; b.dataset.id = it.id; b.textContent = `${it.local ? '［本機］' : ''}${it.title}${it.subtitle ? '（' + it.subtitle + '）' : ''} · ${T.prettyChordName(it.key || '')}`; menu.appendChild(b); });
  }
  $('#fileOpen').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    if (isPackageFile(f)) { e.target.value = ''; importPackageFile(f); return; }
    const txt = await f.text();
    loadTextFile(txt, f.name);
    e.target.value = '';
  });
  function loadTextFile(txt, name) {
    let mst = txt;
    if (/<html/i.test(txt)) {
      const m = new RegExp(reEsc(EMB_OPEN) + '([\\s\\S]*?)' + reEsc(SCRIPT_END)).exec(txt);
      if (!m) { toast('這個 HTML 裡沒有 MuSheefacT 樂譜資料'); return; }
      mst = m[1].replace(/<\\\//g, '</');
    }
    openSongText(mst.trim() + '\n');
    toast('已開啟 ' + name);
  }
  // drag & drop onto the editor / preview
  ['dragover', 'drop'].forEach(ev => document.addEventListener(ev, e => {
    if (ev === 'dragover') { e.preventDefault(); return; }
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length) return;
    if (files.every(f => /^image\//.test(f.type))) { openImport(files); return; }
    if (isPackageFile(files[0])) { importPackageFile(files[0]); return; }
    files[0].text().then(t => loadTextFile(t, files[0].name));
  }));

  /* ---------- reader (image → mst): queue of songs, see readqueue.js ---------- */
  // 完成後自動存進曲庫: on unless the user turned it off (remembered in localStorage 'mst.rqAutoSave' = '0'|'1')
  const chkAutoSave = $('#chkRqAutoSave');
  try { chkAutoSave.checked = localStorage.getItem('mst.rqAutoSave') !== '0'; } catch (e) { chkAutoSave.checked = true; }
  chkAutoSave.addEventListener('change', () => { try { localStorage.setItem('mst.rqAutoSave', chkAutoSave.checked ? '1' : '0'); } catch (e) { } });
  const RQ = window.MstReadQueue.init({
    API, toast,
    config: () => CFG,
    autoSave: () => chkAutoSave.checked,
    async openResult(r) {
      const append = r.append && el.editor.value.trim();
      if (append) el.editor.value = el.editor.value.replace(/\s+$/, '') + '\n\n' + r.text;
      else { el.editor.value = r.text; setLayoutsFrom(null, null); resetSongUndo(); }
      state.libId = append ? null : r.libId;
      state.sourceImages = append ? state.sourceImages.concat(r.images) : r.images;
      renderNow();
      const nIss = (state.song.issues || []).length + state.song.warnings.length;
      toast(`已開啟辨識結果：${state.song.notesCount} 個音符` + (nIss ? `，${nIss} 個地方請在「驗證」確認` : '') + (r.model ? `（${r.model}）` : ''), 4000);
      setMode('verify');
    },
  });
  function openImport(files) { RQ.open(files); }
  document.addEventListener('paste', e => {
    const items = Array.from(e.clipboardData && e.clipboardData.items || []).filter(i => i.type.startsWith('image/'));
    if (!items.length) return;
    if (document.activeElement === el.editor) return;
    openImport(items.map(i => i.getAsFile()).filter(Boolean));
  });
  $('#btnVerifyRecheck').addEventListener('click', () => renderNow());

  /* ---------- export ---------- */
  async function saveBlob(blob, filename, previewUrl) {
    try {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('已下載 ' + filename);
      return true;
    } catch (e) { console.warn(e); }
    // fallback: show a preview to save manually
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
  const PNG_MAX_SIDE = 32000, PNG_MAX_PIXELS = 150e6;
  const pngScale = () => { const v = +(CFG && CFG.export && CFG.export.png && CFG.export.png.scale); return v >= 1 && v <= 10 ? v : 6; };
  /** SVG pages stacked into one PNG -> { blob, scale }. Browsers cap the canvas size (phones far lower than
   *  desktops), so the scale starts within the limits above and steps down until the browser accepts it. */
  async function renderPng(svgs) {
    const size = (s, side) => parseFloat(s.getAttribute(side)) || s.viewBox.baseVal[side];
    const w = Math.max(...svgs.map(s => size(s, 'width'))), h = svgs.reduce((a, s) => a + size(s, 'height'), 0);
    let scale = Math.min(pngScale(), PNG_MAX_SIDE / h, PNG_MAX_SIDE / w, Math.sqrt(PNG_MAX_PIXELS / (w * h)));
    for (; scale >= 0.5; scale *= 0.75) {
      try {
        const out = document.createElement('canvas'); out.width = Math.round(w * scale); out.height = Math.round(h * scale);
        const ctx = out.getContext('2d'); let y = 0;
        for (const s of svgs) { const c = pageCanvas(s, scale); ctx.drawImage(c, 0, y); y += c.height; c.width = c.height = 0; }
        const blob = await canvasToBlob(out);
        out.width = out.height = 0;
        if (blob) return { blob, scale };
      } catch (e) { console.warn(e); }
    }
    throw new Error('圖片太大，瀏覽器畫不出來');
  }
  async function savePng(svgs, filename) {
    try {
      const { blob, scale } = await renderPng(svgs);
      const ok = await saveBlob(blob, filename);
      if (ok && scale < pngScale() - 0.01) toast(`已下載 ${filename}（圖太大，解析度自動降為 ${scale.toFixed(1)} 倍）`, 4000);
      return ok;
    } catch (e) { toast('匯出失敗：' + e.message); return false; }
  }
  async function exportPngPages() {
    if (!state.pages.length) return;
    const base = safeName(state.song.meta.title) + (state.key ? '_' + state.key : '') + '_' + state.view;
    for (let i = 0; i < state.pages.length; i++) {
      if (!await savePng([state.pages[i]], `${base}${state.pages.length > 1 ? '_p' + (i + 1) : ''}.png`)) break;
    }
  }
  async function exportPngLong() {
    if (!state.pages.length) return;
    await savePng(state.pages, safeName(state.song.meta.title) + '_' + state.view + '_long.png');
  }
  // tag strings are assembled at runtime so that this source never contains them literally
  const EMB_OPEN = '<scr' + 'ipt id="mst-embedded" type="text/plain">';
  const SCRIPT_END = '</scr' + 'ipt>';
  const META_STANDALONE = '<meta name="musheefact-' + 'standalone" content="1">';
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
  const jsonScript = (id, obj) => '<scr' + 'ipt type="application/json" id="' + id + '">' + JSON.stringify(obj).replace(/</g, '\\u003c') + SCRIPT_END;
  /** single-file offline HTML: inline CSS + scripts (VexFlow too when reachable) + data tables/config as JSON + the .mst text */
  async function buildStandaloneHtml() {
    let html = PRISTINE_HTML;
    if (STANDALONE) {
      // already a standalone file: only swap the embedded song
      html = html.replace(new RegExp(reEsc(EMB_OPEN) + '[\\s\\S]*?' + reEsc(SCRIPT_END)), () => EMB_OPEN + '\n' + el.editor.value.replace(/<\/script/gi, '<\\/script') + '\n' + SCRIPT_END);
      return html;
    }
    html = html.replace(new RegExp(reEsc(EMB_OPEN) + '[\\s\\S]*?' + reEsc(SCRIPT_END) + '\\s*', 'g'), '');
    html = html.replace(/<script type="application\/json" id="mst-data-[\w-]+">[\s\S]*?<\/script>\s*/g, '');
    html = html.replace(new RegExp(reEsc(META_STANDALONE) + '\\s*', 'g'), '');
    const data = el.editor.value.replace(/<\/script/gi, '<\\/script');
    let inject = META_STANDALONE + '\n' + EMB_OPEN + '\n' + data + '\n' + SCRIPT_END + '\n';
    // data tables + public config, so the file works offline (MstApi reads #mst-data-*)
    const cfg = Object.assign({}, CFG || {}); delete cfg.ai;
    inject += jsonScript('mst-data-config', cfg) + '\n';
    for (const n of API.DATA_NAMES) inject += jsonScript('mst-data-' + n, await API.data(n)) + '\n';
    try { const spec = await API.spec(); if (spec) inject += '<scr' + 'ipt type="text/markdown" id="mst-spec">' + spec.replace(/<\/script/gi, '<\\/script') + SCRIPT_END + '\n'; } catch (e) { }
    html = html.replace('</head>', () => inject + '</head>');
    // inline the stylesheet
    const links = Array.from(html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)).map(m => m[1]).filter(h => !/^https?:/.test(h));
    for (const href of links) {
      let css = '';
      try { css = await (await fetch(href)).text(); } catch (e) { throw new Error('無法讀取 ' + href); }
      html = html.replace('<link rel="stylesheet" href="' + href + '">', () => '<style>/* ' + href + ' */\n' + css + '\n</style>');
    }
    // inline scripts (and VexFlow before them)
    const srcs = Array.from(html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g)).map(m => ({ tag: m[0], src: m[1] }));
    let vfCode = '';
    const vfSrc = API.state.vexflow && API.state.vexflow.src;
    if (vfSrc && vfSrc !== 'preloaded') { try { vfCode = await (await fetch(vfSrc)).text(); } catch (e) { vfCode = ''; } }
    let first = true;
    for (const it of srcs) {
      let code = '';
      try { code = await (await fetch(it.src)).text(); } catch (e) { throw new Error('無法讀取 ' + it.src); }
      code = code.replace(/<\/script/gi, '<\\/script');
      let inlined = '<scr' + 'ipt>/* ' + it.src + ' */\n' + code + '\n' + SCRIPT_END;
      if (first && vfCode) inlined = '<scr' + 'ipt>/* vexflow */\n' + vfCode.replace(/<\/script/gi, '<\\/script') + '\n' + SCRIPT_END + '\n' + inlined;
      first = false;
      html = html.replace(it.tag, () => inlined);
    }
    if (!vfCode) toast('提醒：VexFlow 無法內嵌，離線開啟時五線譜類視圖需要網路', 4000);
    return html;
  }
  async function exportHtml() {
    try {
      const html = await buildStandaloneHtml();
      await saveBlob(new Blob([html], { type: 'text/html' }), safeName(state.song && state.song.meta.title) + '.musheefact.html');
    } catch (e) { toast('匯出失敗：' + e.message); }
  }
  let _jspdf = null;
  function loadJsPdf() {
    if (_jspdf) return Promise.resolve(_jspdf);
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve((_jspdf = window.jspdf.jsPDF));
    return new Promise((res, rej) => {
      const j = CFG && CFG.vendor && CFG.vendor.jspdf;
      const src = j ? (j.mode === 'local' && j.local ? j.local.replace(/^\.?\/?static\//, '') : (j.cdn || j.url)) : null;
      if (!src) { rej(new Error('config.vendor.jspdf 未設定')); return; }
      const sc = document.createElement('script');
      sc.src = src;
      sc.onload = () => { if (window.jspdf && window.jspdf.jsPDF) res((_jspdf = window.jspdf.jsPDF)); else rej(new Error('jsPDF 載入失敗')); };
      sc.onerror = () => rej(new Error('無法載入 jsPDF（沒有網路？）'));
      document.head.appendChild(sc);
    });
  }
  async function exportPdf() {
    if (!state.pages.length) return;
    toast('正在產生 PDF…');
    let JsPDF;
    try { JsPDF = await loadJsPdf(); } catch (e) { toast(e.message + '：改用瀏覽器列印 → 另存 PDF（A4）', 4000); return printPdf(); }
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
  /** PDF without jsPDF: the print stylesheet lays out one A4 page per SVG page */
  function printPdf() {
    const prev = el.pages.style.transform;
    el.pages.style.transform = 'none';
    setTimeout(() => { window.print(); el.pages.style.transform = prev; applyZoom(); }, 60);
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
    else if (act === 'mstz') exportPackage();
    else if (act === 'copy-mst') { try { await navigator.clipboard.writeText(el.editor.value); toast('已複製'); } catch (err) { el.editor.select(); toast('請按 Ctrl/Cmd+C 複製'); } }
  });

  /** 歌曲包 .mstz (content + layouts + source images, docs/MST-SPEC.md §14): saved to the library first if needed */
  async function exportPackage() {
    if (!(await API.hasBackend())) { toast(API.library.NEED_SERVER, 4500); return; }
    try {
      if (!state.libId || el.editor.value !== state.savedText) await saveSong(true);
      if (!state.libId) return;
      const blob = await API.library.exportPackage(state.libId);
      await saveBlob(blob, safeName(state.song.meta.title) + '.mstz');
    } catch (e) { toast('匯出失敗：' + (e.message || e), 4000); }
  }
  /** a .mstz file → imported into the library (new id if taken) → opened like a library song */
  async function importPackageFile(f) {
    try {
      const rec = await API.library.importFile(f);
      openLibraryRecord(rec, rec.id, rec);
      const renamed = rec.requested_id && rec.requested_id !== rec.id ? `（id「${rec.requested_id}」已被占用，存成「${rec.id}」）` : '';
      toast(`已匯入曲庫並開啟：${rec.title || rec.id}${renamed}`, renamed ? 4500 : 2600);
    } catch (e) { toast('無法匯入 ' + f.name + '：' + (e.message || e), 5000); }
  }
  function isPackageFile(f) { return /\.mstz$/i.test(f.name || ''); }
  /** open a library record in the editor (text, source images, verified state); verifiedFrom = record carrying verified* */
  function openLibraryRecord(full, id, verifiedFrom) {
    openSongText(full.mst || full.text || '');
    state.libId = id; state.sourceImages = API.library.imageUrls(full, id);
    state.savedText = el.editor.value; setVerifiedFrom(verifiedFrom || full, el.editor.value);
    setLayoutsFrom(full.layout_presets, full.active_layout); // 排版方案 + the one in use (MST-SPEC §14.3)
    renderNow();
  }

  /* ---------- library (db) ---------- */
  async function saveSong(quiet) {
    if (!state.song) return;
    const title = state.song.meta.title || '未命名';
    const rec = { title, key: state.song.key.name, mst: el.editor.value, id: state.song.meta.id || undefined,
      layout_presets: { version: LY.VERSION, layouts: state.layouts.layouts }, active_layout: state.activeLayout }; // the song's 排版方案 go with it
    // only newly added images (data URLs) are uploaded; images already in the library are referenced by URL and kept server-side
    const imgs = state.sourceImages.filter(u => typeof u === 'string' && /^data:/.test(u)); const bytes = imgs.reduce((a, u) => a + u.length, 0);
    if (imgs.length && bytes < 900000) rec.images = imgs;
    try {
      const r = await API.library.save(state.libId, rec);
      state.libId = r.id; state.savedText = rec.mst;
      setVerifiedFrom(r, rec.mst);
      if (state.layoutsUnsaved) { state.layoutsUnsaved = false; showLayoutSaved('排版已儲存'); }
      if (quiet !== true) toast((r.source === 'api' ? `已存到曲庫：${title}` : `已存到本機曲庫（此瀏覽器）：${title}`) + (r.verified && r.verifiedStale ? '（人工檢查標記需要重新確認）' : ''));
      fillVerifyList(); updateTitleInfo();
    } catch (e) { toast('儲存失敗：' + (e.message || e)); if (quiet === true) throw e; }
  }
  $('#btnSaveLib').addEventListener('click', () => saveSong());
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
        const sm = document.createElement('small'); sm.textContent = (it.key ? 'Key ' + T.prettyChordName(it.key) : '') + (it.view === 'chords' ? ' · 和弦譜（無旋律）' : ' · 旋律＋和弦') + (it.local ? ' · 本機（data/examples/local）' : '');
        t.appendChild(b); t.appendChild(sm);
        const bo = document.createElement('button'); bo.className = 'btn small'; bo.textContent = '開啟';
        bo.addEventListener('click', () => { openBuiltin(it); closeModal('#mLib'); });
        d.appendChild(t); d.appendChild(bo); bl.appendChild(d);
      });
    });
    try {
      const r = await API.library.list();
      const libPath = CFG && CFG.library && CFG.library.path;
      note.textContent = r.source === 'api' ? `本機曲庫（${libPath || '伺服器的曲庫資料夾'}）· ${r.items.length} 首` : `瀏覽器曲庫（只存在這個瀏覽器；連上 MuSheefacT 伺服器時會改存到伺服器的曲庫資料夾）· ${r.items.length} 首`;
      if (libPath) note.title = '曲庫資料夾在程式資料夾外面，更新程式不會動到它；要換位置，在 config.local.json 設 paths.library';
      if (!r.items.length) list.innerHTML = '<div class="lib-item"><div class="t"><small>還沒有歌。按左上方「💾 儲存」把目前的歌存進來。</small></div></div>';
      r.items.forEach(it => {
        const d = document.createElement('div'); d.className = 'lib-item';
        const t = document.createElement('div'); t.className = 't';
        const b = document.createElement('b'); b.textContent = it.title || it.id || '未命名';
        const upd = it.updatedAt || it.updated_at || it.mtime;
        const sm = document.createElement('small'); sm.textContent = `${it.key ? 'Key ' + it.key + ' · ' : ''}${upd ? new Date(typeof upd === 'number' && upd < 1e12 ? upd * 1000 : upd).toLocaleString() : ''}`;
        const vb = document.createElement('span'); vb.className = 'vbadge ' + (it.verified ? (it.verifiedStale ? 'stale' : 'ok') : 'no');
        vb.textContent = it.verified ? (it.verifiedStale ? '⚠️ 確認後有修改' : '✅ 人工檢查通過') : '未人工確認';
        vb.title = it.verified ? '確認於 ' + new Date(it.verifiedAt).toLocaleString() : '開啟後在「驗證」分頁對照原稿，再標記人工檢查通過';
        b.appendChild(vb);
        t.appendChild(b); t.appendChild(sm);
        const bo = document.createElement('button'); bo.className = 'btn small'; bo.textContent = '開啟';
        bo.addEventListener('click', async () => {
          try {
            const full = it.mst || it.text ? it : await API.library.get(it.id);
            openLibraryRecord(full, it.id, full.verified != null ? full : it);
            closeModal('#mLib');
          } catch (e) { toast('無法開啟：' + (e.message || e)); }
        });
        const bd = document.createElement('button'); bd.className = 'btn small ghost'; bd.textContent = '刪除';
        bd.addEventListener('click', async () => {
          if (!confirmInline(bd)) return;
          try { await API.library.remove(it.id); d.remove(); if (state.libId === it.id) state.libId = null; }
          catch (e) { toast('刪除失敗：' + (e.message || e)); }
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
  $('#btnSpec').addEventListener('click', async () => {
    $('#specBody').innerHTML = '<p class="note">載入中…</p>'; openModal('#mSpec');
    try { $('#specBody').innerHTML = mdToHtml(await API.spec()); } catch (e) { const pe = document.createElement('p'); pe.textContent = '（規格載入失敗：' + (e.message || e) + '）'; $('#specBody').innerHTML = ''; $('#specBody').appendChild(pe); }
  });
  /* ---------- settings (read-only view of the public config) ---------- */
  $('#btnSettings').addEventListener('click', async () => {
    const c = CFG || {};
    const esc = v => String(v == null ? '—' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const row = (k, v, raw) => `<tr><th>${esc(k)}</th><td>${raw ? v : esc(v)}</td></tr>`;
    const ai = c.ai || {}, vf = (c.vendor && c.vendor.vexflow) || {}, st = API.state;
    const models = ai.model ? Object.keys(ai.model).map(k => `${k}: <code>${esc(ai.model[k])}</code>`).join('<br>') : '—';
    let provs = '';
    const pv = await API.providers();
    if (pv) { const arr = Array.isArray(pv) ? pv : (pv.providers || []); provs = arr.map(p => `<code>${esc(p.name || p.id)}</code> ${p.available === false ? '<span class="cfg-bad">不可用</span>' : '<span class="cfg-ok">可用</span>'}${p.vision || p.supports_images ? ' · 圖片' : ''}`).join('<br>'); }
    const dataSrc = Object.keys(st.dataSource).map(k => `${k}: <code>${esc(st.dataSource[k])}</code>`).join('<br>');
    $('#settingsBody').innerHTML = '<table class="cfg-table">' +
      row('版本', c.version || '—') +
      (c.library && c.library.path ? row('曲庫資料夾', `<code>${esc(c.library.path)}</code>${c.library.default ? '' : '（config paths.library 自訂）'}`, true) : '') +
      row('伺服器', (c.server ? `${c.server.host || '127.0.0.1'}:${c.server.port || '—'}` : '—') + (st.backend ? '（已連線）' : '（未連線：靜態模式）')) +
      row('設定來源', `<code>${esc(st.configSource)}</code>`, true) +
      row('AI provider', ai.provider || '—') +
      row('支援圖片（讀圖）', ai.vision === false || ai.supports_images === false ? '否' : (ai.provider ? '是' : '—')) +
      row('模型', models, true) +
      (provs ? row('可用的 provider', provs, true) : '') +
      row('VexFlow', `模式 <code>${esc(vf.mode)}</code>；CDN <code>${esc(vf.cdn)}</code>；本機 <code>${esc(vf.local)}</code><br>實際載入：${st.vexflow && st.vexflow.ok ? '<span class="cfg-ok">' + esc(st.vexflow.src) + '</span>' : '<span class="cfg-bad">未載入</span>'}`, true) +
      row('字型', c.render && c.render.fonts ? `${c.render.fonts.sans} / ${c.render.fonts.serif}` : '—') +
      row('預設視圖', c.render ? c.render.default_view : '—') +
      row('簽名', c.render ? c.render.signature : '—') +
      row('練習預設', c.practice ? `♩=${c.practice.default_bpm}、預備拍 ${c.practice.count_in ? '開' : '關'}` : '—') +
      row('資料來源', dataSrc || '—', true) + '</table>';
    $('#btnCheckUpdate').style.display = STANDALONE || !st.backend ? 'none' : '';
    $('#updateResult').textContent = STANDALONE || !st.backend ? '' : (lastUpdate ? updateSummary(lastUpdate) : '');
    openModal('#mSettings');
  });
  /* ---------- update check (GET /api/update; server caches it, so this is cheap) ---------- */
  let lastUpdate = null;
  function updateSummary(u) {
    if (!u) return '';
    if (u.newer) return `有新版本 v${u.latest}（目前 v${u.current}）`;
    if (u.disabled) return '自動檢查已關閉（config update.check）';
    if (u.latest) return `已是最新版本（v${u.current}）`;
    return '查不到最新版本' + (u.error ? '：' + u.error : '');
  }
  function showUpdate(u) {
    lastUpdate = u;
    const pill = $('#updatePill');
    if (!u || !u.newer) { pill.hidden = true; return; }
    pill.hidden = false; pill.textContent = `有新版本 v${u.latest}`; pill.title = '按一下看怎麼更新';
    if (lsGet('mst.updateSeen') !== u.latest) { toast(`MuSheefacT 有新版本 v${u.latest}（頁尾可看怎麼更新）`, 5000); lsSet('mst.updateSeen', u.latest); }
  }
  function openUpdateDialog() {
    const u = lastUpdate || {};
    $('#updateTitle').textContent = u.newer ? `有新版本 v${u.latest}` : '更新';
    const body = $('#updateBody'); body.textContent = `目前版本 v${u.current || (CFG && CFG.version) || '?'}。`;
    if (u.url) { const a = document.createElement('a'); a.href = u.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '到 GitHub 看這一版'; body.appendChild(document.createTextNode(' ')); body.appendChild(a); }
    $('#updateNotes').textContent = u.notes ? '更新內容：\n' + u.notes : '';
    // installed version (Windows installer): a new Setup exe instead of update.bat
    const inst = !!u.installed;
    $('#updateHowSource').hidden = inst; $('#updateHowInstalled').hidden = !inst;
    if (inst) {
      $('#updateDownload').href = u.download_url || u.url || '#';
      const a = $('#updateInstaller'); a.hidden = !(u.installer && u.installer.url);
      if (!a.hidden) a.href = u.installer.url;
    }
    openModal('#mUpdate');
  }
  $('#updatePill').addEventListener('click', openUpdateDialog);
  $('#btnCheckUpdate').addEventListener('click', async () => {
    const out = $('#updateResult'); out.textContent = '檢查中…';
    const u = await API.update(true);
    if (!u) { out.textContent = '沒有連上伺服器，無法檢查'; return; }
    showUpdate(u); out.textContent = updateSummary(u);
    if (u.newer) openUpdateDialog();
  });
  async function autoCheckUpdate() {
    if (STANDALONE || !CFG || !(CFG.update && CFG.update.check) || !API.state.backend) return;
    try { showUpdate(await API.update(false)); } catch (e) { /* quiet */ }
  }
  /** one-time notices from the server (e.g. the library moved, or two libraries need a decision) */
  function showServerNotices() {
    const list = (CFG && CFG.notices) || [];
    let seen = [];
    try { seen = JSON.parse(lsGet('mst.noticesSeen') || '[]'); } catch (e) { seen = []; }
    const fresh = list.filter(n => n && n.id && !seen.includes(n.id));
    if (!fresh.length) return;
    toast(fresh.map(n => (n.level === 'warn' ? '⚠️ ' : '') + n.message).join('\n'), 12000);
    lsSet('mst.noticesSeen', JSON.stringify(seen.concat(fresh.map(n => n.id)).slice(-50)));
  }
  /* ---------- practice mode ---------- */
  function fillPatternSelect() {
    const sel = el.selPattern; const cur = sel.value;
    sel.innerHTML = '';
    const add = (parent, v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; parent.appendChild(o); };
    add(sel, '', '無（整拍伴奏）');
    const song = state.song;
    if (song && hasFilePattern(song)) add(sel, 'file', '譜上指定：' + (song.meta.arp ? '分散 ' + song.meta.arp : song.meta.strum ? '刷法 ' + song.meta.strum : '依段落／行設定'));
    const tsig = song ? song.time : { num: 4, den: 4 };
    const g1 = document.createElement('optgroup'); g1.label = '刷法（Strum）';
    PT.RHYTHMS.filter(r => PT.fits(r, tsig)).forEach(r => add(g1, 'r:' + r.id, r.name + '  ' + r.s));
    const g2 = document.createElement('optgroup'); g2.label = '分散和弦（Arpeggio）';
    PT.PICKS.filter(p => PT.fits(p, tsig)).forEach(p => add(g2, 'p:' + p.id, p.name));
    sel.appendChild(g1); sel.appendChild(g2);
    add(sel, 'custom', '自訂…');
    // default to the file's own pattern (譜上指定) until the user picks something else
    sel.value = (cur || state.patternTouched) && Array.from(sel.options).some(o => o.value === cur) ? cur : (song && hasFilePattern(song) ? 'file' : '');
    state.pattern = sel.value;
    el.inpPatternCustom.style.display = state.pattern === 'custom' ? '' : 'none';
  }
  /** the file carries a pattern somewhere: header, a section @strum/@arp, or a line-level strum:/arp: */
  function hasFilePattern(song) {
    if (song.meta.strum || song.meta.arp) return true;
    return song.sections.some(sec => (sec.attrs && (sec.attrs.strum || sec.attrs.arp)) || sec.lines.some(l => l.strum || l.arp));
  }
  /** 譜上指定 for one measure: line strum:/arp: → section @strum/@arp → header (spec §7.4) */
  function filePatternFor(m) {
    const song = state.song; if (!song) return null;
    const line = m.line || {}, sec = m.sec || {};
    const a = sec.attrs || {};
    const str = line.arp || line.strum || a.arp || a.strum || song.meta.arp || song.meta.strum;
    return str ? parseCustomPattern(str) : null;
  }
  /** guitar views: a line/section strum:/arp: override is drawn on that line while the selection is 譜上指定 / default */
  function linePatternFor(line, sec) {
    if (state.pattern && state.pattern !== 'file') return null;
    const kind = state.view === 'arp' ? 'arp' : 'strum';
    const a = (sec && sec.attrs) || {};
    const str = line[kind] || a[kind];
    if (!str) return null;
    const p = parseCustomPattern(str);
    return p && p.kind === kind ? p : null;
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
    if (state.practice) { fillPatternSelect(); fillLoopSections(); if (!el.inpBpm.dataset.touched) setBpmUi((state.song && state.song.meta.tempo) || (CFG && CFG.practice && CFG.practice.default_bpm) || 80); }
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
  function setBpmUi(v) { v = Math.max(30, Math.min(240, Math.round(v))); el.inpBpm.value = v; el.rngBpm.value = v; PR.setBpm(v); if (FOCUS.on) syncFocusBar(); }
  el.inpBpm.addEventListener('change', () => { el.inpBpm.dataset.touched = '1'; setBpmUi(+el.inpBpm.value || 80); });
  el.rngBpm.addEventListener('input', () => { el.inpBpm.dataset.touched = '1'; setBpmUi(+el.rngBpm.value); });
  let taps = [];
  $('#btnTap').addEventListener('click', () => {
    const now = performance.now(); taps = taps.filter(t => now - t < 3000); taps.push(now);
    if (taps.length >= 2) { const iv = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); setBpmUi(60000 / iv); el.inpBpm.dataset.touched = '1'; }
  });
  el.selPattern.addEventListener('change', () => { state.patternTouched = true; state.pattern = el.selPattern.value; el.inpPatternCustom.style.display = state.pattern === 'custom' ? '' : 'none'; fillViewPatternSelect(); renderNow(); });
  el.inpPatternCustom.addEventListener('input', () => scheduleRender(400));
  $('#optPatternOnScore').addEventListener('change', e => { state.patternOnScore = e.target.checked; renderNow(); });
  ['optLoop', 'optCountIn', 'optMetro', 'optChordSound', 'optMelody', 'optRepeats', 'selTone', 'selLoopSec'].forEach(id => $('#' + id).addEventListener('change', () => {
    PR.player.loop = $('#optLoop').checked; PR.player.metro = $('#optMetro').checked; PR.player.chord = $('#optChordSound').checked; PR.player.melody = $('#optMelody').checked; PR.player.tone = $('#selTone').value;
    if ((id === 'selLoopSec' || id === 'optRepeats') && PR.player.running) restartPlayback(false);
  }));
  $('#rngVol').addEventListener('input', e => A.setVolumes({ vol: e.target.value / 100 }));

  function buildTl() {
    const fileMode = state.pattern === 'file';
    const pat = fileMode ? null : (state.view === 'chords' || state.view === 'arp') ? viewPattern() : currentPattern();
    return PR.buildTimeline(state.song, { key: soundKeyName(), capoInKey: true, repeats: $('#optRepeats').checked, strum: pat && pat.kind === 'strum' ? pat : null, arp: pat && pat.kind === 'arp' ? pat : null, override: state.chordOverride || null, patternFor: fileMode ? filePatternFor : null, baseTempo: (CFG && CFG.practice && CFG.practice.default_bpm) || 80 });
  }
  function rangeOf(tl) {
    const v = el.selLoopSec.value;
    if (v !== '') { const secs = tl.sections.filter(s => String(s.si) === v); if (secs.length) return { from: secs[0].startTick, to: secs[0].endTick }; } // first run of that section
    return { from: 0, to: tl.total };
  }
  /** opt.countIn: force the count-in on/off (still only if 預備拍 is checked); default: only when starting from the range start */
  function startPlayback(fromTick, opt) {
    if (!state.song) return;
    A.unlock();
    const tl = buildTl();
    if (!tl.played.length) { toast('這份譜沒有可以播放的小節', 0, true); return; }
    const r = rangeOf(tl);
    const start = fromTick != null && fromTick >= r.from && fromTick < r.to ? fromTick : r.from;
    PR.start(state.song, tl, {
      bpm: +el.inpBpm.value || 80, startTick: start, loopFrom: r.from, endTick: r.to, loop: $('#optLoop').checked, countIn: $('#optCountIn').checked && (opt && opt.countIn != null ? !!opt.countIn : fromTick == null),
      metro: $('#optMetro').checked, chord: $('#optChordSound').checked, melody: $('#optMelody').checked, tone: $('#selTone').value, capo: state.capo, customChords: state.song.meta.chords,
      tailBeats: +$('#selTail').value || 0,
      cursorCb: drawCursor, onStop: () => { el.btnPlay.textContent = '▶ 播放'; el.btnPlay.classList.remove('on'); el.practiceNote.textContent = ''; },
    });
    el.btnPlay.textContent = '■ 停止'; el.btnPlay.classList.add('on');
    if (state.capo) toast(`Capo ${state.capo}：和弦照譜按（${T.prettyChordName(shownKeyName())} 指型），聽起來 ${T.prettyChordName(soundKeyName())}`, 2500);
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
    // 預備拍 (also before each repeat: the cursor is already back at the start) / 結尾留白 (it rests on the last measure)
    let note = null;
    if (cur.countIn) { const n = cur.beats || 4, f = Math.max(0, Math.min(1, cur.frac || 0)), k = Math.min(n, Math.floor(f * n) + 1); note = '預備拍 ' + '●'.repeat(k) + '○'.repeat(Math.max(0, n - k)); if (cur.tick == null) { el.practiceNote.textContent = note; return; } }
    else if (cur.tail) note = '結尾 ' + (cur.loop ? '・準備從頭再來' : '') + ' ' + '▮'.repeat(Math.max(1, Math.ceil((1 - (cur.frac || 0)) * 8)));
    const loc = PR.locate(cur.tl || PR.player.tl, cur.tick);
    if (!loc) return;
    const svg = spreadOn() ? spreadSlice(loc.page, loc.sysTop) : state.pages[loc.page]; if (!svg) return;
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
    if (FOCUS.on) focusCursor(svg, loc, r, bar);
    else bar.setAttribute('width', 0);
    if (sysKey !== lastSys) { lastSys = sysKey; scrollToSystem(svg, loc); }
    const pm = loc.pm;
    const chordAt = pm.chordAt ? pm.chordAt.filter(c => pm.start + c.tick <= cur.tick).pop() : null;
    el.practiceNote.textContent = note || ((chordAt && chordAt.parsed ? '♪ ' + T.prettyChordName(T.chordToString(chordAt.parsed)) : '') + (pm.sec && pm.sec.name ? '  ' + pm.sec.name : ''));
  }
  // 結尾留白: remembered in this browser (localStorage 'mst.tailBeats'); default config practice.tail_beats (8)
  $('#selTail').addEventListener('change', e => { lsSet('mst.tailBeats', e.target.value); if (PR.player.running) PR.player.tailBeats = +e.target.value || 0; });
  function scrollToSystem(svg, loc) {
    if (spreadOn()) { if (FOCUS.follow) spreadShow(+svg.dataset.spread); return; } // 左右兩欄: turn to the playing system
    const pane = el.panePreview;
    const scale = parseFloat((el.pages.style.transform.match(/scale\(([\d.]+)\)/) || [0, 1])[1]) || 1;
    const top = svg.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop + loc.sysTop * scale;
    const bottom = top + loc.sysH * scale;
    if (FOCUS.on) { // 純享: page-turn so the playing system sits in the upper-middle; paused while the player scrolls by hand
      if (!FOCUS.follow) return;
      const h = pane.clientHeight;
      if (FOCUS.fit === 'page') { // whole pages: turn to the page of the playing system
        const pageTop = svg.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - 8;
        if (Math.abs(pane.scrollTop - pageTop) > 4 && (top < pane.scrollTop || bottom > pane.scrollTop + h)) pane.scrollTo({ top: Math.max(0, pageTop), behavior: 'smooth' });
        return;
      }
      if (top < pane.scrollTop + h * 0.06 || bottom > pane.scrollTop + h * 0.62) pane.scrollTo({ top: Math.max(0, top - h * 0.2), behavior: 'smooth' });
      return;
    }
    if (top < pane.scrollTop + 10 || bottom > pane.scrollTop + pane.clientHeight - 10) pane.scrollTo({ top: Math.max(0, top - 40), behavior: 'smooth' });
  }

  /* ---------- 純享 (focus) mode: full-screen practice on top of 練習 ----------
     Only the score + a slim auto-hiding control strip. Uses the 練習 bar's settings (tempo, range, loop, count-in,
     metronome, sounds, pattern) as they are; clicking a measure plays from there; the cursor's system is kept in the
     upper-middle unless the player scrolls by hand. */
  const fx = { bar: $('#focusBar'), play: $('#fcPlay'), bpm: $('#fcBpm'), loop: $('#fcLoop'), range: $('#fcRange'), metro: $('#fcMetro'), fit: $('#fcFit'), spread: $('#fcSpread'), pager: $('#fcPager'), pg: $('#fcPg'), note: $('#fcNote') };
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  /** re-scale without losing the place: the page at the top edge stays there (snapPage: its top edge, for fit-page) */
  function keepScrollPlace(fn, snapPage) {
    const P = el.panePreview, top0 = P.getBoundingClientRect().top;
    let idx = -1, frac = 0, off = 0;
    state.pages.forEach((svg, i) => { const r = svg.getBoundingClientRect(); if (idx < 0 && r.bottom > top0 + 1) { idx = i; frac = Math.max(0, (top0 - r.top) / (r.height || 1)); off = Math.max(0, r.top - top0); } });
    fn();
    if (idx < 0 || spreadOn()) return;
    const r = state.pages[idx].getBoundingClientRect();
    P.scrollTop += snapPage ? r.top - top0 - 8 : r.top + frac * r.height - top0 - off;
  }
  /* --- 左右兩欄 (◫ / H): the score cut between systems into columns, two per screen, scaled so a landscape screen shows the
     whole song; a longer one gets several screens to turn. Each slice is an SVG in the page's own coordinates (viewBox),
     so the cursor, the measure box and clicks work as on the pages. Remembered in localStorage 'mst.focusSpread'. */
  FOCUS.spread = lsGet('mst.focusSpread') === '1';
  const SPREAD = { side: 18, gap: 10, padY: 8 }; // px left of / right of the staves (page px), between the columns, above and below
  const spreadOn = () => !!(FOCUS.on && FOCUS.spread && FOCUS.sp);
  function buildSpread() {
    const box = { w: Math.floor((el.panePreview.clientWidth - SPREAD.gap) / 2), h: el.panePreview.clientHeight - SPREAD.padY * 2 };
    const old = FOCUS.sp;
    if (old && old.pages === state.pages && old.box.w === box.w && old.box.h === box.h) return;
    const blocks = state.pages.blocks || [];
    // units: gaps and lone labels stay with the block after them (the last ones with the block before)
    const units = []; let open = [];
    blocks.forEach(b => { open.push(b); if (b.h >= 30) { units.push(open); open = []; } });
    if (open.length) { if (units.length) units[units.length - 1].push(...open); else units.push(open); }
    const w = R.PAGE.w - 2 * (R.PAGE.mx - SPREAD.side), x0 = R.PAGE.mx - SPREAD.side;
    const plan = window.MstLayouts.spreadColumns(units.map(u => u.reduce((a, b) => a + b.h, 0)), w, box);
    let wrap = $('#spread'); if (!wrap) { wrap = document.createElement('div'); wrap.id = 'spread'; wrap.className = 'spread'; el.panePreview.appendChild(wrap); }
    clearCursor(); wrap.innerHTML = '';
    const slices = [], cols = plan.cols.map(([a, b], ci) => {
      const col = document.createElement('div'); col.className = 'sp-col'; col.style.width = Math.round(w * plan.scale) + 'px';
      const runs = []; // consecutive blocks of one page
      units.slice(a, b).forEach(u => u.forEach(k => { const r = runs[runs.length - 1]; if (r && r[0].page === k.page) r.push(k); else runs.push([k]); }));
      runs.forEach(r => {
        const y0 = r[0].y, z = r[r.length - 1], h = z.y + z.h - y0;
        const svg = S.el('svg', { xmlns: S.NS, viewBox: `${x0} ${y0} ${w} ${h}`, width: w * plan.scale, height: h * plan.scale, class: 'mst-page', overflow: 'visible' });
        const g = r[0].g.parentNode.cloneNode(false); svg.appendChild(g);
        r.forEach(k => g.appendChild(k.g.cloneNode(true)));
        svg.dataset.spread = Math.floor(ci / 2);
        slices.push({ page: r[0].page, y0, y1: y0 + h, svg });
        col.appendChild(svg);
      });
      wrap.appendChild(col); return col;
    });
    FOCUS.sp = { pages: state.pages, box, plan, cols, slices, n: Math.max(1, Math.ceil(cols.length / 2)), i: -1 };
    lastSys = null;
    spreadShow(old && old.pages === state.pages && old.n === FOCUS.sp.n ? old.i : 0);
    focusRedrawCue(); syncFocusBar();
  }
  /** the start marker (←/→ while stopped) again, after the score was laid out anew */
  function focusRedrawCue() { if (PR.player.running || FOCUS.cue == null) return; const tl = buildTl(); if (tl) drawCursor({ tick: FOCUS.cue, tl }); }
  function spreadSlice(page, y) { const s = FOCUS.sp.slices.find(o => o.page === page && y >= o.y0 - 1 && y < o.y1); return s ? s.svg : null; }
  function spreadShow(i) {
    const sp = FOCUS.sp; if (!sp) return;
    i = Math.max(0, Math.min(sp.n - 1, i));
    if (i === sp.i) return;
    sp.i = i; sp.cols.forEach((c, k) => { c.style.display = Math.floor(k / 2) === i ? '' : 'none'; });
    fx.pg.textContent = `${i + 1}/${sp.n}`;
  }
  /** turn by hand: like scrolling, it pauses following the cursor for a moment while playing */
  function spreadTurn(d) { if (!spreadOn()) return; focusManualScroll(); spreadShow(FOCUS.sp.i + d); }
  /** show / hide the columns according to FOCUS.on + FOCUS.spread */
  function spreadSync() {
    const on = FOCUS.on && FOCUS.spread;
    document.body.classList.toggle('fc-spread', on);
    if (!on) { clearCursor(); FOCUS.sp = null; const w = $('#spread'); if (w) { w.classList.remove('on'); w.innerHTML = ''; } }
    applyZoom();
    if (on) $('#spread').classList.add('on');
  }
  function focusSpread() {
    FOCUS.spread = !FOCUS.spread; lsSet('mst.focusSpread', FOCUS.spread ? '1' : '0');
    spreadSync(); lastSys = null; focusFollowNow();
    focusRedrawCue();
    syncFocusBar(); focusWake();
  }
  let spWheelAt = 0, spTouch = null;
  el.panePreview.addEventListener('wheel', e => { // one notch (or one trackpad swipe) = one turn
    if (!spreadOn() || e.ctrlKey) return;
    e.preventDefault();
    const now = performance.now(), quiet = now - spWheelAt > 250; spWheelAt = now;
    if (quiet && Math.abs(e.deltaY || e.deltaX) > 3) spreadTurn((e.deltaY || e.deltaX) > 0 ? 1 : -1);
  }, { passive: false });
  el.panePreview.addEventListener('touchstart', e => { spTouch = spreadOn() && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
  el.panePreview.addEventListener('touchend', e => {
    if (!spTouch || !spreadOn()) return;
    const t = e.changedTouches[0], dx = t.clientX - spTouch.x, dy = t.clientY - spTouch.y; spTouch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) spreadTurn(dx < 0 ? 1 : -1);
  }, { passive: true });
  function enterFocus() {
    if (FOCUS.on) return;
    if (!state.song) { toast('先開一首歌，再進純享模式'); return; }
    if (state.mode !== 'practice') setMode('practice');
    $('#toast').classList.remove('show');
    Object.assign(FOCUS, { on: true, fs: false, cue: null, follow: true, top: false, topAt: 0 });
    document.body.classList.add('focus-mode'); document.body.classList.remove('fc-top', 'fc-idle');
    fx.bar.hidden = false;
    const de = document.documentElement, req = de.requestFullscreen || de.webkitRequestFullscreen;
    if (req && !fsEl()) { // if the browser says no, the in-page full-viewport layout (body.focus-mode) is all there is
      try { const p = req.call(de, { navigationUI: 'hide' }); if (p && p.then) p.then(() => { FOCUS.fs = !!fsEl(); }, () => { FOCUS.fs = false; }); } catch (e) { FOCUS.fs = false; }
    }
    keepScrollPlace(spreadSync);
    lastSys = null; syncFocusBar(); focusWake();
  }
  function exitFocus() {
    if (!FOCUS.on) return;
    FOCUS.on = false; FOCUS.cue = null; FOCUS.follow = true;
    clearTimeout(FOCUS.idleT); clearTimeout(FOCUS.followT);
    document.body.classList.remove('focus-mode', 'fc-top', 'fc-idle');
    fx.bar.hidden = true;
    if (fsEl()) { const ex = document.exitFullscreen || document.webkitExitFullscreen; try { const p = ex && ex.call(document); if (p && p.catch) p.catch(() => {}); } catch (e) { } }
    FOCUS.fs = false;
    if (!PR.player.running) { clearCursor(); el.practiceNote.textContent = ''; }
    else if (cursorEls[1]) cursorEls[1].setAttribute('width', 0);
    keepScrollPlace(spreadSync);
    lastSys = null;
  }
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(ev => document.addEventListener(ev, () => {
    if (fsEl()) { if (FOCUS.on) FOCUS.fs = true; }
    else if (FOCUS.on && FOCUS.fs) exitFocus(); // Esc / F11 / the browser's own exit
  }));
  function syncFocusBar() {
    if (!FOCUS.on) return;
    const playing = el.btnPlay.classList.contains('on');
    fx.play.textContent = playing ? '■' : '▶'; fx.play.classList.toggle('on', playing);
    if (document.activeElement !== fx.bpm) fx.bpm.value = el.inpBpm.value;
    fx.loop.classList.toggle('on', $('#optLoop').checked);
    const o = el.selLoopSec.selectedOptions[0]; fx.range.textContent = o ? o.textContent : '全曲';
    fx.metro.classList.toggle('on', $('#optMetro').checked);
    fx.spread.classList.toggle('on', FOCUS.spread); fx.fit.hidden = FOCUS.spread;
    fx.pager.hidden = !(spreadOn() && FOCUS.sp.n > 1);
    fx.fit.textContent = FOCUS.fit === 'page' ? '↕' : '↔';
    fx.fit.title = FOCUS.fit === 'page' ? '目前：整頁（P 換成適合寬度）' : '目前：適合寬度（P 換成整頁）';
  }
  new MutationObserver(syncFocusBar).observe(el.btnPlay, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(() => { fx.note.textContent = el.practiceNote.textContent; }).observe(el.practiceNote, { childList: true, characterData: true, subtree: true });
  el.practiceBar.addEventListener('change', syncFocusBar);
  el.practiceBar.addEventListener('input', syncFocusBar);
  /* the strip hides after 2.5 s without mouse movement; a tap on an empty spot shows / hides it */
  function focusWake() {
    if (!FOCUS.on) return;
    document.body.classList.remove('fc-idle');
    clearTimeout(FOCUS.idleT); FOCUS.idleT = setTimeout(focusSleep, 2500);
  }
  function focusSleep() {
    if (!FOCUS.on) return;
    if (fx.bar.matches(':hover') || document.activeElement === fx.bpm) { FOCUS.idleT = setTimeout(focusSleep, 2500); return; }
    document.body.classList.add('fc-idle');
  }
  document.addEventListener('pointermove', e => { if (FOCUS.on && e.pointerType === 'mouse' && (e.movementX || e.movementY)) focusWake(); });
  /* while the player scrolls by hand, stop following the cursor; pick it up again after 4 s or on the next play */
  function focusManualScroll() {
    if (!FOCUS.on) return;
    FOCUS.follow = false; clearTimeout(FOCUS.followT);
    FOCUS.followT = setTimeout(() => { FOCUS.follow = true; lastSys = null; }, 4000);
  }
  function focusFollowNow() { FOCUS.follow = true; clearTimeout(FOCUS.followT); lastSys = null; }
  el.panePreview.addEventListener('wheel', focusManualScroll, { passive: true });
  el.panePreview.addEventListener('touchmove', focusManualScroll, { passive: true });
  el.panePreview.addEventListener('mousedown', e => { if (e.target === el.panePreview) focusManualScroll(); }); // scrollbar drag
  /** the cursor's measure gets a soft box; the strip moves to the top edge if it would cover the playing system */
  function focusCursor(svg, loc, r, bar) {
    const b = loc.pm && loc.pm.m && loc.pm.m.m && loc.pm.m.m._box;
    if (b && b.page === loc.page) { bar.setAttribute('x', b.x0); bar.setAttribute('y', b.top); bar.setAttribute('width', Math.max(0, b.x1 - b.x0)); bar.setAttribute('height', Math.max(0, b.bottom - b.top)); }
    else bar.setAttribute('width', 0);
    const now = performance.now();
    if (fx.bar.hidden || now - (FOCUS.topAt || 0) < 1500) return;
    const cr = r.getBoundingClientRect(), fr = fx.bar.getBoundingClientRect();
    if (cr.bottom > fr.top - 8 && cr.top < fr.bottom + 8) { FOCUS.top = !FOCUS.top; FOCUS.topAt = now; document.body.classList.toggle('fc-top', FOCUS.top); }
  }
  /* measure boxes for click → tick: the renderer's m._box, or (chord-only lines) from the chord to the next one on the system */
  function focusBoxes(tl) {
    if (FOCUS.boxes && FOCUS.boxes.tl === tl && FOCUS.boxes.pages === state.pages) return FOCUS.boxes.list;
    const byKey = new Map(), pts = [];
    tl.played.forEach(pm => {
      const key = pm.m.m || pm.m.seg; if (!key || byKey.has(key)) return;
      let box = pm.m.m && pm.m.m._box ? pm.m.m._box : null;
      if (!box) { const a = PR.locate(tl, pm.start); if (a) { box = { page: a.page, x0: a.x - 6, x1: null, top: a.sysTop, bottom: a.sysTop + a.sysH }; pts.push(box); } }
      byKey.set(key, box);
    });
    pts.forEach(b => {
      const nx = pts.filter(o => o !== b && o.page === b.page && Math.abs(o.top - b.top) < 2 && o.x0 > b.x0).map(o => o.x0);
      b.x1 = nx.length ? Math.min(...nx) : R.PAGE.w - R.PAGE.mx;
    });
    const list = [];
    tl.played.forEach(pm => { const box = byKey.get(pm.m.m || pm.m.seg); if (box) list.push({ pm, box }); });
    FOCUS.boxes = { tl, pages: state.pages, list };
    return list;
  }
  function pagePoint(e) {
    if (spreadOn()) {
      const s = FOCUS.sp.slices.find(o => o.svg.contains(e.target)); if (!s) return null;
      const r = s.svg.getBoundingClientRect(), vb = s.svg.viewBox.baseVal; if (!r.width) return null;
      return { page: s.page, x: vb.x + (e.clientX - r.left) * vb.width / r.width, y: vb.y + (e.clientY - r.top) * vb.height / r.height };
    }
    const svg = state.pages.find(s => s.contains(e.target)); if (!svg) return null;
    const rc = svg.getBoundingClientRect(); if (!rc.width) return null;
    return { page: state.pages.indexOf(svg), x: (e.clientX - rc.left) * R.PAGE.w / rc.width, y: (e.clientY - rc.top) * R.PAGE.h / rc.height };
  }
  function focusHits(tl, p) {
    const list = focusBoxes(tl).filter(o => o.box.page === p.page);
    let hits = list.filter(o => p.x >= o.box.x0 && p.x <= o.box.x1 && p.y >= o.box.top && p.y <= o.box.bottom);
    if (!hits.length) { // a little slack above / below a system (chords, lyrics)
      const near = list.filter(o => p.x >= o.box.x0 && p.x <= o.box.x1 && p.y >= o.box.top - 14 && p.y <= o.box.bottom + 14);
      if (near.length) { const d = o => Math.min(Math.abs(p.y - o.box.top), Math.abs(p.y - o.box.bottom)); const best = Math.min(...near.map(d)); hits = near.filter(o => d(o) === best); }
    }
    if (!hits.length) return [];
    const box = hits[0].box; return hits.filter(o => o.box === box);
  }
  /** play from a tick (honours range / loop; count-in only when starting from silence) */
  function focusPlayFrom(tick) {
    focusFollowNow(); FOCUS.cue = null;
    if (PR.player.running) { PR.stop(); startPlayback(tick, { countIn: false }); }
    else startPlayback(tick, { countIn: true });
  }
  function focusClick(e) {
    if (!FOCUS.on) return;
    const p = pagePoint(e);
    const tl = PR.player.running ? PR.player.tl : buildTl();
    const hits = p && tl ? focusHits(tl, p) : [];
    if (!hits.length) { // empty spot: show / hide the controls
      if (document.body.classList.contains('fc-idle')) focusWake(); else { clearTimeout(FOCUS.idleT); document.body.classList.add('fc-idle'); }
      return;
    }
    e.stopPropagation();
    const r = rangeOf(tl);
    let cands = hits.filter(o => o.pm.start >= r.from && o.pm.start < r.to);
    if (!cands.length) { // outside the practice range → the whole song
      if (PR.player.running) PR.stop();
      el.selLoopSec.value = ''; el.selLoopSec.dispatchEvent(new Event('change', { bubbles: true }));
      toast('這小節不在練習範圍內，範圍改成全曲', 2200, true);
      cands = hits;
    }
    let pick = cands[0];
    if (PR.player.running) { // repeats: the pass being played now, else the next one ahead
      const c = PR.currentTick(); const t = c.countIn ? PR.player.startTick : c.tick;
      pick = cands.find(o => t >= o.pm.start && t < o.pm.start + o.pm.ticks) || cands.find(o => o.pm.start > t) || cands[0];
    }
    focusPlayFrom(pick.pm.start);
  }
  el.panePreview.addEventListener('click', focusClick);
  function focusToggle() {
    if (PR.player.running) { stopPlayback(); return; }
    const cue = FOCUS.cue; FOCUS.cue = null; focusFollowNow();
    startPlayback(cue != null ? cue : undefined, cue != null ? { countIn: true } : undefined);
  }
  /** ←/→: previous / next measure (in the practice range); while stopped it moves a start marker that ▶ starts from */
  function focusStep(d) {
    const running = PR.player.running;
    const tl = running ? PR.player.tl : buildTl();
    if (!tl || !tl.played.length) return;
    const r = rangeOf(tl);
    const ms = tl.played.filter(p => p.start >= r.from && p.start < r.to);
    if (!ms.length) return;
    let t = null;
    if (running) { const c = PR.currentTick(); t = c.countIn ? PR.player.startTick : c.tick; } else if (FOCUS.cue != null) t = FOCUS.cue;
    let i = t == null ? (d > 0 ? -1 : 1) : ms.findIndex(p => t >= p.start && t < p.start + p.ticks);
    if (t != null && i < 0) i = d > 0 ? ms.findIndex(p => p.start > t) - 1 : ms.length;
    const tick = ms[Math.max(0, Math.min(ms.length - 1, i + d))].start;
    if (running) { focusPlayFrom(tick); return; }
    FOCUS.cue = tick; focusFollowNow(); drawCursor({ tick, tl });
  }
  function focusTempo(d) { el.inpBpm.dataset.touched = '1'; setBpmUi((+el.inpBpm.value || 80) + d); focusWake(); }
  function focusToggleOpt(id) { const c = $('#' + id); c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true })); focusWake(); }
  function focusFit() { if (FOCUS.spread) return; FOCUS.fit = FOCUS.fit === 'page' ? 'width' : 'page'; keepScrollPlace(applyZoom, FOCUS.fit === 'page'); lastSys = null; syncFocusBar(); focusWake(); }
  function focusScroll(dy) { if (spreadOn()) { spreadTurn(dy > 0 ? 1 : -1); return; } focusManualScroll(); el.panePreview.scrollBy({ top: dy, behavior: 'smooth' }); }
  const fcBtn = (id, fn) => $(id).addEventListener('click', e => { e.stopPropagation(); fn(e); e.currentTarget.blur(); focusWake(); });
  $('#btnFocus').addEventListener('click', enterFocus);
  fcBtn('#fcPlay', focusToggle);
  fcBtn('#fcSlower', e => focusTempo(e.shiftKey ? -1 : -5));
  fcBtn('#fcFaster', e => focusTempo(e.shiftKey ? 1 : 5));
  // the tempo box: type a number + Enter (or leave the box); wheel ±1 (Shift ±5); Esc puts the current tempo back
  const fcBpmCommit = () => { const v = parseInt(fx.bpm.value, 10); if (v > 0) { el.inpBpm.dataset.touched = '1'; setBpmUi(v); } fx.bpm.value = el.inpBpm.value; };
  fx.bpm.addEventListener('click', e => { e.stopPropagation(); fx.bpm.select(); focusWake(); });
  fx.bpm.addEventListener('change', () => { fcBpmCommit(); focusWake(); });
  fx.bpm.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); fcBpmCommit(); fx.bpm.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fx.bpm.value = el.inpBpm.value; fx.bpm.blur(); }
    focusWake();
  });
  fx.bpm.addEventListener('wheel', e => { e.preventDefault(); focusTempo((e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 5 : 1)); fx.bpm.value = el.inpBpm.value; }, { passive: false });
  fcBtn('#fcLoop', () => focusToggleOpt('optLoop'));
  fcBtn('#fcMetro', () => focusToggleOpt('optMetro'));
  fcBtn('#fcFit', focusFit);
  fcBtn('#fcSpread', focusSpread);
  fcBtn('#fcPrev', () => spreadTurn(-1));
  fcBtn('#fcNext', () => spreadTurn(1));
  fcBtn('#fcExit', exitFocus);
  // capture phase: in 純享 these win over the 練習 Space handler and the editors' keys; outside 純享 only F (in 練習) is taken
  window.addEventListener('keydown', e => {
    const a = document.activeElement, tag = (a && a.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || !!(a && a.isContentEditable);
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!FOCUS.on) {
      if ((e.key === 'f' || e.key === 'F') && state.mode === 'practice' && !typing && !$$('.modal-bg.open').length) { e.preventDefault(); enterFocus(); }
      return;
    }
    if (typing && (e.key !== 'Escape' || a === fx.bpm)) return; // Esc in the tempo box only cancels the typing
    const h = el.panePreview.clientHeight;
    switch (e.key) {
      case ' ': case 'Spacebar': focusToggle(); break;
      case 'ArrowLeft': focusStep(-1); break;
      case 'ArrowRight': focusStep(1); break;
      case 'ArrowUp': focusScroll(-h * 0.2); break;
      case 'ArrowDown': focusScroll(h * 0.2); break;
      case 'PageUp': focusScroll(-h * 0.85); break;
      case 'PageDown': focusScroll(h * 0.85); break;
      case '+': case '=': focusTempo(5); break;
      case '-': case '_': focusTempo(-5); break;
      case 'l': case 'L': focusToggleOpt('optLoop'); break;
      case 'm': case 'M': focusToggleOpt('optMetro'); break;
      case 'p': case 'P': focusFit(); break;
      case 'h': case 'H': focusSpread(); break;
      case 'f': case 'F': case 'Escape': exitFocus(); break;
      default: return;
    }
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);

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
      const ins = document.createElement('span'); ins.appendChild(document.createTextNode('插入 ')); const insB = document.createElement('b'); insB.textContent = T.prettyChordName(g.insert); ins.appendChild(insB);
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
      const b0 = document.createElement('b'); b0.style.color = changed ? '#1a4f8a' : '#8a2a1a'; b0.textContent = T.prettyChordName(p.occ.name); sp.appendChild(b0);
      if (changed) { sp.appendChild(document.createTextNode(' → ')); const b1 = document.createElement('b'); b1.style.color = '#1f7a3a'; b1.textContent = T.prettyChordName(p.name); sp.appendChild(b1); }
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
    // keyed by source position: togglePractice() re-parses, so the chord objects of this plan would no longer match
    if (useOverride) plan.forEach(p => { if (p.name !== p.occ.name && p.occ.src) ov.set(p.occ.src.ln + ':' + p.occ.src.a, T.parseChord(p.name)); });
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
  // every way of closing the dialog (×, backdrop, [data-close], closeModal) ends the trial progression
  new MutationObserver(() => { if (!$('#mSubst').classList.contains('open')) clearChordOverride(); }).observe($('#mSubst'), { attributes: true, attributeFilter: ['class'] });
  function clearChordOverride() { if (state.chordOverride) { state.chordOverride = null; if (PR.player.running) PR.stop(); } }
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
  async function boot() {
    updateOptVisibility();
    try {
      const r = await API.boot();
      CFG = r.config;
    } catch (e) {
      console.error(e);
      el.pages.innerHTML = '<div class="vf-missing">無法載入資料表（data/*.json）：' + (e.message || e) + '<br>請用 <code>run.bat</code>／<code>python app.py</code> 啟動，或在專案根目錄執行 <code>python -m http.server</code> 後開 <code>/static/index.html</code>。</div>';
      return;
    }
    booted = true;
    // footer / signature / version from config
    const sig = CFG.render && CFG.render.signature;
    if (sig) $('#footSig').textContent = sig;
    if (CFG.render && CFG.render.footer) $('#footText').textContent = CFG.render.footer;
    if (CFG.version) { $('#siteVersion').textContent = '版本 ' + CFG.version; }
    if (CFG.practice) {
      if (CFG.practice.default_bpm) { el.inpBpm.value = CFG.practice.default_bpm; el.rngBpm.value = CFG.practice.default_bpm; }
      if (CFG.practice.count_in === false) $('#optCountIn').checked = false;
      { const saved = lsGet('mst.tailBeats'), def = CFG.practice.tail_beats != null ? String(CFG.practice.tail_beats) : '8', v = saved != null ? saved : def; if (Array.from($('#selTail').options).some(o => o.value === v)) $('#selTail').value = v; }
    }
    // OCR model choices from config.ai.model
    const ms = $('#selReadModel');
    if (CFG.ai && CFG.ai.model) { const seen = new Set(); Object.keys(CFG.ai.model).forEach(k => { const v = CFG.ai.model[k]; if (!v || seen.has(v)) return; seen.add(v); const o = document.createElement('option'); o.value = v; o.textContent = `${v}（${k}）`; ms.appendChild(o); }); }
    if (CFG.ai && CFG.ai.ocr && CFG.ai.ocr.mode) $('#selReadMode').value = CFG.ai.ocr.mode;
    const defView = CFG.render && CFG.render.default_view;
    if (defView && VIEW_ORDER.includes(defView === 'chart' ? 'chords' : defView)) setView(defView === 'chart' ? 'chords' : defView);
    // start clean: only an embedded song (standalone .html export) opens by itself; the last draft waits behind 「還原上次草稿」
    if (EMBED) { el.editor.value = EMBED.textContent.trim() + '\n'; renderNow(); }
    else showStart();
    if (STANDALONE) { $('#btnLibrary').style.display = 'none'; $$('#menuImport [data-act="read-image"], #menuExport [data-act="mstz"]').forEach(b => b.style.display = 'none'); $('#exampleMenu').innerHTML = ''; }
    else fillExampleMenu();
    if (!STANDALONE) { showServerNotices(); autoCheckUpdate(); }
    if (window.innerWidth <= 860) showMobile('preview');
    document.fonts && document.fonts.ready.then(() => scheduleRender(50));
  }
  boot();
  window.MstApp = { state, renderNow, trialLayout, setActiveLayout, activePreset, makePreset, addPreset, saveSourceAsPreset, openLayoutNew, openLayoutManager, layoutApi: LAYOUT_API, loadTextFile, openSongText, saveSong, buildStandaloneHtml, exportPngPages, exportPdf, togglePractice, startPlayback, stopPlayback, exportAudio, currentPattern, setView, setMode, playFromMeasure, revealLine, enterFocus, exitFocus, get focus() { return { on: FOCUS.on, fs: FOCUS.fs, fit: FOCUS.fit, follow: FOCUS.follow, cue: FOCUS.cue, top: FOCUS.top, idle: document.body.classList.contains('fc-idle') }; }, get config() { return CFG; }, serialize: () => SER.serialize(state.song) };
  if (window.MstEdit) window.MstEdit.init({ editor: el.editor, renderNow, toast, pane: el.panePreview, getState: () => state, onIssueChange: () => { if (state.mode === 'verify') fillVerifyList(); },
    // 排版: the tools edit the active layout preset through this (never the text)
    layouts: LAYOUT_API,
    // 段落標題 quick names (config editor.section_names)
    sectionNames: () => (CFG && CFG.editor && CFG.editor.section_names) || null,
    densityLevels: () => Array.from($('#selDensity').options).filter(o => !o.dataset.tmp).map(o => ({ value: o.value, name: o.textContent.replace(/（.*）$/, '').trim() })) });
  document.body.classList.add('mode-edit');
})();
