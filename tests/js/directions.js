/* MuSheefacT — direction placement: D.S./D.C./Fine right-aligned at the end of their own measure (same system),
   Segno / Coda drawn as real signs, directions never overlapping chord labels or each other. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');

module.exports = function directionTests(h) {
  const { ok, eq, section } = h;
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
  const size = (d, ds) => ds.size;

  section('directions: placeDirections (pure)');
  {
    const dir = (text, tick, atEnd) => ({ text, tick, atEnd: !!atEnd, kind: /^(Fine|D\.[SC]\..*|Segno|Coda|To Coda)$/.test(text) ? 'structure' : 'text' });
    const xOf = t => 100 + t;
    let p = _.placeDirections([dir('Fine', 0, false)], 100, 300, xOf, [], size, 'jianpu');
    ok(Math.abs(p[0].x1 - 296) < 0.01 && p[0].row === 0, 'Fine written mid-measure is right-aligned at the measure end', JSON.stringify(p[0] && [p[0].x0, p[0].x1, p[0].row]));
    p = _.placeDirections([dir('D.S. al Coda', 192, true)], 100, 300, xOf, [{ x0: 102, x1: 115, row: 0 }], size, 'staff');
    eq(p[0].row, 0, 'end mark stays on the chord row when the chord is elsewhere');
    p = _.placeDirections([dir('Fine', 192, true)], 100, 300, xOf, [{ x0: 250, x1: 299, row: 0 }], size, 'staff');
    eq(p[0].row, 1, 'end mark over a chord label is lifted a row');
    p = _.placeDirections([dir('D.S. al Coda', 192, true), dir('Fine', 192, true)], 100, 200, xOf, [], size, 'staff');
    ok(p[0].row !== p[1].row || p[0].x1 + 2 <= p[1].x0 || p[1].x1 + 2 <= p[0].x0, 'two end marks of one measure do not overlap', JSON.stringify(p.map(q => [q.x0, q.x1, q.row])));
    // an end mark of one measure and a Coda at the start of the next share the row without touching
    const occ = [];
    const a = _.placeDirections([dir('D.S. al Coda', 192, true)], 100, 250, xOf, occ, size, 'staff');
    const b = _.placeDirections([dir('Coda', 0, false)], 250, 400, t => 250 + 10 + t, occ, size, 'staff');
    ok(a[0].row === 0 && b[0].row === 0 && a[0].x1 < b[0].x0, 'D.S. at a barline and Coda after it stay on the chord row, apart', JSON.stringify([a[0].x1, b[0].x0]));
    eq(['Segno', 'Coda', 'To Coda', 'Fine'].map(t => _.dirSign({ text: t })), ['segno', 'coda', 'tocoda', null], 'sign kinds');
    eq(['Fine', 'D.S.', 'D.C. al Fine', 'D.S. al Coda', 'To Coda', 'rit.'].map(t => _.dirAtEnd({ text: t, kind: t === 'rit.' ? 'text' : 'structure', atEnd: false })), [true, true, true, true, false, false], 'end-anchored kinds');
  }

  section('directions: coda sample, end to end (jianpu)');
  {
    const song = P.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'coda-sample.mst'), 'utf8'));
    const out = R.render(song, { view: 'jianpu', perLine: 'source' });
    const root = { childNodes: [].concat(out && out.pages ? out.pages : out) };
    const texts = all(root, e => e.tagName === 'text');
    const dirs = texts.filter(t => t.attrs.class === 'dir');
    eq(dirs.map(t => t.textContent).sort(), ['Coda', 'D.S. al Coda', 'Fine', 'Fine', 'To Coda'], 'direction texts drawn (Segno is a sign only)');
    eq(all(root, e => e.tagName === 'ellipse').length, 2, 'two ⊕ coda signs (To Coda, Coda)');
    // the system of an element = its nearest ancestor that also holds a chord label of that line
    const txt = t => t.textContent || t.childNodes.map(c => c.textContent).join('');
    const chords = name => texts.filter(t => txt(t) === name && t.attrs['font-family'] === H.MstSvg.FONT_CHORD);
    const sameSys = (a, b) => { const anc = new Set(); for (let e = a.parentNode; e; e = e.parentNode) anc.add(e); let e = b.parentNode; while (e && !anc.has(e)) e = e.parentNode; return e; };
    const fines = dirs.filter(t => t.textContent === 'Fine'), ds = dirs.find(t => t.textContent === 'D.S. al Coda');
    const cs = chords('C'); // C chords: line 1 m1, m4; line 2 m4; line 3 m3
    eq(cs.length, 4, 'four C chord labels');
    const lastC = cs[3], firstLineC = cs[1], dsC = cs[2];
    ok(sameSys(fines[1], lastC) === lastC.parentNode && +fines[1].attrs.x > +lastC.attrs.x, 'final Fine drawn with the last system, right of its measure\'s chord');
    ok(sameSys(fines[0], firstLineC) === firstLineC.parentNode && +fines[0].attrs.x > +firstLineC.attrs.x, 'first Fine on line 1, at its measure end');
    ok(sameSys(ds, dsC) === dsC.parentNode && +ds.attrs.x > +dsC.attrs.x, 'D.S. al Coda on the system of its own measure');
  }
};
