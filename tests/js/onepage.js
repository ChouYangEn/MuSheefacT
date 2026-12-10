/* MuSheefacT — 「每行 → 縮成一頁」 tests: render.js joinFlow (cross-section join on parsed songs), cutRows (rows by a fit
   test), fitSearch (density search with a stub measure), and the jianpu view end to end (labels mid-system, notes mapped). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');

module.exports = function onePageTests(h) {
  const { ok, eq, section } = h;
  // render.js in node: stub canvas (0.6 em per character, wide characters 1 em) + a minimal SVG DOM (as tests/js/reflow.js)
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
  const H = { console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN, document: { createElement: t => new FakeEl(t), createElementNS: (ns, t) => new FakeEl(t) } };
  H.globalThis = H; vm.createContext(H);
  for (const f of ['theory.js', 'parser.js', 'svgutil.js', 'chords.js', 'render.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), H, { filename: f });
  H.MstTheory.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'theory.json'), 'utf8')));
  const P = H.MstParser, R = H.MstRender, _ = R._;

  // the owner's case: B段 and C段 written as separate sections (a header must start its own line), one lyric row each
  const SONG = [
    'key: D', 'time: 4/4', '',
    '[Intro]', '| 1 2 3 4 | 5 6 7 1\' |', '',
    '[A段]', '| 1 2 3 4 | 5 6 7 1\' |', 'w: 一 二 三 四 五 六 七 八', 'w: a b c d e f g h',
    '| 1 2 3 4 |', 'w: 一 二 三 四', 'w: a b c d', '',
    '[B段]', '| 1 2 3 4 | 5 - - - |', 'w: 在 我 裡 面 的', '',
    '[C段]', '| 1 2 3 4 | 5 6 7 1\' |', 'w: 你 創 造 各 有 不 同 啊', '| 3 - - - |', 'w: 中', '',
    '[D段 @key=E]', '| 1 2 3 4 |', 'w: 你 造 我 們', '',
    '[E段]', '[G]我們 [C]一起唱', '| 1 2 3 4 |', 'w: 再 回 到 最',
  ].join('\n');

  section('縮成一頁: joinFlow (cross-section join)');
  {
    const sg = P.parse(SONG);
    const { groups, breaks } = _.joinFlow(sg, true);
    const names = groups.map(g => g.sec.name + ':' + g.lines.length + (g.first ? '' : '*'));
    // Intro (0 rows) ≠ A段 (2 rows) ≠ B段 (1 row); B + C join (C's label mid-system); D段 has its own key; E段 starts with a chord-lyric line
    eq(names, ['Intro:1', 'A段:1', 'B段:1', 'C段:0*', 'D段:1', 'E段:2'], 'joinFlow: which sections keep lines (and whose label is drawn)');
    const b = groups[2].lines[0];
    ok(b._joined && b.measures.length === 5, 'joinFlow: B段 + both C段 lines → one run of 5 measures', b.measures.length);
    eq(b._sectionStarts.map(s => [s.mi, s.sec.name]), [[2, 'C段']], 'joinFlow: C段 starts at measure 3 of the run');
    ok(b.measures[2] === sg.sections[3].lines[0].measures[0], 'joinFlow: measures are the parsed ones (notes keep n._line / _box)');
    ok(groups[1].lines[0].measures.length === 3, 'joinFlow: A段 lines join within the section');
    ok(sg.sections[2].lines[0].measures.length === 2 && !sg.sections[2].lines[0]._joined, 'joinFlow: the parsed song is not changed');
    eq(Object.assign({}, breaks), { rows: 2, key: 1, chordlyric: 1 }, 'joinFlow: break reasons counted');
    // without cross (other views): only within a section
    const g2 = _.joinFlow(sg, false).groups;
    eq(g2.map(g => g.lines.length), [1, 1, 1, 1, 1, 2], 'joinFlow cross=false: no run crosses a header');
    eq(_.joinFlow(sg, false).breaks.section, 2, 'joinFlow cross=false: B→C and C→D headers count as breaks');
    // a line with v2 / wt: / overflowing lyrics
    const sg3 = P.parse('key: C\n[A]\n| 1 2 3 4 |\nw: a b c d\nwt: one\n[B]\n| 1 2 3 4 |\nw: a b c d\n| 1 2 3 4 |\nw: a b c d\nv2: | 1 - - - |\n| 5 5 5 5 |\nw: a b c d e\n| 1 1 1 1 |\nw: q q q q\n');
    const r3 = _.joinFlow(sg3, true);
    eq(r3.groups.map(g => g.lines.map(l => l.measures.length)), [[1], [1, 1, 1, 1]], 'joinFlow: wt: ends a run, v2 stays alone, overflow ends a run');
    eq(Object.assign({}, r3.breaks), { wt: 1, staves: 1, overflow: 1 }, 'joinFlow: … and says why');
    // drum: lines are never drawn: they do not break a run
    const sg4 = P.parse('key: C\n| 1 2 3 4 |\ndrum: x x x x\n| 1 2 3 4 |\n');
    eq(_.joinFlow(sg4, true).groups[0].lines.map(l => l.measures.length), [2], 'joinFlow: drum: lines are skipped');
  }

  section('縮成一頁: cutRows (rows by width)');
  {
    const widths = [3, 3, 3, 3, 3, 3, 3];                          // 7 measures, a row holds 10 → greedy 3+3+1
    const fitsW = (ws, cap) => (a, b) => ws.slice(a, b).reduce((x, y) => x + y, 0) <= cap;
    eq(_.cutRows(7, fitsW(widths, 10)), [[0, 3], [3, 5], [5, 7]], 'cutRows: 7 by 3 → 3 + 2 + 2 (no lonely last measure)');
    eq(_.cutRows(6, fitsW(widths, 10)), [[0, 3], [3, 6]], 'cutRows: 6 → 3 + 3');
    eq(_.cutRows(3, fitsW(widths, 10)), [[0, 3]], 'cutRows: fits one row');
    eq(_.cutRows(3, () => false), [[0, 1], [1, 2], [2, 3]], 'cutRows: nothing fits → one measure per row');
    const wide = [2, 2, 2, 2, 6, 6];                                // even by count (3+3) does not fit: rebalance by width
    const rows = _.cutRows(6, fitsW(wide, 10));
    ok(rows.every(([a, b]) => b - a === 1 || fitsW(wide, 10)(a, b)), 'cutRows: every row fits', JSON.stringify(rows));
    eq(rows.length, 3, 'cutRows: as few rows as greedy');
    eq(rows.map(([a, b]) => b - a).reduce((x, y) => x + y, 0), 6, 'cutRows: every measure once');
    eq(_.cutRows(0, () => true), [], 'cutRows: empty');
  }

  section('縮成一頁: fitSearch (density search, stub measure)');
  {
    const measureBy = table => k => ({ pages: Math.ceil(table[k]), used: table[k] });
    let s = _.fitSearch([0.95, 0.85, 0.72, 0.65], measureBy({ 0.95: 1.6, 0.85: 1.2, 0.72: 0.9, 0.65: 0.8 }));
    eq([s.k, s.one, s.tried.length], [0.72, true, 3], 'fitSearch: the roomiest level that gives one page; stops there');
    s = _.fitSearch([0.95, 0.85, 0.72, 0.65], measureBy({ 0.95: 0.7, 0.85: 0.6, 0.72: 0.5, 0.65: 0.4 }));
    eq([s.k, s.tried.length], [0.95, 1], 'fitSearch: one page already at the roomiest');
    s = _.fitSearch([0.95, 0.85, 0.72, 0.65], measureBy({ 0.95: 2.6, 0.85: 1.9, 0.72: 1.5, 0.65: 1.4 }));
    eq([s.k, s.one, s.r.pages, s.tried.map(t => t.used)], [0.65, false, 2, [2.6, 1.9, 1.5, 1.4]], 'fitSearch: none fits → fewest pages, the closest to one page among equals');
    s = _.fitSearch([0.95, 0.85, 0.72], k => ({ 0.95: { pages: 3, used: 2.2 }, 0.85: { pages: 2, used: 1.3 }, 0.72: { pages: 3, used: 2.01 } })[k]);
    eq(s.k, 0.85, 'fitSearch: fewer pages wins over less room');
    s = _.fitSearch([0.85], measureBy({ 0.85: 3.2 }));
    eq([s.k, s.i, s.r.pages], [0.85, 0, 4], 'fitSearch: one level (簡譜 / fixed density)');
  }

  section('縮成一頁: jianpu end to end');
  {
    const textOf = el => el.textContent || el.childNodes.filter(c => typeof c === 'string').join('');
    const sg = P.parse(SONG);
    const src = R.render(sg, { view: 'jianpu', perLine: 'source' });
    const one = R.render(sg, { view: 'jianpu', perLine: 'onepage' });
    ok(one.onePage && one.onePage.pages === one.length && one.onePage.k === null, 'render onepage: reports pages (no density for jianpu)', JSON.stringify(one.onePage && { p: one.onePage.pages, k: one.onePage.k }));
    ok(one.onePage.longest && one.onePage.longest.frac > 0 && one.onePage.breaks.rows === 2, 'render onepage: longest section and break reasons', JSON.stringify(one.onePage));
    const labels = all(one[0], e => e.tagName === 'text' && /段|Intro/.test(textOf(e))).map(textOf);
    ok(['Intro', 'A段', 'B段', 'C段', 'E段'].every(n => labels.some(t => t.startsWith(n))), 'render onepage: every section label is drawn once', JSON.stringify(labels));
    eq(labels.filter(t => t.startsWith('C段')).length, 1, 'render onepage: C段 label once');
    // C段's label sits right before C段's first note, on the same row as B段's last note
    const c0 = sg.sections[3].lines[0].measures[0].notes[0], bLast = sg.sections[2].lines[0].measures[1].notes[0];
    const cLab = all(one[0], e => e.tagName === 'text' && textOf(e) === 'C段')[0];
    ok(c0._pos && bLast._pos && Math.abs(c0._pos.y - bLast._pos.y) < 1, 'render onepage: C段 continues B段\'s row', JSON.stringify([c0._pos && c0._pos.y, bLast._pos && bLast._pos.y]));
    ok(cLab && c0._pos && +cLab.getAttribute('x') + R.PAGE.mx < c0._pos.x && +cLab.getAttribute('x') + R.PAGE.mx > bLast._pos.x, 'render onepage: the label is between B段\'s last note and C段\'s first', cLab && cLab.getAttribute('x'));
    ok(c0._line === sg.sections[3].lines[0], 'render onepage: notes still map to their own .mst line');
    ok(sg.sections[3].lines[0].measures[0]._box, 'render onepage: measures get hit boxes');
    // source mode is unchanged by the option existing
    const src2 = R.render(P.parse(SONG), { view: 'jianpu', perLine: 'source' });
    eq(src2.length, src.length, 'render source: same pages as before');
    ok(!src2.onePage, 'render source: no onePage report');
    // a long song: rows never fail the fit test (no overlap) and the page count shrinks
    const long = 'key: C\n' + Array.from({ length: 12 }, (_, i) => `[S${i}]\n| 1 2 3 4 | 5 6 7 1' |\nw: 一 二 三 四 五 六 七 八\n| 1 - - - |\nw: 九\n`).join('');
    const ps = R.render(P.parse(long), { view: 'jianpu', perLine: 'source' }), po = R.render(P.parse(long), { view: 'jianpu', perLine: 'onepage' });
    ok(po.used < ps.used * 0.6, 'render onepage: a 12-section song takes much less room', `${ps.used.toFixed(2)} → ${po.used.toFixed(2)}`);
  }

  section('縮成一頁: vertical spacing before density, fitLayout');
  {
    const lv = _.layoutLevels(P.parse('key: C\n| 1 |\n'), { view: 'staff', densities: [0.95, 0.85] });
    eq(lv.map(l => l.k + '/' + l.s), ['0.95/0', '0.95/1', '0.95/2', '0.95/3', '0.85/0', '0.85/1', '0.85/2', '0.85/3'], 'layoutLevels: tighter spacing before the next density');
    eq(_.layoutLevels(P.parse('key: C\n| 1 |\n'), { view: 'staff', staffScale: '0.72' }).map(l => l.k), [0.72, 0.72, 0.72, 0.72], 'layoutLevels: a fixed density only squeezes spacing');
    // minimums of the tightest level
    const t = Object.assign({}, _.SPACING_DEFAULT, _.SPACING_LEVELS[_.SPACING_LEVELS.length - 1]);
    ok(t.marginTop >= 24 && t.marginBottom >= 26 && t.lyricFloor <= 8 && t.jpLyricUp <= 2 && t.staffVerse >= 14 && t.jpVerse >= 16 && t.labelRow >= 14 && t.lyricGap >= 11 && t.sectionGap >= 2, 'spacing: the tightest level keeps the minimums', JSON.stringify(t));
    // withSpacing restores the shared constants
    const before = [R.PAGE.mt, R.PAGE.mb, _.STAFF.verseGap, _.STAFF.labelRow];
    _.withSpacing(_.SPACING_LEVELS[2], () => eq([R.PAGE.mt, _.STAFF.verseGap], [30, 14], 'withSpacing: applied inside'));
    eq([R.PAGE.mt, R.PAGE.mb, _.STAFF.verseGap, _.STAFF.labelRow], before, 'withSpacing: restored afterwards');
    // a song that spills a little at normal spacing fits by squeezing the spacing (jianpu: no density at all)
    const make = n => 'key: C\n' + Array.from({ length: n }, (_, i) => `[S${i}]\n| 1 2 3 4 | 5 6 7 1' |\n` + (i % 2 ? 'w: 一 二 三 四 五 六 七 八\nw: a b c d e f g h\n' : 'w: 一 二 三 四 五 六 七 八\n')).join('');
    let hit = null;
    for (let n = 6; n < 40 && !hit; n++) { const lay = R.fitLayout(P.parse(make(n)), { view: 'jianpu' }); if (lay.tried[0].pages === 2 && lay.one) hit = { n, lay }; }
    ok(hit && hit.lay.spacingLevel > 0 && hit.lay.density === null, 'fitLayout: a one-row spill fits on one page by squeezing vertical space', hit && JSON.stringify({ n: hit.n, s: hit.lay.spacingLevel, tried: hit.lay.tried }));
    if (hit) {
      const sg = P.parse(make(hit.n));
      ok(hit.lay.rows.length > 0 && hit.lay.rows.every(r => typeof r.ln === 'number' && r.mi >= 0 && r.n > 0), 'fitLayout: rows say which .mst line / measure each system starts at', JSON.stringify(hit.lay.rows.slice(0, 3)));
      const pg = R.render(sg, { view: 'jianpu', perLine: 'onepage' });
      eq([pg.length, pg.onePage.spacingLevel], [1, hit.lay.spacingLevel], 'render onepage: uses fitLayout\'s result');
      // a stored 排版方案 without breaks (rows by width) at that spacing draws the same rows
      const stored = R.render(P.parse(make(hit.n)), { view: 'jianpu', layout: { density: hit.lay.density, spacing: hit.lay.spacing } });
      const rowsOf = rs => JSON.stringify(rs.map(r => [r.ln, r.mi, r.n]));
      eq([stored.length, rowsOf(stored.layout.rows)], [1, rowsOf(hit.lay.rows)], 'render with a stored layout preset (no breaks): same pages and rows');
      eq(R.PAGE.mt, 44, 'render: page margins back to normal afterwards');
    }
  }
};

if (require.main === module) {
  let passed = 0, failed = 0;
  const h = { ok: (c, n, d) => { if (c) passed++; else { failed++; console.log('  ✗ ' + n + (d ? ' — ' + d : '')); } return c; }, section: t => console.log('\n# ' + t) };
  h.eq = (a, b, n) => h.ok(JSON.stringify(a) === JSON.stringify(b), n, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  module.exports(h);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
