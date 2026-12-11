/* MuSheefacT — 本首和弦圖 (opts.chordBand) tests: render.js collectBandChords (order, dedupe, transpose / capo, alternates,
   N.C. / optional excluded, unknown voicing), planChordBand (one row → shrink → wrap) and the band block's height accounting. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');

module.exports = function chordBandTests(h) {
  const { ok, eq, section } = h;
  const ctx2 = { measureText: s => ({ width: String(s).length * 7 }), font: '' };
  const H = { console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN, document: { createElement: () => ({ getContext: () => ctx2, style: {} }) } };
  H.globalThis = H; vm.createContext(H);
  for (const f of ['theory.js', 'parser.js', 'svgutil.js', 'chords.js', 'render.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), H, { filename: f });
  H.MstTheory.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'theory.json'), 'utf8')));
  H.MstChords.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'chords.json'), 'utf8')));
  const P = H.MstParser, R = H.MstRender, _ = R._;
  const song = P.parse('key: G\ntime: 4/4\n\n[A]\n| [G]1 2 [Em7(C)]3 4 | [(G)]5 - [Em7/C]6 - | [N.C.]1 - [Cxyz]2 - | [G]3 - [D/F#]4 - | [C]1 - - - |\n');
  const dcOf = o => R.displayCtx(song, o || {});

  section('本首和弦圖: chord collection');
  {
    const ch = _.collectBandChords(song, dcOf());
    const keys = ch.map(c => c.key);
    ok(keys[0] === 'G' && keys.indexOf('G') === keys.lastIndexOf('G'), 'distinct, in order of first appearance (G once, first)', keys.join(' '));
    ok(keys.includes('Em7(C)') && keys.includes('Em7/C') && keys.includes('D/F#') && keys.includes('C'), 'alternate and slash chords are their own entries', keys.join(' '));
    ok(!keys.some(k => /N\.?C/i.test(k)), 'N.C. excluded', keys.join(' '));
    ok(ch.filter(c => c.key === 'G').length === 1, 'optional [(G)] is not a chord of its own');
    const alt = ch.find(c => c.key === 'Em7(C)');
    ok(alt && alt.alt && alt.v && alt.v.frets, 'Em7(C): the main chord\'s diagram', JSON.stringify(alt));
    const slash = ch.find(c => c.key === 'D/F#');
    ok(slash && slash.v && slash.v.frets, 'slash chord has a diagram (slash voicing or the plain chord\'s)');
    const unk = ch.find(c => c.key === 'Cxyz');
    ok(!unk || (unk.v === null), 'unknown chord: name-only chip (or not a chord at all)');
    const opt = P.parse('key: G\ntime: 4/4\n\n[A]\n| [(G)]1 - - - | [N.C.]1 - - - |\n');
    eq(_.collectBandChords(opt, R.displayCtx(opt, {})).length, 0, 'only optional / N.C. chords: nothing collected');
    // transpose + capo: same names as the rest of the score
    const up = _.collectBandChords(song, dcOf({ key: 'A' })).map(c => c.key);
    ok(up[0] === 'A', 'transposed to A: first chord shown is A', up.join(' '));
    const cp = _.collectBandChords(song, dcOf({ capo: 2, capoMode: 'shape' })).map(c => c.key);
    ok(cp[0] === 'F' || cp[0] === 'F' + '', 'capo 2 (shape mode): shapes are shown, G → F', cp.join(' '));
    const cl = P.parse('key: C\ntime: 4/4\n\n[A]\n[C]hello [G]world [C]again\n');
    const cc = _.collectBandChords(cl, R.displayCtx(cl, {}));
    eq(cc.map(c => c.key), ['C', 'G'], 'chord-over-lyric lines are collected too');
  }

  section('本首和弦圖: row wrapping (planChordBand)');
  {
    const mk = (n, nameW) => Array.from({ length: n }, () => ({ v: { frets: [0, 0, 0, 0, 0, 0] }, nameW: nameW || 20 }));
    const few = _.planChordBand(mk(8), 698);
    eq(few.rows.length, 1, '8 chords: one row'); eq(few.size, _.BAND.sizeMax, '8 chords: full size');
    const mid = _.planChordBand(mk(14), 698);
    ok(mid.rows.length === 1 && mid.size < _.BAND.sizeMax && mid.size >= _.BAND.sizeMin, '14 chords: still one row, diagrams shrink', JSON.stringify([mid.size, mid.rows.length]));
    const many = _.planChordBand(mk(20), 698);
    ok(many.rows.length === 2 && many.size >= _.BAND.sizeMin, '20 chords: wraps into 2 rows', JSON.stringify([many.size, many.rows.length]));
    const lots = _.planChordBand(mk(60), 698);
    ok(lots.size >= _.BAND.hardMin && lots.rows.length >= 3, '60 chords: smallest size, rows grow', JSON.stringify([lots.size, lots.rows.length]));
    eq([].concat(...lots.rows).length, 60, 'every chip is placed exactly once');
    ok(many.rows.every(r => r.reduce((a, i) => a + _.bandChipW(mk(1)[0], many.size) + _.BAND.gap, -_.BAND.gap) <= 698), 'a row never exceeds the content width');
    eq(_.planChordBand([], 698).rows.length, 1, 'empty input does not crash');
  }

  section('本首和弦圖: height accounting');
  {
    const dc = dcOf();
    eq(_.chordBandBlock(song, dc, {}, 'staff'), null, 'toggle off: no block (layout unchanged)');
    eq(_.chordBandBlock(song, dc, { chordBand: true }, 'chords'), null, 'guitar views: no block');
    ok(_.chordBandBlock(song, dc, { chordBand: true }, 'piano') && _.chordBandBlock(song, dc, { chordBand: true }, 'jianpu'), 'piano / jianpu get the block');
    const none = P.parse('key: C\ntime: 4/4\n\n[A]\n| 1 2 3 4 |\n');
    eq(_.chordBandBlock(none, R.displayCtx(none, {}), { chordBand: true }, 'staff'), null, 'no chords: no block');
    const b = _.chordBandBlock(song, dc, { chordBand: true }, 'staff');
    const pl = b._chordBand.plan;
    eq(b.h, _.BAND.caption + pl.h + 4 + _.SPACING_DEFAULT.chordBandGap, 'height = caption + rows + 4 + chordBandGap');
    const tight = _.withSpacing(_.SPACING_LEVELS[_.SPACING_LEVELS.length - 1], () => _.chordBandBlock(song, dc, { chordBand: true }, 'staff').h);
    eq(tight, b.h - (_.BAND.caption - _.BAND.capTight) - _.SPACING_DEFAULT.chordBandGap + _.SPACING_MIN.chordBandGap, 'tightest 縮成一頁 level drops the caption line and squeezes the band spacing');
    // the band sits right after the header in a full render's block list
    const pages = [_.headerBlock(song, dc, 'staff'), b];
    ok(pages[1].h > 40, 'band is a real block', b.h);
  }
};
