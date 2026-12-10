/* MuSheefacT — on-score editing & verification layer: click notes / chords / lyrics / measures, edit the .mst text behind them */
(function (global) {
  'use strict';
  const T = global.MstTheory, P = global.MstParser, S = global.MstSvg, R = global.MstRender;
  const Q = 48;
  const ctx = { editor: null, renderNow: null, toast: null, pane: null, getState: null, onIssueChange: null };
  let sel = null;          // { kind, key:{ln, mi, ni, vi}, obj }
  let pages = [], song = null, mode = 'edit';
  let bar = null;          // floating toolbar element
  let verifyIssues = [];   // computed issues for verify mode
  let lyricRange = null;   // { ln, vi, from: noteKey, to: noteKey } — a zone of syllables (Shift+click)
  let noteRange = null;    // { ln, from: noteKey, to: noteKey } — a run of notes (Shift+click) for ties / slurs
  const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches; // touch: bigger hit boxes
  const HIT = COARSE ? 1.5 : 1;

  function init(c) { Object.assign(ctx, c); if (!bar) buildBar(); document.addEventListener('keydown', onKey); }

  /* ---------------- text helpers ---------------- */
  function lines() { return ctx.editor.value.split('\n'); }
  function lineStart(ls, ln) { let p = 0; for (let i = 0; i < ln; i++) p += ls[i].length + 1; return p; }
  /* score-edit undo: every edit made from the score records {before, after}; Ctrl+Z on the score (or the toolbar ↶)
     steps back while the text is still what that edit left (typing in the editor afterwards → the editor's own Ctrl+Z) */
  let undoStack = [];
  function setText(text) {
    const before = ctx.editor.value;
    if (text === before) return;
    ctx.editor.value = text;
    undoStack.push({ before, after: text }); if (undoStack.length > 100) undoStack.shift();
  }
  function canUndo() { return undoStack.length > 0 && undoStack[undoStack.length - 1].after === ctx.editor.value; }
  /** an entry may also carry density {before, after} (排版: 「改用緊湊並搬過去」): undo restores both together */
  function undo() {
    hideOffer();
    if (!undoStack.length) { if (ctx.toast) ctx.toast('沒有可以復原的譜上修改'); return false; }
    const top = undoStack[undoStack.length - 1];
    if (top.after !== ctx.editor.value) { undoStack = []; if (ctx.toast) ctx.toast('文字在那之後改過了：請在左邊的文字框按 Ctrl+Z 復原'); return false; }
    undoStack.pop();
    ctx.editor.value = top.before;
    if (top.density && ctx.setDensity) ctx.setDensity(top.density.before);
    const keep = sel && !top.layout ? { kind: sel.kind, key: sel.key } : null; // a content edit keeps its place; a layout move renumbers lines → drop it
    clearSel();
    ctx.renderNow();
    if (keep) reselect(keep.kind, keep.key);
    if (ctx.toast) ctx.toast(top.density ? `已復原（密度也改回「${densityName(top.density.before)}」）` : '已復原');
    return true;
  }
  /** a different song: nothing of the old one may be undone into it, no selection or offer may point into it */
  function resetUndo() { undoStack = []; hideOffer(); clearSel(); }
  /** apply [{ln, a, b, str}] edits (same or different lines), later positions first so earlier ones stay valid */
  function applyEdits(edits, keepSel) {
    const ls = lines();
    edits.slice().sort((x, y) => (y.ln - x.ln) || (y.a - x.a)).forEach(e => { const l = ls[e.ln] || ''; ls[e.ln] = l.slice(0, e.a) + e.str + l.slice(e.b); });
    setText(ls.join('\n'));
    ctx.renderNow();
    if (keepSel && sel) reselect(sel.kind, sel.key);
  }
  function insertLine(afterLn, text) { const ls = lines(); ls.splice(afterLn + 1, 0, text); setText(ls.join('\n')); ctx.renderNow(); }
  function selectText(ln, a, b) {
    const ls = lines(); const p = lineStart(ls, ln);
    ctx.editor.setSelectionRange(p + a, p + (b == null ? (ls[ln] || '').length : b));
    const lh = 20; const top = ln * lh - ctx.editor.clientHeight / 2; ctx.editor.scrollTop = Math.max(0, top);
  }

  /* ---------------- model lookup ---------------- */
  function lineByLn(ln) { for (const sec of song.sections) for (const line of sec.lines) if (line.src === ln) return line; return null; }
  function findNote(key) { const line = lineByLn(key.ln); if (!line || line.type !== 'melody') return null; const m = line.measures[key.mi]; return m ? { line, m, n: m.notes[key.ni] } : null; }
  function keyOfNote(n) { const line = n._line, m = n._measure; return { ln: line.src, mi: line.measures.indexOf(m), ni: m.notes.indexOf(n) }; }
  function singable(n) { return n.kind === 'note' && !n.tiedFrom && !n.slurCont; }
  function isLocked(line) { return !!(line && line.locked); }
  function isLockedM(line, m) { return isLocked(line) || !!(m && m.locked); }
  const LOCK_HEAD_RE = /^(✓|✔|ok|done|確認|已確認)((?:[\s,]+\d+)*)(?=[\s,]|$)[\s,]*/i;
  /** lock marker at the start of a comment text → {all, measures:[…], rest} or null (rest = whatever follows, e.g. `@src …`) */
  function parseLockComment(text) {
    const m = LOCK_HEAD_RE.exec(text || ''); if (!m) return null;
    const nums = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    return { all: !nums.length, measures: nums, rest: text.slice(m[0].length).trim() };
  }
  /** new trailing comment for a line whose lock marker becomes `lockTxt` ('✓', '✓ 1 3' or '' = unlock).
   *  Keeps the rest of an existing comment (`@src image=1 line=2`, notes); an `# ? reason` is resolved, only its @src/@ai tags stay. */
  function mergeLockComment(comment, lockTxt) {
    let rest = '';
    if (comment) {
      const t = comment.text || '';
      if (comment.uncertain) rest = (t.match(/@(src|ai)\b(?:\s+[\w.-]+=\S+)*/g) || []).join(' ');
      else { const lk = parseLockComment(t); rest = lk ? lk.rest : t.trim(); }
    }
    const body = [lockTxt, rest].filter(Boolean).join('  ');
    return body ? '# ' + body : '';
  }
  /** lock / unlock one measure of a line (`# ✓ 1 3` lists locked measures) */
  function setLockedMeasure(line, m, on) {
    const ls = lines(); const ln = line.src; const sc = P.splitComment(ls[ln]);
    const mi = line.measures.indexOf(m) + 1;
    const lk = sc.comment && !sc.comment.uncertain ? parseLockComment(sc.comment.text) : null;
    let set = new Set(line.lockedMeasures || (lk && !lk.all ? lk.measures : []));
    if (isLocked(line) || (lk && lk.all)) set = new Set(line.measures.map((_, i) => i + 1));
    if (on) set.add(mi); else set.delete(mi);
    const all = set.size >= line.measures.length;
    const txt = mergeLockComment(sc.comment, !set.size ? '' : all ? '✓' : '✓ ' + Array.from(set).sort((a, b) => a - b).join(' '));
    let a = sc.comment ? sc.comment.a : ls[ln].length; while (a > 0 && ls[ln][a - 1] === ' ') a--;
    applyEdits([{ ln, a, b: ls[ln].length, str: txt ? '   ' + txt : '' }]);
    if (ctx.onIssueChange) ctx.onIssueChange();
  }
  /** lock / unlock a line: `# ✓` at the end of the melody line (and its w: lines) */
  function setLocked(line, on, reason) {
    const ls = lines(); const rows = [line.src].concat((line.lyrics || []).map(v => v.src));
    const edits = [];
    rows.forEach(ln => {
      const sc = P.splitComment(ls[ln]);
      if (on) {
        if (sc.comment && !sc.comment.uncertain && /^(✓|✔|ok|done|確認|已確認)$/i.test(sc.comment.text)) return;
        if (sc.comment) edits.push({ ln, a: sc.comment.a, b: ls[ln].length, str: '# ✓' + (sc.comment.text && !sc.comment.uncertain ? '  ' + sc.comment.text : '') });
        else edits.push({ ln, a: ls[ln].length, b: ls[ln].length, str: '   # ✓' });
      } else if (sc.comment && !sc.comment.uncertain && /^(✓|✔|ok|done|確認|已確認)/i.test(sc.comment.text)) {
        let a = sc.comment.a; while (a > 0 && ls[ln][a - 1] === ' ') a--;
        edits.push({ ln, a, b: ls[ln].length, str: reason ? '   # ? ' + reason : '' });
      }
    });
    if (edits.length) applyEdits(edits);
    if (ctx.onIssueChange) ctx.onIssueChange();
  }

  /* ---------------- attach hit layer ---------------- */
  function attach(pgs, sg, md) {
    if (md !== mode || (offer && offer.snapshot !== ctx.editor.value)) hideOffer(); // an offer is only good for the text it was made for
    pages = pgs; song = sg; mode = md;
    hideBar();
    if (!song) return;
    pages.forEach(svg => { const old = svg.querySelector('g.hits'); if (old) old.remove(); const oh = svg.querySelector('g.marks'); if (oh) oh.remove(); });
    if (mode === 'practice') { sel = null; return; }
    const marks = pages.map(svg => { const g = S.group(svg, { class: 'marks' }); svg.insertBefore(g, svg.firstChild.nextSibling); return g; });
    const hits = pages.map(svg => S.group(svg, { class: 'hits' }));
    if (mode === 'verify') computeIssues();
    song.sections.forEach(sec => sec.lines.forEach(line => {
      if (line.type === 'melody') {
        line.measures.forEach((m, mi) => {
          if (!m._box) return;
          const b = m._box;
          const issue = mode === 'verify' && !isLockedM(line, m) ? issueForMeasure(line, m) : null;
          if (issue) S.el('rect', { x: b.x0, y: b.top, width: b.x1 - b.x0, height: b.bottom - b.top, fill: issue.kind === 'warning' ? 'rgba(220,60,40,.14)' : 'rgba(255,200,40,.22)', rx: 3 }, marks[b.page]);
          if (line.uncertain && mode !== 'verify') S.el('rect', { x: b.x0, y: b.top, width: b.x1 - b.x0, height: b.bottom - b.top, fill: 'rgba(255,200,40,.10)', rx: 3 }, marks[b.page]);
          if (isLockedM(line, m)) { S.el('rect', { x: b.x0, y: b.top, width: b.x1 - b.x0, height: b.bottom - b.top, fill: 'rgba(31,122,58,.07)', rx: 3 }, marks[b.page]); S.el('text', { x: b.x0 + 2, y: b.top + 9, 'font-size': 8, fill: '#1f7a3a', 'pointer-events': 'none' }, marks[b.page]).textContent = '✓'; }
          const r = S.el('rect', { x: b.x0, y: b.top, width: b.x1 - b.x0, height: b.bottom - b.top, fill: 'transparent', class: 'hit hit-measure' }, hits[b.page]);
          r.addEventListener('click', ev => { ev.stopPropagation(); select('measure', { ln: line.src, mi }, { line, m }); });
          if (mode !== 'layout') r.addEventListener('dblclick', ev => { ev.stopPropagation(); if (m.src) selectText(line.src, m.src.a, m.src.b); ctx.editor.focus(); });
          if (mode === 'layout') return; // 排版: measures only — no note / chord / lyric targets
          // chords
          m.chords.forEach((ch, ci) => {
            if (!ch._pos || (isLockedM(line, m) && mode === 'edit')) return;
            const w = Math.max(18, S.measure(String(ch.name), 14, S.FONT_CHORD, 'bold') + 6);
            const r2 = S.el('rect', { x: ch._pos.x - 3, y: ch._pos.y - 13, width: w, height: 17, fill: 'transparent', class: 'hit hit-chord' }, hits[ch._pos.page]);
            r2.addEventListener('click', ev => { ev.stopPropagation(); select('chord', { ln: line.src, mi, ci }, { line, m, ch }); });
          });
          if (mode !== 'edit' || isLockedM(line, m)) return;
          m.notes.forEach((n, ni) => {
            if (!n._pos || n.implicit) return;
            const w = n._pos.w || 16, hy = n._pos.headY != null ? n._pos.headY : n._pos.y;
            const r3 = S.el('rect', { x: n._pos.x - w * HIT / 2, y: hy - 13 * HIT, width: w * HIT, height: 26 * HIT, fill: 'transparent', class: 'hit hit-note' }, hits[n._pos.page]);
            r3.addEventListener('click', ev => {
              ev.stopPropagation();
              if (ev.shiftKey && sel && sel.kind === 'note' && sel.key.ln === line.src) { setNoteRange(sel.key, { ln: line.src, mi, ni }); return; }
              noteRange = null; select('note', { ln: line.src, mi, ni }, { line, m, n });
            });
            (n._lyricPos || []).forEach((lp, vi) => {
              if (!lp) return;
              if (!singable(n)) S.el('circle', { cx: lp.x, cy: lp.y - 4, r: 1.6, fill: '#c9b89a', 'pointer-events': 'none' }, marks[lp.page]); // tied / slurred: no syllable here (click to change that)
              const r4 = S.el('rect', { x: lp.x - 9 * HIT, y: lp.y - 13 * HIT, width: 18 * HIT, height: 17 * HIT, fill: 'transparent', class: 'hit hit-lyric' }, hits[lp.page]);
              r4.addEventListener('click', ev => {
                ev.stopPropagation();
                if (ev.shiftKey && sel && sel.kind === 'lyric' && sel.key.ln === line.src) { setLyricRange(sel.key, { ln: line.src, mi, ni, vi }); return; }
                lyricRange = null; select('lyric', { ln: line.src, mi, ni, vi }, { line, m, n, vi });
              });
            });
          });
        });
      } else if (line.type === 'chordlyric' && mode !== 'layout') {
        line.segments.forEach((seg, gi) => {
          if (!seg._pos || !seg.chord) return;
          const w = Math.max(18, S.measure(String(seg.chord), 14, S.FONT_CHORD, 'bold') + 6);
          const r2 = S.el('rect', { x: seg._pos.x - 3, y: seg._pos.y + 1, width: w, height: 17, fill: 'transparent', class: 'hit hit-chord' }, hits[seg._pos.page]);
          r2.addEventListener('click', ev => { ev.stopPropagation(); select('seg', { ln: line.src, gi }, { line, seg }); });
        });
      }
    }));
    pages.forEach(svg => svg.addEventListener('click', () => { if (sel) clearSel(); }));
    if (mode === 'layout') drawReflowControls(hits);
    if (sel) reselect(sel.kind, sel.key);
    drawLyricRange(); drawNoteRange();
  }
  /* ---------------- 換行工具: move measures between lines (static/js/reflow.js) ---------------- */
  const REFLOW_OPS = {
    pull: (t, ln, mi, o) => global.MstReflow.pullUp(t, ln, o),
    push: (t, ln, mi, o) => global.MstReflow.pushDown(t, ln, o),
    join: (t, ln, mi, o) => global.MstReflow.joinUp(t, ln, o),
    split: (t, ln, mi, o) => global.MstReflow.splitAt(t, ln, mi, o),
  };
  const st_ = () => (ctx.getState ? ctx.getState() : {});
  function densityName(v) { const l = (ctx.densityLevels ? ctx.densityLevels() : []).find(x => x.value === String(v)); return l ? l.name : String(v); }
  /** the density check: current view, the engraving scale the page was rendered with (for 自動 = the scale it chose),
   *  and the denser 密度 choices of the select (only in the VexFlow views — jianpu / chord charts have no density).
   *  forceK: check at that scale only (accepting an offer). */
  function reflowOpts(forceK) {
    const st = st_();
    if (st.perLine && st.perLine !== 'source') return {}; // the view re-cuts lines anyway: nothing to check
    const vex = st.view === 'staff' || st.view === 'piano' || st.view === 'pianofull' || (st.view === 'bass' && !(song && song.instrument === 'bass'));
    const curK = forceK || (vex && st.pages && +st.pages.k > 0 ? +st.pages.k : vex && +st.density > 0 ? +st.density : 0.85);
    const fo = { view: st.view, key: st.key || null, capo: st.capo, capoMode: st.capoMode, chordStyle: st.chordStyle, chartStyle: st.chartStyle };
    const fits = (sg, line, k) => R._.lineFits(sg, line, Object.assign({}, fo, { staffScale: forceK || k || curK }));
    const levels = (ctx.densityLevels ? ctx.densityLevels() : []).filter(l => +l.value > 0);
    const curName = forceK ? densityName(forceK) : st.density === 'auto' ? `自動（目前 ${Math.round(curK * 100)}%）` : densityName(st.density);
    const denser = forceK || !vex ? [] : levels.filter(l => +l.value < curK - 1e-6).sort((a, b) => b.value - a.value).map(l => ({ value: l.value, name: l.name, k: +l.value }));
    return { fits, level: { name: curName }, denser };
  }
  /** does the grown line stay on one system when the page is really rendered (VexFlow included) at this density?
   *  An off-screen render, nothing on the page changes. No trial renderer (tests) → trust the width model. */
  let lastTrial = null; // {density, row: the grown line's plan row} of the last failed trial (for the refusal message)
  function trialOk(r, density) {
    if (!ctx.trialRender) return true;
    const t = ctx.trialRender(r.text, density);
    const before = ((st_().pages || {}).splitSrc || []).length;
    const grownOk = !!t && (r.grown == null || !t.splitSrc.includes(r.grown)); // ✂ grows nothing, but may still change 自動
    const othersOk = !!t && t.splitSrc.length <= before; // (自動 may pick another scale) no other line may end up split
    if (!grownOk || !othersOk) lastTrial = { density, others: grownOk && !othersOk, row: t ? (t.plan || []).find(p => p.src === r.grown) : null };
    return grownOk && othersOk;
  }
  /** the engraver's numbers for a refused line: 第 2 小節還差 18px */
  function engraverDetail() {
    if (lastTrial && lastTrial.others) return '這樣排會讓別的行被拆開';
    const row = lastTrial && lastTrial.row;
    if (!row) return '';
    if (row.split && !row.engraver) return '寬度估計就放不下';
    const over = (row.over || []).slice().sort((a, b) => b.px - a.px).slice(0, 2);
    return over.length ? over.map(o => `第 ${o.mi + 1} 小節還差 ${o.px}px`).join('、') + '，音符和歌詞排不開' : '音符和歌詞排不開';
  }
  /** the 密度 choices denser than the scale the page is rendered with (VexFlow views only) */
  function denserLevels() {
    const o = reflowOpts();
    return o.denser || [];
  }
  function measuresOf(text, ln) { try { for (const s of P.parse(text).sections) for (const l of s.lines) if (l.type === 'melody' && l.src === ln) return l.measures.length; } catch (e) { } return '?'; }
  /* --- rows as drawn: a .mst line the renderer drew on several systems (e.g. 2 + a lone stretched measure) is handled
     as the rows the user sees. Before a move, those lines get line breaks where the renderer already breaks them
     (splitAt — never changes the music), then the move works on the row that was clicked. --- */
  /** the systems a melody line is drawn on → [{start, end}] (measure indexes), from the measure boxes on the page */
  function rowsOf(line) {
    const rows = []; let prev = null;
    (line.measures || []).forEach((m, i) => {
      const b = m._box;
      if (!rows.length || (b && prev && (b.page !== prev.page || Math.abs(b.top - prev.top) > 1))) rows.push({ start: i, end: i });
      rows[rows.length - 1].end = i;
      if (b) prev = b;
    });
    return rows.length ? rows : [{ start: 0, end: Math.max(0, (line.measures || []).length - 1) }];
  }
  function rowIndexOf(line, mi) { const rows = rowsOf(line); const k = rows.findIndex(r => mi >= r.start && mi <= r.end); return k < 0 ? 0 : k; }
  const melodiesOf = sg => { const out = []; sg.sections.forEach(s => s.lines.forEach(l => { if (l.type === 'melody' && !l.standalone && l.measures.length) out.push(l); })); return out; };
  const secOf = (sg, line) => sg.sections.find(s => s.lines.includes(line));
  /** → {text, ln (the row to work on), split: how many lines got the renderer's breaks} | {error} */
  function prepareRows(text, op, line, row) {
    if (op === 'split' || !song) return { text, ln: line.src, split: 0 };
    const ms = melodiesOf(song), o = ms.indexOf(line);
    if (o < 0) return { text, ln: line.src, split: 0 };
    const rowsL = rowsOf(line), r = Math.max(0, Math.min(row || 0, rowsL.length - 1));
    const sec = secOf(song, line);
    const todo = [];
    if (rowsL.length > 1) todo.push(line);
    let nP = 1;
    const prev = ms[o - 1], next = ms[o + 1];
    if (op === 'join' && r === 0 && prev && secOf(song, prev) === sec && rowsOf(prev).length > 1) { todo.push(prev); nP = rowsOf(prev).length; }
    if (op === 'push' && r === rowsL.length - 1 && next && secOf(song, next) === sec && rowsOf(next).length > 1) todo.push(next);
    if (!todo.length) return { text, ln: line.src, split: 0 };
    let t = text;
    // bottom-up, cuts right to left: every split only inserts rows below the lines still to be split
    for (const l of todo.sort((a, b) => b.src - a.src)) {
      for (const c of rowsOf(l).slice(1).map(x => x.start).sort((a, b) => b - a)) {
        const s = global.MstReflow.splitAt(t, l.src, c, {});
        if (s.error) return { error: s.error };
        t = s.text;
      }
    }
    const target = melodiesOf(P.parse(t))[o + (nP - 1) + r];
    if (!target) return { error: '內部檢查失敗：找不到要搬的那一行' };
    return { text: t, ln: target.src, split: todo.length };
  }
  /** one operation at one density: prepared rows → reflow op; the result must have the same music as the text it started from */
  function runOp(text, op, line, mi, row, opts) {
    const prep = prepareRows(text, op, line, row);
    if (prep.error) return { error: prep.error };
    const r = REFLOW_OPS[op](prep.text, prep.ln, mi, opts);
    if (r.text != null) {
      if (!global.MstReflow._.sameMusic(P.parse(text), P.parse(r.text))) return { error: '內部檢查失敗：搬完後音符或歌詞對不上，已取消（請回報這份譜）' };
      if (r.text === text) r.message = '這一行原本畫成好幾行；文字不用改，排成一行'; // re-joined the rows of one line: only the density changes
      else if (prep.split) r.message = '先照畫面在這行換行（原本就畫成好幾行），' + r.message;
    }
    return r;
  }
  /** The width model (reflow.js + lineFits) decides first; then the result is rendered off-screen at the density it
   *  would use, because the engraver can need more room than the model says. Applied only when the real render keeps the
   *  grown row on one system (and no other line gets split); otherwise the least dense level that really works is
   *  offered; otherwise refused with the numbers. row = which drawn row of the line (margin buttons / clicked measure). */
  function doReflow(op, line, mi, row) {
    if (!global.MstReflow) return;
    hideOffer();
    const text = ctx.editor.value, st = st_();
    if (row == null) row = mi != null ? rowIndexOf(line, mi) : (op === 'join' ? 0 : rowsOf(line).length - 1);
    const reflowAll = st.perLine && st.perLine !== 'source';
    const r = runOp(text, op, line, mi, reflowAll ? 0 : row, reflowOpts());
    if (r.error && r.section && ctx.setPerLine && st.perLine !== 'onepage') { // across a section header: say why + one click to 縮成一頁
      showChoice(r.error, '改用「每行 → 縮成一頁」', () => { ctx.setPerLine('onepage'); clearSel(); ctx.renderNow(); });
      return;
    }
    if (r.error) { ctx.toast(r.error, 7000); return; }
    if (reflowAll) { applyReflow(r, null); return; } // the view re-cuts lines: nothing to verify
    const curName = '「' + reflowOpts().level.name + '」';
    lastTrial = null;
    if (r.text && trialOk(r, st.density)) { applyReflow(r, null); return; }
    let modelWhy = r.offer ? r.why : null;
    for (const lv of denserLevels()) {
      const rr = runOp(text, op, line, mi, row, reflowOpts(lv.k));
      if (!rr.text) continue;                    // the width model says no at this level either
      if (!trialOk(rr, lv.value)) { if (r.offer && r.offer.value === lv.value) modelWhy = null; continue; }
      const n = measuresOf(rr.text, rr.grown);
      const why = modelWhy && r.offer.value === lv.value ? modelWhy
        : lastTrial && lastTrial.others ? `${curName}下這樣換行會讓別的行被拆成兩行；「${lv.name}」不會`
        : `${curName}排出來這 ${n} 小節會被拆成兩行（${engraverDetail() || '實際排版比估計的擠'}）；「${lv.name}」排得下`;
      showOffer({ offer: lv, why }, { op, lineSrc: line.src, mi, row, snapshot: text });
      return;
    }
    const last = denserLevels().slice(-1)[0];
    const probe = r.text ? r : runOp(text, op, line, mi, row, reflowOpts(last ? last.k : undefined));
    const n = probe && probe.text ? measuresOf(probe.text, probe.grown) : '?';
    const det = engraverDetail();
    if (lastTrial && lastTrial.others) { ctx.toast(`這樣換行之後，別的行會被拆成兩行（${st.density === 'auto' ? '「自動」密度會跟著改變' : '排版跟著變'}）；沒有搬。可以先把「密度」改成固定的再試。`, 7000); return; }
    ctx.toast(`這 ${n} 小節${last ? `即使「${last.name}」` : `在${curName}`}，實際排出來還是會被拆成兩行（${det || '音符和歌詞排不開'}）；沒有搬。少放一小節。`, 7000);
  }
  /** apply a move (and the density it needs) as ONE step; after rendering, the row that grew must really be on one
   *  system — if the renderer split it anyway or the render failed, text AND density go back: no half state is left */
  function applyReflow(r, densityAfter) {
    const st = st_();
    const beforeText = ctx.editor.value, beforeDensity = st.density, pagesBefore = st.pages;
    if (densityAfter != null && ctx.setDensity) ctx.setDensity(densityAfter);
    ctx.editor.value = r.text;
    clearSel();
    ctx.renderNow();
    const st2 = st_();
    const failed = st2.pages === pagesBefore ? '畫面沒有排出來' : (r.grown != null && (st2.pages.splitSrc || []).includes(r.grown)) ? '排出來這行還是被拆成兩行（實際排版比估計的擠）' : null;
    if (failed) {
      ctx.editor.value = beforeText;
      if (densityAfter != null && ctx.setDensity) ctx.setDensity(beforeDensity);
      clearSel();
      ctx.renderNow();
      ctx.toast(`${failed}；已取消，文字${densityAfter != null ? '和密度' : ''}都還原。可以少放一小節。`, 7000);
      return false;
    }
    undoStack.push({ before: beforeText, after: r.text, layout: true, density: densityAfter != null ? { before: beforeDensity, after: densityAfter } : null });
    if (undoStack.length > 100) undoStack.shift();
    const tips = (r.notes || []).slice();
    if (densityAfter != null) tips.unshift(`密度改成「${densityName(densityAfter)}」`);
    if (st2.perLine && st2.perLine !== 'source') tips.push('「每行」不是照原稿，畫面不會照這個換行');
    ctx.toast(r.message + (tips.length ? '；' + tips.join('；') : '') + '（Ctrl+Z 復原）', tips.length ? 5000 : 2600);
    if (r.sel && r.sel.ln != null) {
      const l2 = lineByLn(r.sel.ln); const m2 = l2 && l2.measures && l2.measures[r.sel.mi];
      if (m2) select('measure', { ln: r.sel.ln, mi: r.sel.mi }, { line: l2, m: m2 }, true);
    }
    return true;
  }
  /* one-click offer: 「改用『緊湊』並搬過去」. It holds only the request (op, line, row, the text it was made for);
     accepting runs the move again at that density on the CURRENT text — a stale offer (text changed, other song) is refused */
  let offer = null, offerBox = null, offerT = null;
  function hideOffer() { offer = null; clearTimeout(offerT); if (offerBox) offerBox.classList.remove('show'); }
  function showOffer(r, req) {
    if (!offerBox) { offerBox = document.createElement('div'); offerBox.className = 'offerbox'; offerBox.setAttribute('role', 'alertdialog'); document.body.appendChild(offerBox); }
    offer = Object.assign({ lv: r.offer }, req);
    offerBox.innerHTML = '';
    const why = document.createElement('span'); why.className = 'why'; why.textContent = r.why; offerBox.appendChild(why);
    const yes = document.createElement('button'); yes.className = 'btn primary small'; yes.textContent = `改用「${r.offer.name}」並搬過去`; yes.addEventListener('click', acceptOffer);
    const no = document.createElement('button'); no.className = 'btn small ghost'; no.textContent = '不用'; no.addEventListener('click', hideOffer);
    offerBox.appendChild(yes); offerBox.appendChild(no);
    offerBox.classList.add('show');
    clearTimeout(offerT); offerT = setTimeout(hideOffer, 20000);
  }
  /** the same box with one action (no density, no text change), e.g. 「改用「每行 → 縮成一頁」」 after a section refusal */
  function showChoice(why, yesText, fn) {
    showOffer({ why, offer: { name: '' } }, { snapshot: ctx.editor.value, choice: true });
    const yes = offerBox.querySelector('.btn.primary');
    const y2 = yes.cloneNode(false); y2.textContent = yesText; y2.addEventListener('click', () => { hideOffer(); fn(); });
    yes.replaceWith(y2);
  }
  function acceptOffer() {
    const o = offer; hideOffer();
    if (!o) return;
    const line = lineByLn(o.lineSrc);
    if (ctx.editor.value !== o.snapshot || !line) { ctx.toast('文字在那之後改過了：請再按一次搬移'); return; }
    const r = runOp(o.snapshot, o.op, line, o.mi, o.row, reflowOpts(o.lv.k));
    if (r.error || !r.text) { ctx.toast(r.error || '這個搬法在新的密度下也不行', 7000); return; } // nothing changed: density untouched
    if (!trialOk(r, o.lv.value)) { ctx.toast(`「${o.lv.name}」實際排出來還是會拆成兩行；沒有搬，密度也沒改`, 7000); return; }
    applyReflow(r, o.lv.value);
  }
  /** small ⤒ / ⤴ / ⤵ buttons in the page margins next to each drawn row of a melody line; they show while the pointer
   *  is on that row */
  function drawReflowControls(hits) {
    const st = ctx.getState ? ctx.getState() : {};
    if (!global.MstReflow || (st.perLine && st.perLine !== 'source')) return;
    const zones = pages.map(() => []);
    song.sections.forEach(sec => sec.lines.forEach(line => {
      if (line.type !== 'melody' || line.standalone || !line.measures.length || isLocked(line)) return;
      const can = global.MstReflow.canDo(song, line.src);
      const rows = rowsOf(line);
      rows.forEach((row, ri) => {
        const ms = line.measures.slice(row.start, row.end + 1);
        const b0 = ms[0]._box, b1 = ms[ms.length - 1]._box;
        if (!b0 || !b1 || !hits[b0.page] || !hits[b1.page]) return;
        const items = [];
        const mk = (page, x, y, glyph, title, fn, dim) => { // dim: at a section header — the click explains why not (and offers 縮成一頁)
          const g = S.group(hits[page], { class: 'rfc' + (dim ? ' rfc-dim' : ''), visibility: 'hidden' });
          const col = dim ? '#9aa3ad' : '#1a6fd6';
          S.el('circle', { cx: x, cy: y, r: 9, fill: '#fff', stroke: col, 'stroke-width': 1, 'stroke-dasharray': dim ? '2,2' : 'none' }, g);
          const t = S.el('text', { x, y: y + 4.5, 'font-size': 12, 'text-anchor': 'middle', fill: col, 'pointer-events': 'none' }, g); t.textContent = glyph;
          S.el('title', {}, g).textContent = title;
          g.addEventListener('click', ev => { ev.stopPropagation(); fn(); });
          items.push(g);
        };
        const yL = (b0.top + b0.bottom) / 2, yR = (b1.top + b1.bottom) / 2;
        const xL = Math.max(10, b0.x0 - 16), xR = Math.min(R.PAGE.w - 10, b1.x1 + 16);
        const lastRow = ri === rows.length - 1;
        if (ri > 0 || can.join) mk(b0.page, xL, yL, '⤒', '⤒ 這一行併到上一行', () => doReflow('join', line, null, ri));
        else if (ri === 0 && can.crossJoin) mk(b0.page, xL, yL, '⤒', '上一行在別的段落：段落開頭要另起一行（按一下看說明）', () => doReflow('join', line, null, ri), true);
        if (!lastRow || can.pull) mk(b1.page, xR, yR - 11, '⤴', '⤴ 把下一行的第一小節拉上來', () => doReflow('pull', line, null, ri));
        else if (can.crossPull) mk(b1.page, xR, yR - 11, '⤴', '下一行在別的段落：段落開頭要另起一行（按一下看說明）', () => doReflow('pull', line, null, ri), true);
        if (!lastRow || row.end > row.start || can.push) mk(b1.page, xR, yR + 11, '⤵', '⤵ 把最後一小節推到下一行', () => doReflow('push', line, null, ri));
        if (!items.length) return;
        const byPage = {};
        ms.forEach(m => { const b = m._box; if (!b) return; const z = byPage[b.page] || (byPage[b.page] = { top: b.top, bottom: b.bottom }); z.top = Math.min(z.top, b.top); z.bottom = Math.max(z.bottom, b.bottom); });
        Object.keys(byPage).forEach(p => zones[p].push(Object.assign(byPage[p], { items })));
      });
    }));
    pages.forEach((svg, pi) => {
      let shown = null;
      const show = items => { if (shown === items) return; if (shown) shown.forEach(g => g.setAttribute('visibility', 'hidden')); shown = items; if (items) items.forEach(g => g.setAttribute('visibility', 'visible')); };
      svg.addEventListener('mousemove', ev => {
        const rect = svg.getBoundingClientRect(); const y = (ev.clientY - rect.top) * R.PAGE.w / rect.width;
        const z = zones[pi].find(zz => y >= zz.top - 4 && y <= zz.bottom + 4);
        show(z ? z.items : null);
      });
      svg.addEventListener('mouseleave', () => show(null));
    });
  }

  /* ---------------- note runs (shift+click): ties & slurs ---------------- */
  function pitchedNotes(line) { const out = []; line.measures.forEach((m, mi) => m.notes.forEach((n, ni) => { if (n.kind === 'note' && !n.implicit) out.push({ mi, ni, n }); })); return out; }
  function setNoteRange(k1, k2) {
    const line = lineByLn(k1.ln); if (!line) return;
    const list = pitchedNotes(line); let i1 = noteIndex(list, k1), i2 = noteIndex(list, k2);
    if (i1 < 0 || i2 < 0) return; if (i1 > i2) [i1, i2] = [i2, i1];
    noteRange = { ln: k1.ln, from: { mi: list[i1].mi, ni: list[i1].ni }, to: { mi: list[i2].mi, ni: list[i2].ni } };
    const f = list[i1];
    select('note', { ln: k1.ln, mi: f.mi, ni: f.ni }, { line, m: line.measures[f.mi], n: f.n }, true);
    drawNoteRange();
  }
  function drawNoteRange() {
    pages.forEach(svg => svg.querySelectorAll('.noterange').forEach(e => e.remove()));
    if (!noteRange) return;
    const line = lineByLn(noteRange.ln); if (!line) { noteRange = null; return; }
    const list = pitchedNotes(line); const i1 = noteIndex(list, noteRange.from), i2 = noteIndex(list, noteRange.to);
    if (i1 < 0 || i2 < 0) { noteRange = null; return; }
    const a = list[i1].n._pos, b = list[i2].n._pos; if (!a || !b || a.page !== b.page) return;
    const ya = (a.headY != null ? a.headY : a.y), yb = (b.headY != null ? b.headY : b.y);
    S.el('rect', { x: a.x - 10, y: Math.min(ya, yb) - 16, width: (b.x - a.x) + 20, height: Math.abs(ya - yb) + 32, rx: 4, fill: 'rgba(26,111,214,.10)', stroke: 'rgba(26,111,214,.5)', 'stroke-dasharray': '3,2', class: 'noterange', 'pointer-events': 'none' }, pages[a.page]);
  }
  function rangeNotes() { const line = lineByLn(noteRange.ln); const list = pitchedNotes(line); const i1 = noteIndex(list, noteRange.from), i2 = noteIndex(list, noteRange.to); return { line, list: list.slice(i1, i2 + 1) }; }
  function endOf(n) { return (n.extSrc && n.extSrc.length) ? n.extSrc[n.extSrc.length - 1].b : n.src.b; }
  /** tie every note of the run to the next one (same pitch only) */
  function tieRange() {
    const { line, list } = rangeNotes(); const edits = [];
    for (let i = 0; i + 1 < list.length; i++) {
      const n = list[i].n, nx = list[i + 1].n;
      if (n.degree !== nx.degree || n.oct !== nx.oct || (n.acc || '') !== (nx.acc || '')) { ctx.toast('連結線只能連同一個音高；不同音高請用圓滑線'); return; }
      if (n.tie) continue;
      const b = endOf(n); edits.push({ ln: line.src, a: b, b, str: '~' });
    }
    if (!edits.length) { ctx.toast('已經連好了'); return; }
    applyEdits(edits); redrawRange();
  }
  function slurRange() {
    const { line, list } = rangeNotes(); if (list.length < 2) { ctx.toast('圓滑線至少要兩個音'); return; }
    const a = list[0].n.src.a, bEnd = endOf(list[list.length - 1].n);
    applyEdits([{ ln: line.src, a: bEnd, b: bEnd, str: ' )' }, { ln: line.src, a, b: a, str: '( ' }]); redrawRange();
  }
  function unlinkRange() {
    const { line, list } = rangeNotes(); const row = lines()[line.src]; const edits = [];
    const last = list[list.length - 1].n, a0 = list[0].n.src.a, b1 = endOf(last);
    // ties between the boxed notes only: the last note's own `~` points at a note outside the box and stays
    for (let i = a0; i < b1; i++) if ((row[i] === '~' && i < last.src.a) || row[i] === '(' || row[i] === ')') edits.push({ ln: line.src, a: i, b: i + 1, str: '' });
    const before = /\(\s*$/.exec(row.slice(0, a0)); if (before) edits.push({ ln: line.src, a: a0 - before[0].length, b: a0, str: '' });
    const after = /^\s*\)/.exec(row.slice(b1)); if (after) edits.push({ ln: line.src, a: b1, b: b1 + after[0].length, str: '' });
    if (!edits.length) { ctx.toast('這段沒有連線'); return; }
    applyEdits(edits); redrawRange();
  }
  function redrawRange() { if (!noteRange) return; const line = lineByLn(noteRange.ln); if (!line) { noteRange = null; return; } const m = line.measures[noteRange.from.mi]; const f = m && m.notes[noteRange.from.ni]; if (f) select('note', { ln: line.src, mi: noteRange.from.mi, ni: noteRange.from.ni }, { line, m, n: f }, true); drawNoteRange(); }

  /* ---------------- lyric zones (shift) ---------------- */
  function lineNotes(line, vi) { const out = []; line.measures.forEach((m, mi) => m.notes.forEach((n, ni) => { if (singable(n)) out.push({ mi, ni, n }); })); return out; }
  function noteIndex(list, key) { return list.findIndex(x => x.mi === key.mi && x.ni === key.ni); }
  function setLyricRange(k1, k2) {
    const line = lineByLn(k1.ln); if (!line) return;
    const list = lineNotes(line); let i1 = noteIndex(list, k1), i2 = noteIndex(list, k2);
    if (i1 < 0 || i2 < 0) return;
    if (i1 > i2) [i1, i2] = [i2, i1];
    lyricRange = { ln: k1.ln, vi: k1.vi || 0, from: { mi: list[i1].mi, ni: list[i1].ni }, to: { mi: list[i2].mi, ni: list[i2].ni } };
    const first = list[i1];
    select('lyric', { ln: k1.ln, mi: first.mi, ni: first.ni, vi: lyricRange.vi }, { line, m: line.measures[first.mi], n: first.n, vi: lyricRange.vi });
    drawLyricRange();
  }
  function drawLyricRange() {
    pages.forEach(svg => svg.querySelectorAll('.lyrange').forEach(e => e.remove()));
    if (!lyricRange) return;
    const line = lineByLn(lyricRange.ln); if (!line) { lyricRange = null; return; }
    const list = lineNotes(line); const i1 = noteIndex(list, lyricRange.from), i2 = noteIndex(list, lyricRange.to);
    if (i1 < 0 || i2 < 0) { lyricRange = null; return; }
    const a = list[i1].n._lyricPos && list[i1].n._lyricPos[lyricRange.vi], b = list[i2].n._lyricPos && list[i2].n._lyricPos[lyricRange.vi];
    if (!a || !b || a.page !== b.page) return;
    S.el('rect', { x: a.x - 10, y: a.y - 14, width: (b.x - a.x) + 20, height: 19, rx: 4, fill: 'rgba(26,111,214,.12)', stroke: 'rgba(26,111,214,.5)', 'stroke-dasharray': '3,2', class: 'lyrange', 'pointer-events': 'none' }, pages[a.page]);
  }
  function reselect(kind, key) {
    const line = lineByLn(key.ln); if (!line) { sel = null; hideBar(); return; }
    if (kind === 'note' || kind === 'lyric' || kind === 'measure' || kind === 'chord') {
      const m = line.measures && line.measures[key.mi]; if (!m) { sel = null; hideBar(); return; }
      if (kind === 'measure') return select('measure', key, { line, m }, true);
      if (kind === 'chord') { const ch = m.chords[key.ci]; if (!ch) { sel = null; hideBar(); return; } return select('chord', key, { line, m, ch }, true); }
      const n = m.notes[key.ni]; if (!n) { sel = null; hideBar(); return; }
      return select(kind, key, { line, m, n, vi: key.vi }, true);
    }
    if (kind === 'seg') { const seg = line.segments && line.segments[key.gi]; if (!seg) { sel = null; hideBar(); return; } return select('seg', key, { line, seg }, true); }
  }

  /* ---------------- selection ---------------- */
  function clearSel() { sel = null; lyricRange = null; noteRange = null; pages.forEach(svg => svg.querySelectorAll('.selbox, .lyrange, .noterange').forEach(e => e.remove())); hideBar(); }
  function select(kind, key, obj, quiet) {
    pages.forEach(svg => svg.querySelectorAll('.selbox').forEach(e => e.remove()));
    sel = { kind, key, obj };
    let box = null;
    if (kind === 'note' && obj.n._pos) { const p = obj.n._pos, w = p.w || 16, hy = p.headY != null ? p.headY : p.y; box = { page: p.page, x: p.x - w / 2, y: hy - 13, w, h: 26 }; }
    else if (kind === 'lyric') { const lp = obj.n._lyricPos && obj.n._lyricPos[obj.vi]; if (lp) box = { page: lp.page, x: lp.x - 9, y: lp.y - 13, w: 18, h: 17 }; }
    else if (kind === 'chord' && obj.ch._pos) { const p = obj.ch._pos; box = { page: p.page, x: p.x - 3, y: p.y - 13, w: Math.max(18, S.measure(String(obj.ch.name), 14, S.FONT_CHORD, 'bold') + 6), h: 17 }; }
    else if (kind === 'seg' && obj.seg._pos) { const p = obj.seg._pos; box = { page: p.page, x: p.x - 3, y: p.y + 1, w: Math.max(18, S.measure(String(obj.seg.chord), 14, S.FONT_CHORD, 'bold') + 6), h: 17 }; }
    else if (kind === 'measure' && obj.m._box) { const b = obj.m._box; box = { page: b.page, x: b.x0, y: b.top, w: b.x1 - b.x0, h: b.bottom - b.top }; }
    if (box && pages[box.page]) S.el('rect', { x: box.x - 1, y: box.y - 1, width: box.w + 2, height: box.h + 2, rx: 3, fill: 'none', stroke: '#1a6fd6', 'stroke-width': 1.4, class: 'selbox', 'pointer-events': 'none' }, pages[box.page]);
    // sync text selection (not in 排版: it only moves line breaks, the text cursor stays where the user left it)
    if (!quiet && mode !== 'layout') {
      if (kind === 'note' && obj.n.src) selectText(key.ln, obj.n.src.a, obj.n.src.bExt || obj.n.src.b);
      else if (kind === 'lyric') { const l = obj.n.lyric && obj.n.lyric[obj.vi]; if (l && l.src) selectText(l.src.ln, l.src.a, l.src.b); }
      else if (kind === 'chord' && obj.ch.src) selectText(key.ln, obj.ch.src.a, obj.ch.src.b);
      else if (kind === 'seg' && obj.seg.src) selectText(key.ln, obj.seg.src.a, obj.seg.src.b);
      else if (kind === 'measure' && obj.m.src) selectText(key.ln, obj.m.src.a, obj.m.src.b);
    }
    showBar(box);
  }

  /* ---------------- floating toolbar ---------------- */
  function buildBar() {
    bar = document.createElement('div'); bar.className = 'edbar'; bar.style.display = 'none';
    bar.addEventListener('click', e => e.stopPropagation());
    bar.addEventListener('mousedown', e => e.stopPropagation());
    document.body.appendChild(bar);
  }
  function hideBar() { if (bar) bar.style.display = 'none'; }
  function btn(label, title, fn, cls) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title || ''; b.className = 'eb' + (cls ? ' ' + cls : ''); b.addEventListener('click', fn); return b; }
  function group(...els) { const d = document.createElement('span'); d.className = 'eg'; els.forEach(e => e && d.appendChild(e)); return d; }
  function label(t) { const s = document.createElement('span'); s.className = 'el'; s.textContent = t; return s; }
  function showBar(box) {
    if (!bar || !box || !pages[box.page]) { hideBar(); return; }
    bar.innerHTML = '';
    const k = sel.kind, o = sel.obj;
    if (mode === 'verify') fillVerifyBar(o);
    else if (mode === 'layout') { if (k === 'measure') fillLayoutBar(o); else { hideBar(); return; } }
    else if (k === 'note') fillNoteBar(o);
    else if (k === 'lyric') fillLyricBar(o);
    else if (k === 'chord' || k === 'seg') fillChordBar(o, k);
    else if (k === 'measure') fillMeasureBar(o);
    bar.style.display = 'flex';
    // position: below the box, in page coordinates → screen
    const svg = pages[box.page];
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / R.PAGE.w;
    let left = rect.left + (box.x) * scale, top = rect.top + (box.y + box.h) * scale + 6;
    const bw = bar.offsetWidth, bh = bar.offsetHeight;
    if (left + bw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - 8 - bw);
    if (top + bh > window.innerHeight - 8) top = rect.top + box.y * scale - bh - 6;
    bar.style.left = left + 'px'; bar.style.top = top + 'px';
    const inp = bar.querySelector('input'); if (inp && inp.dataset.autofocus) { inp.focus(); inp.select(); }
  }
  window.addEventListener('scroll', hideBar, true);

  /* ---------------- note editing ---------------- */
  const DUR = [[192, '𝅝'], [96, '𝅗𝅥'], [48, '♩'], [24, '♪'], [12, '𝅘𝅥𝅯']];
  const ARTIC_CH = { staccato: '!', accent: '*', fermata: '^' };
  const pitchStr = (acc, deg, oct) => `${acc || ''}${deg}${oct > 0 ? "'".repeat(oct) : oct < 0 ? ','.repeat(-oct) : ''}`;
  /** the head token of note n with fields overridden by o — keeps stacked pitches (`1+3+5`), articulations (`! * ^`),
   *  and writes slash `/` and `x` notes in their own syntax. The tie `~` is added by the caller. */
  function noteToken(n, o) {
    const kind = o.kind || n.kind;
    const us = o.underscores != null ? o.underscores : (n.underscores || 0);
    const dots = o.dots != null ? o.dots : (n.dots || '');
    const dur = '_'.repeat(us) + dots;
    if (kind === 'slash') return '/' + dur;
    if (kind === 'x') return 'x' + dur;
    const art = (o.artic || n.artic || []).map(a => ARTIC_CH[a] || '').join('');
    if (kind === 'rest') return '0' + dur + art;
    const wasPitched = n.kind === 'note';
    const deg = o.degree != null ? o.degree : (wasPitched ? n.degree : 1);
    const acc = o.acc != null ? o.acc : (wasPitched ? (n.acc || '') : '');
    const oct = o.oct != null ? o.oct : (wasPitched ? (n.oct || 0) : 0);
    let head = pitchStr(acc, deg, oct);
    if (wasPitched && n.stacked && n.stacked.length) {
      // 8va / 8vb of the whole stack: move the upper pitches by the same number of octaves
      const dOct = o.oct != null && o.degree == null ? o.oct - (n.oct || 0) : 0;
      head += n.stacked.map(p => '+' + pitchStr(p.acc, p.degree, (p.oct || 0) + dOct)).join('');
    }
    return head + dur + art;
  }
  /** is a `~` written on this note's OWN tokens (its head or its own `-` on the same line)?
   *  n.tie can also be true because the next measure starts with a continuation `-`; that tie is not ours to rewrite. */
  function ownTilde(n) { if (!n.src) return false; const row = lines()[n.src.ln != null ? n.src.ln : n._line.src] || ''; return row.slice(n.src.a, endOf(n)).indexOf('~') >= 0; }
  /** Rewrite ONLY this note's own text: its head token and its own `-` extensions on the same line.
   *  The tie `~` it carries stays on its last own token; the note it is tied into is never touched.
   *  Extensions are changed minimally (kept / trailing ones removed / new ones appended) so chords
   *  written between them (`3 - [Em7] -`) stay where they are. Returns false when nothing was written. */
  function rewriteNote(o, override) {
    const n = o.n; if (!n.src) return false;
    const ln = o.line.src;
    const tie = (override.kind || n.kind) === 'x' ? false : override.tie != null ? override.tie : ownTilde(n); // `x` has no tie syntax
    const ext = Math.max(0, override.ext != null ? override.ext : (n.ext || 0));
    const oldExt = n.extSrc || [];
    let head;
    const pitchChange = ['kind', 'degree', 'oct', 'acc'].some(k => override[k] != null && override[k] !== (k === 'acc' ? (n.acc || '') : n[k]));
    if (n.isExt && !pitchChange) {
      // a continuation `-` at the start of a measure (holds the previous note): it can only grow / shrink by whole beats
      const us = override.underscores != null ? override.underscores : 0, dots = override.dots != null ? override.dots : '';
      if (us || dots) { ctx.toast('這是接續上一小節的延長線「-」，只能是整拍；要改成其他長度請先把它改成音符（按 1–7）'); return false; }
      head = '-';
    } else head = noteToken(n, override);
    const beam = override.beam !== undefined ? override.beam : n.beam; // manual beam mark `=` / `;` stays on the head token
    const edits = [{ ln, a: n.src.a, b: n.src.b, str: head + (tie && !ext ? '~' : '') + (beam === 'join' ? '=' : beam === 'break' ? ';' : '') }];
    const row = lines()[ln] || '';
    const keep = Math.min(ext, oldExt.length);
    for (let i = 0; i < keep; i++) edits.push({ ln, a: oldExt[i].a, b: oldExt[i].b, str: '-' + (tie && i === ext - 1 ? '~' : '') });
    for (let i = keep; i < oldExt.length; i++) { let a = oldExt[i].a; while (a > 0 && row[a - 1] === ' ') a--; edits.push({ ln, a, b: oldExt[i].b, str: '' }); }
    if (ext > oldExt.length) {
      const at = oldExt.length ? oldExt[oldExt.length - 1].b : n.src.b;
      edits.push({ ln, a: at, b: at, str: ' ' + Array.from({ length: ext - oldExt.length }, (_, i) => '-' + (tie && i === ext - oldExt.length - 1 ? '~' : '')).join(' ') });
    }
    applyEdits(edits, true);
    return true;
  }
  function stepPitch(o, d) {
    const n = o.n; if (n.kind !== 'note') return;
    let deg = n.degree + d, oct = n.oct;
    if (deg > 7) { deg = 1; oct++; } if (deg < 1) { deg = 7; oct--; }
    rewriteNote(o, { degree: deg, oct, acc: '' });
  }
  /** the note's OWN written length in ticks: its head (from `_` and `.` as written, not tuplet-scaled) + its own `-` on this line.
   *  Never includes the notes it is tied to (`~`) — duration / dot buttons work on this value only. */
  function totalTicks(n) {
    const dots = (n.dots || '').length;
    const head = n.isExt ? Q : (Q / Math.pow(2, n.underscores || 0)) * (dots === 1 ? 1.5 : dots >= 2 ? 1.75 : 1);
    return head + (n.ext || 0) * Q;
  }
  const DUR_NAME = { 192: '全音符', 96: '二分音符', 48: '四分音符', 24: '八分音符', 12: '十六分音符' };
  /** base value / dotted flag for the toolbar; v = null when the length is not one plain or dotted note value (e.g. `1. -` = 2.5 拍) */
  function baseOf(total) { for (const v of [192, 96, 48, 24, 12]) { if (total === v) return { v, dotted: false }; if (total === v * 1.5) return { v, dotted: true }; } return { v: null, dotted: false }; }
  function fmtBeats(t) { const b = t / Q; return Number.isInteger(b) ? String(b) : String(+b.toFixed(3)); }
  /** ticks one measure holds at this note's time signature */
  function measureCap(o) { const ts = (o.m && o.m.time) || (song && song.time) || { num: 4, den: 4 }; return ts.num * (4 * Q / ts.den); }
  /** write the note's own length as exactly `ticks`: whole beats become `1 - -` (a dotted half = 2 + 1 beats = `1 - -`),
   *  short values use `_` and the dot. The tie `~` and the next note are left alone (see rewriteNote). */
  function setTotalTicks(o, ticks) {
    if (ticks >= Q && ticks % Q === 0) return rewriteNote(o, { underscores: 0, dots: '', ext: ticks / Q - 1 });
    const map = { 72: [0, '.'], 36: [1, '.'], 24: [1, ''], 18: [2, '.'], 12: [2, ''] };
    const m = map[ticks]; if (!m) { ctx.toast(`${fmtBeats(ticks)} 拍沒辦法用一個音符（加附點）寫出來`); return false; }
    return rewriteNote(o, { underscores: m[0], dots: m[1], ext: 0 });
  }
  function setDuration(o, v) {
    const { dotted } = baseOf(totalTicks(o.n)); const cap = measureCap(o);
    if (v > cap) { ctx.toast(`${DUR_NAME[v]}＝${fmtBeats(v)} 拍，超過一個小節（${fmtBeats(cap)} 拍）`); return; }
    if (dotted && v * 1.5 > cap) { ctx.toast(`附點${DUR_NAME[v]}＝${fmtBeats(v * 1.5)} 拍放不下一個小節，改成不加附點的${DUR_NAME[v]}`); setTotalTicks(o, v); return; }
    setTotalTicks(o, dotted ? v * 1.5 : v);
  }
  function toggleDot(o) {
    const t = totalTicks(o.n); const { v, dotted } = baseOf(t);
    if (v == null) { ctx.toast(`這個音寫成 ${fmtBeats(t)} 拍，不是單一音符或附點音符的長度；先按一個時值鍵（全／二分／四分…）再加附點`); return; }
    if (dotted) { setTotalTicks(o, v); return; }
    const nt = v * 1.5, cap = measureCap(o);
    if (nt > cap) { ctx.toast(`${DUR_NAME[v]}加附點＝${fmtBeats(nt)} 拍，超過小節（${fmtBeats(cap)} 拍）`); return; }
    setTotalTicks(o, nt);
  }
  /** manual beaming: `=` joins this note's beam to the next note, `;` breaks it after this note (click again = automatic) */
  function setBeam(o, mode) {
    const n = o.n; if (!n.src || n.isExt) return;
    rewriteNote(o, { beam: n.beam === mode ? null : mode });
    ctx.toast(n.beam === mode ? '改回自動連桁' : mode === 'join' ? '已和下一個音連在一起（=）' : '已在這個音後面斷開（;）');
  }
  function toggleTie(o) {
    const n = o.n;
    if (n.tie && !ownTilde(n)) { ctx.toast('這個音是靠下一小節開頭的「-」延續的；要拆開請把那個 - 改成音符'); return; }
    if (!n.tie && n.tiedFrom) { // the tie comes from the note before: remove that `~` (wherever it is written: head or its last `-`, maybe on the line before)
      const pv = tiedFromNote(n);
      const t = pv ? ownTildeAt(pv.n, pv.line.src) : -1;
      if (t >= 0) { applyEdits([{ ln: pv.line.src, a: t, b: t + 1, str: '' }], true); return; }
      if (n.isExt) { ctx.toast('這個音是小節開頭的「-」，本身就是延續上一個音；要拆開請把它改成音符（按 1–7）'); return; }
    }
    rewriteNote(o, { tie: !ownTilde(n) });
  }
  /** the pitched note a tied note comes from (the previous pitched note in the song), with its line */
  function tiedFromNote(n) {
    const all = allNotes(); const i = all.findIndex(x => x.n === n);
    for (let j = i - 1; j >= 0; j--) { const p = all[j].n; if (p.kind !== 'note') continue; return p.tie && p.src ? all[j] : null; }
    return null;
  }
  /** column of the `~` written on note p's own tokens (last one), or -1 */
  function ownTildeAt(p, ln) { if (!p.src) return -1; const row = lines()[ln] || ''; const t = row.lastIndexOf('~', endOf(p) - 1); return t >= p.src.a ? t : -1; }
  /** remove the slur ( … ) that contains this note */
  function removeSlur(o) {
    const n = o.n, line = o.line; if (!n.src) return;
    const row = lines()[line.src];
    let open = -1, depth = 0;
    for (let i = n.src.a - 1; i >= 0; i--) { if (row[i] === ')') depth++; else if (row[i] === '(') { if (depth === 0) { open = i; break; } depth--; } }
    let close = -1; depth = 0;
    for (let i = n.src.b; i < row.length; i++) { if (row[i] === '(') depth++; else if (row[i] === ')') { if (depth === 0) { close = i; break; } depth--; } }
    const edits = [];
    if (close >= 0) edits.push({ ln: line.src, a: close, b: close + 1 + (row[close + 1] === ' ' ? 1 : 0), str: '' });
    if (open >= 0) edits.push({ ln: line.src, a: open, b: open + 1 + (row[open + 1] === ' ' ? 1 : 0), str: '' });
    if (!edits.length) { ctx.toast('這個音不在圓滑線裡'); return; }
    applyEdits(edits, true);
  }
  function toggleRest(o) { const n = o.n; if (n.kind === 'rest') rewriteNote(o, { kind: 'note', degree: 1, oct: 0 }); else rewriteNote(o, { kind: 'rest' }); }
  function deleteNote(o) {
    const n = o.n; if (!n.src) return;
    const l = lines()[o.line.src]; let b = n.src.bExt || n.src.b; while (l[b] === ' ') b++;
    applyEdits([{ ln: o.line.src, a: n.src.a, b, str: '' }]);
    clearSel();
  }
  function insertAfter(o) {
    const n = o.n; if (!n.src) return;
    const tok = n.kind === 'rest' ? '0' : noteToken(n, {});
    const b = n.src.bExt || n.src.b;
    applyEdits([{ ln: o.line.src, a: b, b, str: ' ' + tok }]);
    reselect('note', { ln: o.line.src, mi: sel.key.mi, ni: sel.key.ni + 1 });
  }
  function splitNote(o) {
    const n = o.n; if (!n.src || n.ext || (n.dots || '').length) { ctx.toast('只能分割沒有延長與附點的音'); return; }
    if (n.underscores >= 2) { ctx.toast('已經是十六分音符'); return; }
    const tok = noteToken(n, { underscores: n.underscores + 1 });
    applyEdits([{ ln: o.line.src, a: n.src.a, b: n.src.b, str: tok + ' ' + tok + (n.tie ? '~' : '') }], true);
  }
  function addChordAt(o) {
    const n = o.n; if (!n.src) return;
    applyEdits([{ ln: o.line.src, a: n.src.a, b: n.src.a, str: '[C] ' }]);
    const m = findNote(sel.key); if (!m) return;
    const ci = m.m.chords.findIndex(c => c.tick === m.n.tick);
    if (ci >= 0) select('chord', { ln: o.line.src, mi: sel.key.mi, ci }, { line: m.line, m: m.m, ch: m.m.chords[ci] });
  }
  function fillNoteBar(o) {
    const n = o.n;
    const name = n.kind === 'rest' ? '休止符' : (n.acc || '') + n.degree + (n.oct > 0 ? "'".repeat(n.oct) : n.oct < 0 ? ','.repeat(-n.oct) : '');
    bar.appendChild(label(`音 ${name}`));
    bar.appendChild(group(btn('▲', '音高往上（↑）', () => stepPitch(o, 1)), btn('▼', '音高往下（↓）', () => stepPitch(o, -1)), btn('8va', '高八度（Shift+↑）', () => rewriteNote(o, { oct: n.oct + 1 })), btn('8vb', '低八度（Shift+↓）', () => rewriteNote(o, { oct: n.oct - 1 })), btn('♯', '升記號', () => rewriteNote(o, { acc: n.acc === '#' ? '' : '#' }), n.acc === '#' ? 'on' : ''), btn('♭', '降記號', () => rewriteNote(o, { acc: n.acc === 'b' ? '' : 'b' }), n.acc === 'b' ? 'on' : '')));
    const bd = baseOf(totalTicks(n));
    bar.appendChild(group(...DUR.map(([t, g]) => btn(g, `${t === 192 ? '全' : t === 96 ? '二分' : t === 48 ? '四分' : t === 24 ? '八分' : '十六分'}音符`, () => setDuration(o, t), bd.v === t ? 'on' : '')), btn('·', '附點：再加一半（二分附點＝3 拍）', () => toggleDot(o), bd.dotted ? 'on' : ''), btn('⌒', n.tiedFrom && !n.tie ? '拿掉連到這個音的連結線' : '連結線到下一個音（~）', () => toggleTie(o), (n.tie || n.tiedFrom) ? 'on' : ''), (n.slurStart || n.slurCont || n.slurEnd || n.inSlur) ? btn('(⌒)', '移除這條圓滑線', () => removeSlur(o), 'on') : null));
    if (n.head < 48 && !n.isExt) bar.appendChild(group(btn('⌐¬', '符槓連到下一個音（=）；再按一次改回自動', () => setBeam(o, 'join'), n.beam === 'join' ? 'on' : ''), btn('⌐ ¬', '符槓在這個音後面斷開（;）；再按一次改回自動', () => setBeam(o, 'break'), n.beam === 'break' ? 'on' : '')));
    bar.appendChild(group(btn('𝄽', '變休止符 / 變回音（0）', () => toggleRest(o), n.kind === 'rest' ? 'on' : ''), btn('½', '切成兩個一半的音', () => splitNote(o)), btn('＋', '在後面插入一個音', () => insertAfter(o)), btn('[C]', '在這個音加和弦', () => addChordAt(o)), btn('✕', '刪除這個音（Delete）', () => deleteNote(o), 'danger')));
    if (noteRange && noteRange.ln === o.line.src) {
      const { list } = rangeNotes();
      bar.appendChild(group(label(`框住 ${list.length} 個音`), btn('⌒ 連結線', '把框住的音連起來（同音高）', tieRange), btn('( ) 圓滑線', '把框住的音畫成一條圓滑線', slurRange), btn('✂ 取消連線', '拿掉框住範圍內的連結線與圓滑線', unlinkRange, 'danger'), btn('取消框選', '', () => { noteRange = null; drawNoteRange(); showBar(null); reselect('note', sel.key); })));
    } else bar.appendChild(label('← → 選上/下一個音；Shift+點另一個音＝框一段（連結線／圓滑線）'));
  }

  /* ---------------- lyric editing ---------------- */
  function verseOf(o) { return o.line.lyrics[o.vi]; }
  /** all pitched notes of the song in order (for finding the note a tie comes from) */
  function allNotes() { const out = []; song.sections.forEach(sec => sec.lines.forEach(line => { if (line.type === 'melody') line.measures.forEach(m => m.notes.forEach(n => { if (n.kind === 'note' || n.kind === 'slash') out.push({ n, line }); })); })); return out; }
  /** a syllable on a tied / slurred-into note means it is sung → untie it (remove ~ on the note before) / end the slur before it */
  function makeSingable(o) {
    const n = o.n, line = o.line; if (singable(n) || !n.src) return false;
    const edits = [];
    const ls = lines();
    if (n.tiedFrom) {
      const pv = tiedFromNote(n); const t = pv ? ownTildeAt(pv.n, pv.line.src) : -1;
      if (t >= 0) edits.push({ ln: pv.line.src, a: t, b: t + 1, str: '' });
    }
    if (n.slurCont) {
      const row = ls[line.src];
      const close = row.indexOf(')', n.src.a);
      if (close >= 0) edits.push({ ln: line.src, a: close, b: close + 1, str: '' });
      edits.push({ ln: line.src, a: n.src.a, b: n.src.a, str: ') ' });
    }
    if (!edits.length) return false;
    applyEdits(edits);
    ctx.toast(n.tiedFrom ? '已拿掉連結線，這個音現在可以唱字' : '已把圓滑線提前結束，這個音現在可以唱字');
    return true;
  }
  function setLyric(o, text) {
    const n = o.n, vi = o.vi, line = o.line;
    text = text.trim().replace(/\s+/g, '+');
    const l = n.lyric && n.lyric[vi];
    const force = !singable(n);               // tied / slurred-into note: the syllable is written as =字
    if (l && l.src) {
      if (!text) { applyEdits([{ ln: l.src.ln, a: l.src.a, b: l.src.b, str: force ? '' : '_' }], true); return; }
      applyEdits([{ ln: l.src.ln, a: l.src.a, b: l.src.b, str: (force ? '=' : '') + text }], true); return;
    }
    if (!text) return;
    const verse = verseOf(o);
    if (force) {
      // put it right after the syllable of the nearest earlier note that has one (so it lands on this note)
      let prevSrc = null;
      outer: for (const m of line.measures) { for (const x of m.notes) { if (x === n) break outer; const lx = x.lyric && x.lyric[vi]; if (lx && lx.src) prevSrc = lx.src; } }
      if (!verse) { insertLine(line.src, 'w: =' + text); reselect('lyric', sel.key); return; }
      if (prevSrc) applyEdits([{ ln: prevSrc.ln, a: prevSrc.b, b: prevSrc.b, str: ' =' + text }], true);
      else applyEdits([{ ln: verse.src, a: verse.base, b: verse.base, str: '=' + text + ' ' }], true);
      return;
    }
    let pad = 0, seen = false;
    for (const m of line.measures) { for (const x of m.notes) { if (x === n) { seen = true; break; } if (singable(x) && !(x.lyric && x.lyric[vi])) pad++; } if (seen) break; }
    if (verse) { const l0 = lines()[verse.src]; const tail = ' ' + '_ '.repeat(pad) + text; applyEdits([{ ln: verse.src, a: l0.length, b: l0.length, str: tail }], true); }
    else { insertLine(line.src, 'w: ' + '_ '.repeat(pad) + text); reselect('lyric', sel.key); }
  }
  /** syllable index (in verse.syl) that a note currently holds; -1 when it has none */
  function sylIndexOf(verse, n, vi) { const l = n.lyric && n.lyric[vi]; if (!l || !l.src) return -1; return verse.syl.findIndex(sy => sy.a === l.src.a); }
  function isGap(sy) { return !sy || sy.empty || sy.ext; }
  function sylToken(sy) { if (!sy) return '_'; if (sy.empty) return '_'; if (sy.ext) return '-'; return sy.raw || sy.text; }
  /** Move the selected syllables (zone) one note earlier/later and re-pack the rest:
   *  other syllables stay on their notes unless the moved ones land on them, then they are pushed the same way
   *  until a gap (_ or -) absorbs the push. Pushed past the first note → merged onto the first note with `+`.
   *  Pushed past the last note → left at the end of the line (the checker will say 歌詞比音符多). */
  function shiftLyrics(line, vi, fromKey, toKey, dir) {
    const verse = line.lyrics[vi]; if (!verse) { ctx.toast('這一行沒有歌詞'); return; }
    const sylOf = n => { const l = n.lyric && n.lyric[vi]; return l && l.src ? verse.syl.find(sy => sy.a === l.src.a) || null : null; };
    // every pitched note in order; movable = singable and not in a locked measure; the rest keep their syllable (forced =字, locked bars)
    const seq = []; line.measures.forEach((m, mi) => m.notes.forEach((n, ni) => { if (n.kind === 'note') seq.push({ mi, ni, n, fixed: !singable(n) || isLockedM(line, m), sy: sylOf(n) }); }));
    const mov = seq.filter(x => !x.fixed);
    const kf = mov.findIndex(x => x.mi === fromKey.mi && x.ni === fromKey.ni);
    if (kf < 0) { ctx.toast(seq.some(x => x.mi === fromKey.mi && x.ni === fromKey.ni && x.fixed) ? '這個音的字是固定的（連音上的字或已確認的小節）' : '找不到這個音'); return; }
    const kt = toKey ? mov.findIndex(x => x.mi === toKey.mi && x.ni === toKey.ni) : kf;
    if (kt < 0) return;
    const i1 = Math.min(kf, kt), i2 = Math.max(kf, kt);
    const extra = (verse.extra || []).slice();           // syllables beyond the last note
    const slots = mov.map(x => x.sy).concat(extra);
    const L = slots.length;
    if (!slots[i1]) { ctx.toast('這個音沒有字可以移'); return; }
    const zone = []; for (let i = i1; i <= Math.min(i2, L - 1); i++) { zone.push(slots[i]); slots[i] = null; }
    const out = slots.slice(); const leftOver = [], rightOver = [];
    const place = (tok, i) => {
      for (;;) {
        if (i < 0) { leftOver.unshift(tok); return; }
        if (i >= L) { rightOver.push(tok); return; }
        const cur = out[i];
        if (isGap(cur)) { out[i] = tok; return; }
        out[i] = tok; tok = cur; i += dir;
      }
    };
    zone.forEach((tok, k) => { if (tok != null && !isGap(tok)) place(tok, i1 + k + dir); else if (tok != null) { const j = i1 + k + dir; if (j >= 0 && j < L && out[j] == null) out[j] = tok; } });
    if (leftOver.length) { const first = out[0]; out[0] = { text: leftOver.map(sylToken).join('+') + (first && !isGap(first) ? '+' + sylToken(first) : '') }; ctx.toast('前面沒有空位：擠到第一個音上（用 + 把字併在同一個音）'); }
    rightOver.forEach(t => out.push(t));
    // weave: fixed notes keep their own syllable, movable ones take the shuffled ones, leftovers at the end
    const full = []; let j = 0;
    seq.forEach(x => { if (x.fixed) { if (x.sy) full.push(x.sy); } else full.push(out[j++]); });
    while (j < out.length) full.push(out[j++]);
    let last = full.length - 1; while (last >= 0 && (full[last] == null || full[last].empty)) last--;
    const toks = full.slice(0, last + 1).map(sylToken);
    const l0 = lines()[verse.src];
    applyEdits([{ ln: verse.src, a: verse.base, b: l0.length, str: toks.join(' ') }]);
    const nf = mov[Math.max(0, Math.min(mov.length - 1, i1 + dir))], nt = mov[Math.max(0, Math.min(mov.length - 1, i2 + dir))];
    const line2 = lineByLn(line.src);
    if (line2 && nf) {
      if (lyricRange || toKey) lyricRange = { ln: line.src, vi, from: { mi: nf.mi, ni: nf.ni }, to: { mi: nt.mi, ni: nt.ni } };
      select('lyric', { ln: line.src, mi: nf.mi, ni: nf.ni, vi }, { line: line2, m: line2.measures[nf.mi], n: line2.measures[nf.mi].notes[nf.ni], vi }, true);
      drawLyricRange();
    }
  }
  /** re-distribute verse vi of the section over its singable notes, line by line (fixes "少一個字 / 多一個字" chains) */
  function reflowLyrics(line0, vi) {
    const sec = song.sections.find(sc => sc.lines.includes(line0)); if (!sec) return;
    const melAll = sec.lines.filter(l => l.type === 'melody');
    // locked lines keep their lyrics: only the run of unlocked lines around the clicked line is re-flowed
    const lk = l => isLocked(l) || l.measures.some(m => m.locked);
    let i0 = melAll.indexOf(line0), i1 = i0; while (i0 > 0 && !lk(melAll[i0 - 1])) i0--; while (i1 + 1 < melAll.length && !lk(melAll[i1 + 1])) i1++;
    const mel = melAll.slice(i0, i1 + 1);
    if (lk(line0)) { ctx.toast('這一行有已確認的小節；先解鎖再重排'); return; }
    const toks = []; mel.forEach(l => { const v = l.lyrics[vi]; if (v) v.syl.forEach(sy => toks.push(sylToken(sy))); });
    if (!toks.length) { ctx.toast('這一段沒有歌詞'); return; }
    const ls = lines(); let k = 0; const edits = []; const inserts = [];
    mel.forEach(l => {
      const nN = lineNotes(l).length; if (!nN) return;
      const mine = toks.slice(k, k + nN); k += nN;
      if (l === mel[mel.length - 1]) mine.push(...toks.slice(k)); // leftovers stay at the end of the section
      let last = mine.length - 1; while (last >= 0 && mine[last] === '_') last--;
      const text = mine.slice(0, last + 1).join(' ');
      const v = l.lyrics[vi];
      if (v) edits.push({ ln: v.src, a: v.base, b: ls[v.src].length, str: text });
      else if (text) inserts.push({ after: l.src + (l.lyrics.length ? l.lyrics[l.lyrics.length - 1].src - l.src : 0), text: 'w: ' + text });
    });
    applyEdits(edits);
    inserts.sort((a, b) => b.after - a.after).forEach(ins => insertLine(ins.after, ins.text));
    ctx.toast('已照音符重新分配這一段的歌詞');
  }
  function fillLyricBar(o) {
    const l = o.n.lyric && o.n.lyric[o.vi];
    bar.appendChild(label(singable(o.n) ? '歌詞' : '歌詞（連音上的字，存成 =字）'));
    const inp = document.createElement('input'); inp.type = 'text'; inp.value = l ? l.text : ''; inp.dataset.autofocus = '1'; inp.className = 'ei'; inp.placeholder = '這個音的字';
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); setLyric(o, inp.value); moveSel(1, 'lyric'); } if (e.key === 'Escape') hideBar(); if (e.key === 'Tab') { e.preventDefault(); setLyric(o, inp.value); moveSel(e.shiftKey ? -1 : 1, 'lyric'); } e.stopPropagation(); });
    bar.appendChild(inp);
    bar.appendChild(group(btn('套用', 'Enter', () => setLyric(o, inp.value)), btn('⇥', '下一個音（Tab）', () => { setLyric(o, inp.value); moveSel(1, 'lyric'); }), btn('－', '這個音沒有字（延長）', () => { const ll = o.n.lyric && o.n.lyric[o.vi]; if (ll && ll.src) applyEdits([{ ln: ll.src.ln, a: ll.src.a, b: ll.src.b, str: '-' }], true); }), btn('✕', '清掉這個字', () => setLyric(o, ''), 'danger')));
    const zone = lyricRange && lyricRange.ln === o.line.src;
    const fromKey = zone ? lyricRange.from : { mi: sel.key.mi, ni: sel.key.ni }, toKey = zone ? lyricRange.to : null;
    bar.appendChild(group(label(zone ? '框住的字' : '這個字'), btn('往後 ▶', '移到後一個音；撞到的字會跟著往後退到空位', () => shiftLyrics(o.line, o.vi, fromKey, toKey, 1)), btn('◀ 往前', '移到前一個音；撞到的字會跟著往前退到空位', () => shiftLyrics(o.line, o.vi, fromKey, toKey, -1)), zone ? btn('取消框選', '', () => { lyricRange = null; drawLyricRange(); showBar(null); reselect('lyric', sel.key); }) : null));
    bar.appendChild(group(btn('↹ 跨行重排', '把這一段的歌詞照音符順序重新分配到每一行（修完少字／多字後用）', () => reflowLyrics(o.line, o.vi))));
    bar.appendChild(label(zone ? 'Shift+點另一個字可改範圍' : 'Shift+點另一個字＝框一段；其他字會自動讓位'));
  }

  /* ---------------- chord editing ---------------- */
  function chordSrc(o, k) { return k === 'seg' ? o.seg.src : o.ch.src; }
  function setChord(o, k, name) {
    const src = chordSrc(o, k); if (!src) return;
    name = name.trim();
    const ln = k === 'seg' ? o.line.src : src.ln;
    if (!name) { const l = lines()[ln]; let b = src.b; while (l[b] === ' ') b++; applyEdits([{ ln, a: src.a, b, str: '' }]); clearSel(); return; }
    const opt = (k === 'seg' ? o.seg : o.ch).optional && !/^\(.*\)$/.test(name); // re-naming an optional chord keeps it optional
    applyEdits([{ ln, a: src.a, b: src.b, str: '[' + (opt ? '(' + name + ')' : name) + ']' }], true);
  }
  function moveChord(o, dir) {
    const m = o.m, ch = o.ch; if (!ch.src) return;
    const all = []; o.line.measures.forEach(mm => mm.notes.forEach(n => { if (n.src && !n.implicit) all.push(n); }));
    let idx = all.findIndex(n => n.src.a >= ch.src.b);
    if (ch.atEnd || idx < 0) idx = all.length;
    const target = all[idx + dir];
    if (!target) { ctx.toast('已經在這一行的邊緣'); return; }
    const l = lines()[o.line.src]; let b = ch.src.b; while (l[b] === ' ') b++;
    const tokTxt = l.slice(ch.src.a, ch.src.b);
    const text = (/^\[.*\]$/.test(tokTxt) ? tokTxt : '[' + (ch.optional ? '(' + ch.name + ')' : ch.name) + ']') + ' '; // keep `[(G)]` optional markers etc.
    const edits = [{ ln: o.line.src, a: ch.src.a, b, str: '' }, { ln: o.line.src, a: target.src.a, b: target.src.a, str: text }];
    applyEdits(edits);
    // reselect by name near the target
    const line = lineByLn(o.line.src); if (!line) return;
    for (let mi = 0; mi < line.measures.length; mi++) { const mm = line.measures[mi]; const ci = mm.chords.findIndex(c => c.name === ch.name && c.src && Math.abs(c.src.a - (target.src.a + (dir < 0 ? 0 : -text.length))) < 4); if (ci >= 0) { select('chord', { ln: line.src, mi, ci }, { line, m: mm, ch: mm.chords[ci] }, true); return; } }
  }
  function fillChordBar(o, k) {
    const cur = k === 'seg' ? o.seg.chord : o.ch.name;
    bar.appendChild(label('和弦'));
    const inp = document.createElement('input'); inp.type = 'text'; inp.value = cur; inp.dataset.autofocus = '1'; inp.className = 'ei'; inp.placeholder = '例 G, Am7, D/F#';
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); setChord(o, k, inp.value); } if (e.key === 'Escape') hideBar(); e.stopPropagation(); });
    bar.appendChild(inp);
    const st = ctx.getState ? ctx.getState() : {};
    const alts = (global.MstSubst && song) ? global.MstSubst.alternatives(T.parseChord(cur), song.key) : [];
    if (alts.length) { const sl = document.createElement('select'); sl.className = 'ei'; const o0 = document.createElement('option'); o0.value = ''; o0.textContent = '更好聽的替代…'; sl.appendChild(o0); alts.forEach(a => { const op = document.createElement('option'); op.value = a.name; op.textContent = `${T.prettyChordName(a.name)} — ${a.why}`; sl.appendChild(op); }); sl.addEventListener('change', () => { if (sl.value) setChord(o, k, sl.value); }); bar.appendChild(sl); }
    const g = group(btn('套用', 'Enter', () => setChord(o, k, inp.value)));
    if (k === 'chord') { g.appendChild(btn('◀', '移到前一個音', () => moveChord(o, -1))); g.appendChild(btn('▶', '移到後一個音', () => moveChord(o, 1))); }
    g.appendChild(btn('♪', '試聽這個和弦', () => { if (global.MstAudio) { const A = global.MstAudio; A.unlock(); const v = global.MstChords.voicing(T.chordToString(T.parseChord(inp.value || cur))); if (v) { const fr = v.frets.map(f => f < 0 ? null : f + (st.capo || 0)); A.playStrum('D', fr, A.now() + 0.05, true); } } }));
    g.appendChild(btn('✕', '刪除和弦', () => setChord(o, k, ''), 'danger'));
    bar.appendChild(g);
  }

  /* ---------------- measure bar ---------------- */
  function fillMeasureBar(o) {
    const idx = measureNumber(o.m);
    bar.appendChild(label(`第 ${idx} 小節${o.m.uncertain ? '（' + o.m.uncertain + '）' : ''}`));
    if (isLockedM(o.line, o.m)) {
      bar.appendChild(label(isLocked(o.line) ? '✓ 這一行已確認，鎖定不可改' : '✓ 這小節已確認，鎖定不可改'));
      bar.appendChild(group(btn('🔓 解鎖這小節', '', () => setLockedMeasure(o.line, o.m, false)), btn('🔓 整行解鎖並標記有問題', '拿掉確認、加上 # ? 讓驗證模式再列出', () => { setLocked(o.line, false); setTimeout(() => { const l2 = lineByLn(o.line.src); if (l2) markLine(l2, '第 ' + idx + ' 小節請再確認'); }, 0); })));
      return;
    }
    bar.appendChild(group(btn('選取文字', '在左邊選取這小節的文字（也可以雙擊小節）', () => { if (o.m.src) { selectText(o.line.src, o.m.src.a, o.m.src.b); ctx.editor.focus(); } }), btn('↹ 跨行重排歌詞', '把這一段的歌詞照音符順序重新分配到每一行', () => reflowLyrics(o.line, 0)), btn('⚑ 標記有問題', '在這一行加上 # ? 註解，驗證模式會列出', () => markLine(o.line, '第 ' + idx + ' 小節請再確認')), btn('✓ 這小節正確', '寫死這小節：鎖定不可改，其他小節照常調整', () => setLockedMeasure(o.line, o.m, true)), btn('✓ 整行正確', '這一行改好了：鎖定', () => setLocked(o.line, true)), btn('▶ 從這裡播', '練習模式從這小節開始', () => { if (global.MstApp && global.MstApp.playFromMeasure) global.MstApp.playFromMeasure(o.line.src, o.line.measures.indexOf(o.m)); })));
    if (canUndo()) bar.appendChild(group(btn('↶ 復原', '復原上一個譜上修改（Ctrl+Z）', undo)));
    bar.appendChild(label('點音符、和弦、歌詞可直接改；換行請用上方「📐 排版」'));
  }
  /** 排版 mode: only line-break actions (they never change notes or words; every result is re-checked) */
  function fillLayoutBar(o) {
    const st = st_();
    const mi = o.line.measures.indexOf(o.m), n = o.line.measures.length;
    bar.appendChild(label(`第 ${measureNumber(o.m)} 小節（這一行第 ${mi + 1}／${n} 小節）`));
    if (st.perLine && st.perLine !== 'source') {
      bar.appendChild(label('「每行」不是照原稿：畫面自己重新切行，換行工具看不出效果'));
      bar.appendChild(group(btn('改成「照原稿」', '每行改回照 .mst 的換行', () => { if (ctx.setPerLine) ctx.setPerLine('source'); clearSel(); ctx.renderNow(); })));
      return;
    }
    if (!global.MstReflow || o.line.standalone) { bar.appendChild(label('這一行不能換行')); return; }
    if (isLocked(o.line)) {
      bar.appendChild(label('✓ 這一行已確認鎖定：到「✏️ 編輯」解鎖後才能換行'));
      if (canUndo()) bar.appendChild(group(btn('↶ 復原', '復原上一個修改（Ctrl+Z）', undo)));
      return;
    }
    const can = global.MstReflow.canDo(song, o.line.src);
    const rows = rowsOf(o.line), ri = rowIndexOf(o.line, mi), row = rows[ri], lastRow = ri === rows.length - 1;
    if (rows.length > 1) bar.appendChild(label(`這一行畫成 ${rows.length} 行，這是第 ${ri + 1} 行`));
    bar.appendChild(group(label('換行'),
      mi > 0 ? btn('✂ 從這裡換行', '這一小節開始新的一行（歌詞、v2、tab 一起切）', () => doReflow('split', o.line, mi)) : null,
      ri > 0 || can.join || can.crossJoin ? btn('⤒', ri > 0 || can.join ? '這一行（畫面上的這一行）併到上一行' : '上一行在別的段落：段落開頭要另起一行（按一下看說明）', () => doReflow('join', o.line, mi, ri)) : null,
      !lastRow || can.pull || can.crossPull ? btn('⤴', !lastRow || can.pull ? '把下一行的第一小節拉上來，接在這行最後' : '下一行在別的段落：段落開頭要另起一行（按一下看說明）', () => doReflow('pull', o.line, mi, ri)) : null,
      !lastRow || row.end > row.start || can.push ? btn('⤵', '把這行最後一小節推到下一行', () => doReflow('push', o.line, mi, ri)) : null));
    if (canUndo()) bar.appendChild(group(btn('↶ 復原', '復原上一個修改（Ctrl+Z）', undo)));
    const lay = label('只搬小節、不改音符和歌詞；放不下時會建議密度'); lay.className += ' lay'; bar.appendChild(lay);
  }
  function measureNumber(m) { let k = 0; for (const sec of song.sections) for (const line of sec.lines) if (line.type === 'melody') for (const mm of line.measures) { k++; if (mm === m) return k; } return '?'; }
  function markLine(line, text) {
    const ls = lines(); const ln = line.src; const sc = P.splitComment(ls[ln]);
    if (sc.comment) { if (sc.comment.uncertain) { ctx.toast('這一行已經有標記'); return; } if (/^(✓|✔)/.test(sc.comment.text)) { insertLine(ln - 1, '# ? ' + text); if (ctx.onIssueChange) ctx.onIssueChange(); return; } applyEdits([{ ln, a: sc.comment.a, b: ls[ln].length, str: '# ? ' + text + '（' + sc.comment.text + '）' }], true); return; }
    applyEdits([{ ln, a: ls[ln].length, b: ls[ln].length, str: '   # ? ' + text }], true);
    if (ctx.onIssueChange) ctx.onIssueChange();
  }

  /* ---------------- verify mode ---------------- */
  function computeIssues() {
    verifyIssues = [];
    const ls = lines();
    (song.issues || []).forEach(is => { const gm = /第\s*(\d+)\s*小節/.exec(is.text || ''); verifyIssues.push({ kind: 'uncertain', ln: is.line, text: is.text, a: is.a, b: is.b, trailing: is.trailing, gnum: gm ? +gm[1] : null }); });
    (song.warnings || []).forEach(w => verifyIssues.push({ kind: 'warning', ln: w.line - 1, text: w.msg, mi: w.mi }));
    // lyric coverage: singable notes without a syllable in a verse that has lyrics (ignoring instrumental lines)
    song.sections.forEach(sec => sec.lines.forEach(line => {
      if (line.type !== 'melody') return;
      line.lyrics.forEach((verse, vi) => {
        let missing = 0; line.measures.forEach(m => m.notes.forEach(n => { if (singable(n) && !(n.lyric && n.lyric[vi])) missing++; }));
        if (missing && verse.syl.length) verifyIssues.push({ kind: 'check', ln: line.src, text: `第 ${vi + 1} 段歌詞比音少 ${missing} 個字（若是間奏／延音可忽略）` });
      });
    }));
    // repeat sanity: a :| with no |: before it is usually a misread end barline |]
    { let open = false; song.sections.forEach(sec => sec.lines.forEach(line => { if (line.type !== 'melody') return; line.measures.forEach((m, mi) => { if (m.barStart === '|:') open = true; if (m.barEnd === ':|' || m.barEnd === ':|:') { if (!open) verifyIssues.push({ kind: 'check', ln: line.src, mi, text: `這行第 ${mi + 1} 小節的 :| 前面沒有 |:，若原稿是細＋粗的終止線請改成 |]` }); if (m.barEnd === ':|') open = false; } }); })); }
    // dedupe
    const seen = new Set(); verifyIssues = verifyIssues.filter(i => { const k = i.kind + i.ln + i.text; if (seen.has(k)) return false; seen.add(k); return true; });
    verifyIssues.forEach((is, i) => { is.id = i; });
    return verifyIssues;
  }
  function issueForMeasure(line, m) {
    const lnSet = new Set([line.src]); line.lyrics.forEach(v => lnSet.add(v.src));
    const mi = line.measures.indexOf(m);
    const gnum = measureNumber(m);
    const cands = verifyIssues.filter(is => lnSet.has(is.ln));
    // an issue that names a measure applies to that measure only; otherwise to the whole line
    if (isLockedM(line, m)) return null;
    return cands.find(is => (is.mi != null && is.mi === mi) || (is.gnum != null && is.gnum === gnum)) || cands.find(is => is.mi == null && is.gnum == null) || null;
  }
  function issues() { return verifyIssues; }
  function resolveIssue(is) {
    if (is.kind === 'uncertain') {
      const ls = lines(); const l = ls[is.ln] || '';
      if (is.trailing) { let a = is.a; while (a > 0 && l[a - 1] === ' ') a--; applyEdits([{ ln: is.ln, a, b: l.length, str: '   # ✓' }]); }
      else { ls.splice(is.ln, 1); setText(ls.join('\n')); ctx.renderNow(); const line = lineByLn(is.ln); if (line) setLocked(line, true); }
    } else {
      const line = lineByLn(is.ln) || (song.sections.flatMap(sc => sc.lines).find(l => l.type === 'melody' && l.lyrics.some(v => v.src === is.ln)));
      if (line) setLocked(line, true);
    }
    if (ctx.onIssueChange) ctx.onIssueChange();
  }
  function fillVerifyBar(o) {
    const line = o.line; const m = o.m;
    const is = m ? issueForMeasure(line, m) : null;
    bar.appendChild(label(m ? `第 ${measureNumber(m)} 小節` : '和弦'));
    if (is) {
      const t = document.createElement('span'); t.className = 'el issue'; t.textContent = (is.kind === 'warning' ? '⚠ ' : is.kind === 'check' ? '☐ ' : '? ') + is.text; bar.appendChild(t);
      if (m) bar.appendChild(btn('✓ 這小節正確', '寫死這小節（鎖定），剩下的再調', () => setLockedMeasure(line, m, true), 'ok'));
      bar.appendChild(btn('✓ 整行正確', '移除標記、鎖定整行', () => resolveIssue(is), 'ok'));
    } else if (m && isLockedM(line, m)) { bar.appendChild(label('✓ 已確認鎖定')); bar.appendChild(btn('🔓 解鎖這小節', '', () => isLocked(line) ? setLocked(line, false) : setLockedMeasure(line, m, false))); return; }
    else { bar.appendChild(label('沒有標記')); if (m) bar.appendChild(btn('✓ 這小節正確', '鎖定這小節', () => setLockedMeasure(line, m, true), 'ok')); bar.appendChild(btn('✓ 整行正確', '鎖定整行', () => setLocked(line, true), 'ok')); }
    bar.appendChild(group(btn('✏ 去修正', '切到編輯模式並選取', () => { if (global.MstApp) global.MstApp.setMode('edit'); if (m && m.src) { selectText(line.src, m.src.a, m.src.b); } setTimeout(() => reselect('measure', sel ? sel.key : null), 50); }), !is && m ? btn('⚑ 標記', '標記這小節有問題', () => markLine(line, '第 ' + measureNumber(m) + ' 小節請再確認')) : null));
  }

  /* ---------------- keyboard ---------------- */
  function moveSel(d, kind) {
    if (!sel) return;
    const k = sel.kind === 'lyric' || kind === 'lyric' ? 'lyric' : 'note';
    const line = lineByLn(sel.key.ln); if (!line) return;
    const all = []; line.measures.forEach((m, mi) => m.notes.forEach((n, ni) => { if (!n.implicit && (k === 'note' || singable(n))) all.push({ mi, ni, n, m }); }));
    const i = all.findIndex(x => x.mi === sel.key.mi && x.ni === sel.key.ni);
    const nx = all[i + d]; if (!nx) return;
    select(k, { ln: line.src, mi: nx.mi, ni: nx.ni, vi: sel.key.vi || 0 }, { line, m: nx.m, n: nx.n, vi: sel.key.vi || 0 });
  }
  function onKey(e) {
    if (mode !== 'edit' && mode !== 'layout') return;
    const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) { if (undoStack.length) { e.preventDefault(); undo(); } return; }
    if (!sel) return;
    if (mode === 'layout') { if (e.key === 'Escape') clearSel(); return; } // no content keys in 排版
    const o = sel.obj;
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveSel(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); moveSel(1); return; }
    if (e.key === 'Escape') { clearSel(); return; }
    if (sel.kind !== 'note') return;
    if (e.key === 'ArrowUp') { e.preventDefault(); if (e.shiftKey) rewriteNote(o, { oct: o.n.oct + 1 }); else stepPitch(o, 1); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); if (e.shiftKey) rewriteNote(o, { oct: o.n.oct - 1 }); else stepPitch(o, -1); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteNote(o); return; }
    if (/^[1-7]$/.test(e.key)) { e.preventDefault(); rewriteNote(o, { kind: 'note', degree: +e.key, acc: '' }); return; }
    if (e.key === '0') { e.preventDefault(); rewriteNote(o, { kind: 'rest' }); return; }
    if (e.key === '.') { e.preventDefault(); toggleDot(o); return; }
    if (e.key === '~') { e.preventDefault(); toggleTie(o); return; }
    if (e.key === '-') { e.preventDefault(); rewriteNote(o, { ext: (o.n.ext || 0) + 1 }); return; }
    if (e.key === '_') { e.preventDefault(); rewriteNote(o, { underscores: Math.min(2, o.n.underscores + 1), ext: 0 }); return; }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); insertAfter(o); return; }
  }

  global.MstEdit = { init, attach, clearSel, issues, computeIssues, resolveIssue, selectText, markLine, get sel() { return sel; }, reselect, undo, canUndo, resetUndo, reflow: doReflow, rowsOf,
    _pure: { noteToken, parseLockComment, mergeLockComment } };
})(typeof window !== 'undefined' ? window : globalThis);
