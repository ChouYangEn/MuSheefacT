'use strict';
/* 排版方案 / 縮成一頁: rows that run across an @key section and across lines with a different number of lyric rows
   (Chorus @key=A, Interlude without words …): joined like any other section, drawn in each measure's own key. */
const fs = require('fs'), path = require('path'), vm = require('vm');
module.exports = function keyJoinTests({ ok, eq, section, ROOT }) {
  const JS = path.join(ROOT, 'static', 'js');
  const ctx2 = { font: '', measureText: s => ({ width: Array.from(String(s)).reduce((w, ch) => w + (/[⺀-￯]/.test(ch) ? 13 : 7), 0) }) };
  class FakeEl {
    constructor(t) { this.tagName = t; this.attrs = {}; this.childNodes = []; this.style = {}; this.textContent = ''; }
    setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k]; }
    appendChild(c) { this.childNodes.push(c); return c; } get children() { return this.childNodes; } get firstChild() { return this.childNodes[0] || null; }
    remove() { } querySelector() { return null; } querySelectorAll() { return []; } addEventListener() { } getContext() { return ctx2; }
  }
  const all = (el, pred, out = []) => { if (pred(el)) out.push(el); (el.childNodes || []).forEach(c => all(c, pred, out)); return out; };
  const H = { console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN, document: { createElement: t => new FakeEl(t), createElementNS: (ns, t) => new FakeEl(t) } };
  H.globalThis = H; vm.createContext(H);
  for (const f of ['theory.js', 'parser.js', 'svgutil.js', 'chords.js', 'layouts.js', 'render.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), H, { filename: f });
  H.MstTheory.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'theory.json'), 'utf8')));
  const P = H.MstParser, R = H.MstRender, LY = H.MstLayouts;
  const texts = svg => all(svg, e => e.tagName === 'text').map(e => e.textContent || e.childNodes.map(c => c.textContent).join('')).filter(Boolean);
  const SONG = ['key: C', 'time: 4/4', '',
    '[Pre]', '| [C] 1 2 3 4 | [G] 5 - - - |', 'w: 一 二 三 四 五', 'w: a b c d e', '',
    '[Chorus @key=A]', '| [A] 1 2 3 4 | [E] 5 - - - |', 'w: 六 七 八 九 十', '',
    '[Interlude]', '| [C] 1 - - - |'].join('\n');

  section('接行: across @key and different lyric rows');
  {
    const sg = P.parse(SONG);
    const src = R.render(sg, { view: 'jianpu' });
    const base = LY.adoptRows(R.render(P.parse(SONG), { view: 'jianpu', layout: { breaks: src.rows.map(r => r.g) } }).layout.rows, []); base.count = 5;
    const j = LY.ops.join(base, 1);
    eq([j.error || null, j.starts], [null, [1, 5]], 'ops.join: a Chorus with its own key and fewer verses joins the row above');
    const j2 = LY.ops.join(Object.assign({}, base, j, { count: 5 }), 1);
    eq([j2.error || null, j2.starts], [null, [1]], 'ops.join: … and so does an Interlude without words');
    // a preset saved before (every drawn row in breaks) keeps its rows: nothing moves by itself
    const old = R.render(P.parse(SONG), { view: 'jianpu', layout: { breaks: [1, 3, 5] } });
    eq(old.layout.rows.map(r => [r.g, r.n]), [[1, 2], [3, 2], [5, 1]], 'a stored preset with all its rows: same rows as before');
    // one row for everything, shown in D: each measure keeps its own section's key and verses
    const one = P.parse(SONG), pg = R.render(one, { view: 'jianpu', key: 'D', layout: { breaks: [1] } });
    eq(pg.layout.rows.map(r => [r.g, r.n]), [[1, 5]], 'one row across all three sections');
    const t = texts(pg[0]);
    ok(t.includes('Chorus  (Key B)'), 'the @key label moves along with the shown key', JSON.stringify(t));
    ok(t.includes('Interlude  (Key D)'), 'a section back in the song key says so when it continues an @key row', JSON.stringify(t));
    ok(['D', 'A', 'B', 'F♯'].every(c => t.some(x => x === c)), 'chords in their own section\'s key', JSON.stringify(t));
    const m = one.sections.map(s => s.lines[0].measures[0].notes[0]);
    eq(m.map(n => n._lyricPos.length), [2, 1, 1], 'a note has lyric places for its own line\'s verses only');
    ok(Math.abs(m[0]._pos.y - m[2]._pos.y) < 1, 'all on the same row');
  }

  section('純享 左右兩欄: spreadColumns');
  {
    const sum = (hs, [a, b]) => hs.slice(a, b).reduce((x, y) => x + y, 0);
    const covers = (r, n) => r.cols.reduce((at, [a, b]) => (a === at && b > a ? b : NaN), 0) === n;
    const box = { w: 900, h: 1000 }, w = 738;
    // one page: two even columns, as wide as half the screen
    const hs = [100].concat(Array(8).fill(110));
    let r = LY.spreadColumns(hs, w, box);
    eq([r.spreads, r.cols, Math.round(r.scale * 738)], [1, [[0, 5], [5, 9]], 900], 'one page → one screen, even columns, full width');
    // a little too long at full width: shrink so everything is still on one screen
    const mid = Array(18).fill(110); r = LY.spreadColumns(mid, w, box);
    ok(r.spreads === 1 && r.cols.length === 2 && r.scale < 900 / 738 && r.scale >= 0.72 * 900 / 738 && covers(r, 18), 'longer → shrinks to stay on one screen', JSON.stringify(r));
    // too long for that: several screens, never smaller than 72% of the full width, nothing cut off
    const long = Array(60).fill(110); r = LY.spreadColumns(long, w, box);
    ok(r.spreads > 1 && r.cols.length <= r.spreads * 2 && r.scale >= 0.72 * 900 / 738 && covers(r, 60) && r.cols.every(c => sum(long, c) * r.scale <= 1000.5), 'long → screens to turn, every column fits the height', JSON.stringify(r));
    // odd shapes do not hang or lose anything
    r = LY.spreadColumns([3000], w, box); ok(r.cols.length === 1 && 3000 * r.scale <= 1000.5, 'one very tall unit is scaled to the screen', JSON.stringify(r));
    eq(LY.spreadColumns([], w, box).cols, [], 'nothing to show');
  }
};
