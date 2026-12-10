/* MuSheefacT — 排版方案 (layout presets, phase B) tests: static/js/layouts.js (sha256, measureIndex vs the Python
   counterpart, preset ops on breaks arrays, stale clamping, undo history) and render.js renderPreset (jianpu end to end:
   rows cut exactly at breaks, page breaks, fixed breaks, forced rows, stale presets, section labels mid-row). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');

module.exports = function layoutTests(h) {
  const { ok, eq, section } = h;
  // render.js in node: stub canvas + minimal SVG DOM (as tests/js/onepage.js)
  const ctx2 = { measureText: s => ({ width: Array.from(String(s)).reduce((a, c) => a + (/[　-鿿＀-￯]/.test(c) ? 1 : 0.6), 0) * (parseFloat((/(\d+(?:\.\d+)?)px/.exec(ctx2.font || '13px') || [0, 13])[1]) || 13) }), font: '' };
  class FakeEl {
    constructor(tag) { this.tagName = tag; this.attrs = {}; this.childNodes = []; this.style = {}; this.textContent = ''; }
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] != null ? this.attrs[k] : null; }
    appendChild(c) { this.childNodes.push(c); c.parentNode = this; return c; }
    insertBefore(c, ref) { const i = this.childNodes.indexOf(ref); if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c); c.parentNode = this; return c; }
    get children() { return this.childNodes; } get firstChild() { return this.childNodes[0] || null; }
    remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter(x => x !== this); }
    querySelector() { return null; } querySelectorAll() { return []; } addEventListener() { }
    getContext() { return ctx2; }
  }
  const all = (el, pred, out = []) => { if (pred(el)) out.push(el); (el.childNodes || []).forEach(c => all(c, pred, out)); return out; };
  const textOf = el => el.textContent || '';
  const H = { console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN, document: { createElement: t => new FakeEl(t), createElementNS: (ns, t) => new FakeEl(t) } };
  H.globalThis = H; vm.createContext(H);
  for (const f of ['theory.js', 'parser.js', 'svgutil.js', 'chords.js', 'layouts.js', 'render.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), H, { filename: f });
  H.MstTheory.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'theory.json'), 'utf8')));
  const P = H.MstParser, R = H.MstRender, LY = H.MstLayouts;

  section('排版方案: sha256 (= Python hashlib on UTF-8)');
  {
    eq(LY.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'sha256: empty');
    eq(LY.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'sha256: abc');
    eq(LY.sha256('a'.repeat(1000)), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3', 'sha256: 1000 bytes (many blocks)');
    eq(LY.sha256('你好🎵'), LY.sha256('你好🎵'), 'sha256: surrogate pairs encode as one code point');
  }

  const SONG = [
    'title: 排版', 'key: C', 'time: 4/4', '',
    '[A段]', '| 1 2 3 4 | 5 6 7 1\' |', 'w: 一 二 三 四 五 六 七 八', '| 1 2 3 4 |', 'w: 一 二 三 四', '',
    '[B段]', '| 1 2 3 4 | 5 - - - |', 'w: 在 我 裡 面 的', '[C]和弦 [G]歌詞', '| 3 3 3 3 |', 'w: 三 三 三 三', '',
    '[C段]', '| 1 2 3 4 | 5 6 7 1\' |', 'w: 你 創 造 各 有 不 同 啊', '| 3 - - - |', 'w: 中',
  ].join('\n') + '\n';

  section('排版方案: measureIndex (MST-SPEC §14.3)');
  {
    const sg = P.parse(SONG);
    const mi = LY.measureIndex(sg);
    eq(mi.count, 9, 'measureIndex: 9 measures (chord-lyric line has none)');
    eq(mi.list.map(x => [x.ln, x.mi]), [[5, 0], [5, 1], [7, 0], [11, 0], [11, 1], [14, 0], [18, 0], [18, 1], [20, 0]], 'measureIndex: order of appearance across sections');
    ok(mi.of(sg.sections[2].lines[0].measures[0]) === 7 && mi.of({}) === 0, 'measureIndex: of(measure) → its number, 0 for others');
    eq(LY.measureIndex(P.parse('key: C\n|: 1 2 3 4 :| 5 - - - |\nv2: | 1 1 1 1 | 2 2 2 2 |\n>> A\n')).count, 2, 'measureIndex: repeats not unrolled, v2 not counted, >> none');
    eq(R._.measureIndexOf(sg).count, 9, 'render uses the same numbering');
  }

  section('排版方案: measureIndex and sha256 vs Python (mst.songpkg)');
  {
    const files = fs.readdirSync(path.join(ROOT, 'tests', 'fixtures', 'songs')).filter(f => f.endsWith('.mst')).map(f => path.join(ROOT, 'tests', 'fixtures', 'songs', f))
      .concat([path.join(ROOT, 'tests', 'fixtures', 'v2-full.mst')])
      .concat(fs.readdirSync(path.join(__dirname, 'fixtures')).filter(f => f.endsWith('.mst')).map(f => path.join(__dirname, 'fixtures', f)))
      .concat(fs.existsSync(path.join(ROOT, 'data', 'examples')) ? fs.readdirSync(path.join(ROOT, 'data', 'examples')).filter(f => f.endsWith('.mst')).map(f => path.join(ROOT, 'data', 'examples', f)) : []);
    const py = findPython();
    if (!py) console.log('  (skip) Python with the mst package not found — set MST_PYTHON');
    else {
      const out = spawnSync(py, [path.join(__dirname, 'measure_index_py.py')].concat(files), { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
      if (!ok(out.status === 0, 'measureIndex (python): script ran', out.stderr)) return;
      const res = JSON.parse(out.stdout);
      let same = 0, shaSame = 0;
      files.forEach(f => {
        const text = fs.readFileSync(f, 'utf8');
        const js = LY.measureIndex(P.parse(text)).list.map(x => [x.ln, x.mi]);
        if (ok(JSON.stringify(js) === JSON.stringify(res[f].index), `measureIndex = python: ${path.basename(f)}`, `${js.length} vs ${res[f].index.length}`)) same++;
        if (LY.sha256(text) === res[f].sha) shaSame++;
      });
      eq(shaSame, files.length, `sha256 = python for all ${files.length} files`);
      console.log(`  python (${py}): ${same}/${files.length} files numbered identically`);
    }
  }

  section('排版方案: presets (normalize, stale, clamp, names)');
  {
    const n = LY.normalize({ name: ' 一頁版 ', breaks: [5, 1, 5, 0, 'x', 3], page_breaks: [2], spacing: { marginTop: '30', bad: 'x' }, extra: 1 });
    eq([n.name, n.density, n.fit, n.breaks, n.page_breaks, n.spacing, n.based_on_sha, n.extra], ['一頁版', 'auto', null, [1, 3, 5], [2], { marginTop: 30 }, null, 1], 'normalize: defaults, sorted unique breaks, unknown keys kept');
    const sha = LY.sha256(SONG);
    ok(!LY.isStale({ based_on_sha: sha }, SONG), 'isStale: same text → fresh');
    ok(!LY.isStale({ based_on_sha: LY.sha256(SONG.replace(/\n/g, '\r\n')) }, SONG), 'isStale: same text with CRLF on disk → fresh');
    ok(LY.isStale({ based_on_sha: sha }, SONG + '| 1 |\n'), 'isStale: text changed → stale');
    ok(!LY.isStale({ based_on_sha: null }, SONG), 'isStale: no fingerprint → not stale');
    const c = LY.clampToSong({ breaks: [1, 4, 9, 12, 30] }, 9);
    eq([c.layout.breaks, c.dropped], [[1, 4, 9], 2], 'clampToSong: breaks beyond the last measure dropped');
    eq(LY.uniqueName('我的排版', ['我的排版 1', '我的排版 3']), '我的排版 2', 'uniqueName: first free number');
    eq(LY.copyName('一頁版', ['一頁版', '一頁版 (2)']), '一頁版 (3)', 'copyName');
    ok(LY.checkName('  ', []).error && LY.checkName('原稿排版', []).error && LY.checkName('a', ['a']).error && LY.checkName('a', ['a'], 'a').name === 'a' && LY.checkName('x'.repeat(41), []).error, 'checkName: empty / reserved / taken / too long');
  }

  section('排版方案: ops on breaks (pull / push / join / split / page break)');
  {
    // rows: [1-3] [4-6] [7] [8-9], row 2 (measure 7) starts a line that cannot join (fixed)
    const s0 = { starts: [1, 4, 7, 8], pb: [3], fixed: new Set([1, 7]), count: 9 };
    let r = LY.ops.pull(s0, 0);
    eq([r.starts, r.pb, r.grown], [[1, 5, 7, 8], [3], 0], 'pull: next row\'s first measure moves up');
    eq(LY.ops.pull(s0, 1).error, LY.FIXED_WHY, 'pull: a fixed row start is refused');
    r = LY.ops.pull({ starts: [1, 4, 5], pb: [2], fixed: new Set([1]), count: 9 }, 0);
    eq([r.starts, r.pb], [[1, 5], [1]], 'pull: a one-measure next row merges (page breaks below shift up)');
    ok(LY.ops.pull(s0, 3).error, 'pull: last row has nothing below');
    r = LY.ops.push(s0, 0);
    eq([r.starts, r.grown], [[1, 3, 7, 8], 1], 'push: last measure into the next row');
    r = LY.ops.push(s0, 1);
    eq([r.starts, r.pb, r.grown], [[1, 4, 6, 7, 8], [4], null], 'push: next row fixed → a new row (page breaks below shift down)');
    ok(LY.ops.push(s0, 2).error, 'push: a one-measure row cannot push');
    r = LY.ops.push(s0, 3);
    eq(r.starts, [1, 4, 7, 8, 9], 'push: from the last row → a new last row');
    r = LY.ops.join(s0, 1);
    eq([r.starts, r.pb, r.grown], [[1, 7, 8], [2], 0], 'join: row merges into the one above');
    eq(LY.ops.join(s0, 2).error, LY.FIXED_WHY, 'join: fixed start refused');
    r = LY.ops.join(s0, 3);
    eq([r.starts, r.pb], [[1, 4, 7], []], 'join: a page-break row joined loses its page break');
    ok(LY.ops.join(s0, 0).error, 'join: first row refused');
    r = LY.ops.split(s0, 5);
    eq([r.starts, r.pb], [[1, 4, 5, 7, 8], [4]], 'split: new row start, page breaks below shift');
    ok(LY.ops.split(s0, 4).error && LY.ops.split(s0, 10).error, 'split: already a row start / out of range');
    r = LY.ops.pageBreak(s0, 1);
    eq(r.pb, [1, 3], 'pageBreak: on');
    eq(LY.ops.pageBreak(s0, 3).pb, [], 'pageBreak: toggles off');
    ok(LY.ops.pageBreak(s0, 0).error, 'pageBreak: first row is already at the top');
    eq(LY.withRows({ name: 'x', density: 0.72 }, r), { name: 'x', density: 0.72, breaks: [1, 4, 7, 8], page_breaks: [1, 3] }, 'withRows: breaks + page_breaks into the preset');
    // the ops do not mutate their input
    eq([s0.starts, s0.pb], [[1, 4, 7, 8], [3]], 'ops: input untouched');
    // adoptRows: drawn rows (with a forced piece) → starts; planned page breaks → drawn row indices
    const ad = LY.adoptRows([{ g: 1, r: 0, fixed: true }, { g: 4, r: 1 }, { g: 6, r: 1, sub: true }, { g: 8, r: 2 }], [2]);
    eq([ad.starts, ad.pb, Array.from(ad.fixed)], [[1, 4, 6, 8], [3], [1]], 'adoptRows: forced pieces become rows, page breaks follow their planned row');
  }

  section('排版方案: undo history');
  {
    const hi = LY.history(3);
    hi.push({ kind: 'layout', before: 'a', after: 'b' }); hi.push({ kind: 'layout', before: 'b', after: 'c' });
    eq(hi.undo().after, 'c', 'history: undo returns the last entry');
    eq(hi.topRedo().before, 'b', 'history: it can be redone');
    eq(hi.redo().after, 'c', 'history: redo');
    hi.undo(); hi.push({ kind: 'text', before: 'b', after: 'x' });
    eq([hi.size, hi.redoSize], [2, 0], 'history: a new edit clears redo');
    hi.push({ kind: 'text' }); hi.push({ kind: 'text' });
    eq(hi.size, 3, 'history: limited');
    eq(LY.snapshot({ layouts: [{ name: 'a' }] }, 'a'), LY.snapshot({ layouts: [{ name: 'a' }] }, 'a'), 'snapshot: comparable');
  }

  section('排版方案: render (jianpu end to end)');
  {
    const sg = P.parse(SONG);
    const src = R.render(sg, { view: 'jianpu' });
    eq(src.rows.map(r => r.g), [1, 3, 4, 6, 7, 9], '原稿排版: one row per .mst line (rows carry global measure numbers)');
    // a preset with the 原稿 rows looks the same
    const same = R.render(P.parse(SONG), { view: 'jianpu', layout: { breaks: src.rows.map(r => r.g) } });
    eq([same.layout.rows.map(r => r.g), same.length, same.layout.forced.length], [[1, 3, 4, 6, 7, 9], src.length, 0], 'preset seeded from 原稿 rows: same rows');
    eq(same.layout.rows.map(r => r.fixed), [true, false, false, true, false, false], 'rows: fixed starts = lines that cannot join the one before (staff/jianpu cross sections; chord-lyric line breaks the flow)');
    // join across a section (A段's 2nd row + B段's 1st row), and B段's label drawn mid-row
    const sg2 = P.parse(SONG);
    const j = R.render(sg2, { view: 'jianpu', layout: { breaks: [1, 3, 6, 7, 9] } });
    eq(j.layout.rows.map(r => [r.g, r.n]), [[1, 2], [3, 3], [6, 1], [7, 2], [9, 1]], 'breaks: rows cut exactly there (A段 measure 3 + B段 measures 4–5 on one row)');
    const bFirst = sg2.sections[1].lines[0].measures[0].notes[0], aLast = sg2.sections[0].lines[1].measures[0].notes[3];
    ok(bFirst._pos && aLast._pos && Math.abs(bFirst._pos.y - aLast._pos.y) < 1, 'breaks: B段 continues A段\'s row');
    const labels = all(j[0], e => e.tagName === 'text' && /段$/.test(textOf(e))).map(textOf);
    eq(labels.filter(t => t === 'B段').length, 1, 'breaks: B段 label drawn once (mid-row)');
    ok(bFirst._line === sg2.sections[1].lines[0] && sg2.sections[1].lines[0].measures[0]._box, 'breaks: notes still map to their own .mst line, measures have hit boxes');
    // a fixed break cannot be removed by leaving it out of breaks: the chord-lyric line still ends the flow
    const fx = R.render(P.parse(SONG), { view: 'jianpu', layout: { breaks: [1] } });
    eq(fx.layout.rows.filter(r => r.fixed).map(r => r.g), [1, 6], 'fixed breaks: a chord-lyric line still starts a new row after it');
    eq(fx.layout.rows.filter(r => r.fixed).map(r => r.why || null), [null, 'chordlyric'], 'fixed breaks: rows say why (joinFlow reason)');
    const adf = LY.adoptRows(same.layout.rows, []); adf.count = 9;
    eq(LY.ops.join(adf, 3).error, LY.FIXED_TEXT.chordlyric, 'ops: a fixed row refuses with the specific reason');
    eq(LY.ops.join(adf, 1).starts, [1, 4, 6, 7, 9], 'ops: a row that can join does');
    // page breaks (planned row indices)
    const pb = R.render(P.parse(SONG), { view: 'jianpu', layout: { breaks: [1, 3, 4, 6, 7, 9], page_breaks: [2, 4] } });
    eq(pb.length, 3, 'page_breaks: two page breaks → three pages');
    const rowPage = pb.layout.rows.map(r => r.ms[0]._box.page);
    eq(rowPage, [0, 0, 1, 1, 2, 2], 'page_breaks: rows 2 and 4 start pages');
    // a row too wide for one system: cut again (no overlap) and reported
    const wide = 'key: C\n' + Array.from({ length: 6 }, () => '| 1 2 3 4 5 6 7 1\' | 1 2 3 4 5 6 7 1\' |\nw: 一 二 三 四 五 六 七 八 一 二 三 四 五 六 七 八\n').join('');
    const fw = R.render(P.parse(wide), { view: 'jianpu', layout: { breaks: [1] } });
    ok(fw.layout.forced.length === 1 && fw.layout.forced[0].r === 0 && fw.layout.forced[0].n === 12 && fw.layout.rows.length > 1 && fw.layout.rows.slice(1).every(r => r.sub && r.r === 0), 'forced: a 12-measure row is cut again, reported with its planned row', JSON.stringify(fw.layout.forced));
    ok(fw.layout.forced[0].need > fw.layout.forced[0].avail, 'forced: says how much room it needs', JSON.stringify(fw.layout.forced[0]));
    // stale: breaks beyond the end (content shortened) are dropped, the page still renders
    const st = R.render(P.parse(SONG), { view: 'jianpu', layout: { breaks: [1, 3, 12, 40], page_breaks: [9] } });
    eq([st.layout.dropped, st.layout.rows[0].g, st.length], [2, 1, 1], 'stale preset: breaks past the end dropped, unknown page breaks ignored, no crash');
    // no breaks → rows by width (fill), like 縮成一頁
    const fill = R.render(P.parse(SONG), { view: 'jianpu', layout: {} });
    ok(fill.layout.rows.length < src.rows.length && fill.layout.forced.length === 0, 'no breaks: rows by width', JSON.stringify(fill.layout.rows.map(r => [r.g, r.n])));
    // fit: 1 page
    const long = 'key: C\n' + Array.from({ length: 14 }, (_, i) => `[S${i}]\n| 1 2 3 4 | 5 6 7 1' |\nw: 一 二 三 四 五 六 七 八\n| 1 - - - |\nw: 九\n`).join('');
    const pl = R.render(P.parse(long), { view: 'jianpu' }), pf = R.render(P.parse(long), { view: 'jianpu', layout: { fit: { pages: 1 } } });
    ok(pl.length > 1 && pf.length === 1 && pf.layout.one === true && pf.layout.spacingLevel != null, 'fit {pages: 1}: a long song on one page', `${pl.length} → ${pf.length}`);
    // spacing: stored knobs are clamped to the minimums; constants restored
    const sp = R.render(P.parse(SONG), { view: 'jianpu', layout: { spacing: { marginTop: 2, lyricGap: 99, nope: 3 } } });
    eq([sp.layout.spacing.marginTop, sp.layout.spacing.lyricGap, 'nope' in sp.layout.spacing], [24, 40, false], 'spacing: clamped to [min, max], unknown keys ignored by the renderer');
    eq([R.PAGE.mt, R.PAGE.mb], [44, 44], 'spacing: page margins restored after rendering');
    // the parsed song is not changed and the text is never involved
    const sg3 = P.parse(SONG), before = JSON.stringify(sg3.sections.map(s => s.lines.map(l => (l.measures || []).length)));
    R.render(sg3, { view: 'jianpu', layout: { breaks: [1, 2, 3] } });
    eq(JSON.stringify(sg3.sections.map(s => s.lines.map(l => (l.measures || []).length))), before, 'render with a preset does not change the parsed song');
  }
};

function findPython() {
  const cands = [process.env.MST_PYTHON,
    path.join(ROOT, '.venv', 'Scripts', 'python.exe'), path.join(ROOT, '.venv', 'bin', 'python'),
    path.resolve(ROOT, '..', '..', '..', '.venv', 'Scripts', 'python.exe'), path.resolve(ROOT, '..', '..', '..', '.venv', 'bin', 'python'),
    'python', 'python3'].filter(Boolean);
  for (const c of cands) {
    if (/[\\/]/.test(c) && !fs.existsSync(c)) continue;
    const r = spawnSync(c, ['-c', 'import mst.songpkg'], { cwd: ROOT, encoding: 'utf8', timeout: 20000 });
    if (r.status === 0) return c;
  }
  return null;
}

if (require.main === module) {
  let passed = 0, failed = 0;
  const h = { ok: (c, n, d) => { if (c) passed++; else { failed++; console.log('  ✗ ' + n + (d ? ' — ' + d : '')); } return c; }, section: t => console.log('\n# ' + t) };
  h.eq = (a, b, n) => h.ok(JSON.stringify(a) === JSON.stringify(b), n, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  module.exports(h);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
