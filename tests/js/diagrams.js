/* MuSheefacT — 和弦名＋按法圖 (staff view, chordStyle 'diagram') tests: render.js chordDiagramVoicing (which voicing, which
   chords get none), planDiagrams (every chord, slide / shrink when crowded, alternate writing dropped first) and the height
   accounting (diagramRowExtra: 0 for every other chord style → the default layout keeps its rows and heights). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');

module.exports = function diagramTests(h) {
  const { ok, eq, section } = h;
  const ctx2 = { measureText: s => ({ width: String(s).length * 7 }), font: '' };
  const H = { console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN, document: { createElement: () => ({ getContext: () => ctx2, style: {} }) } };
  H.globalThis = H; vm.createContext(H);
  for (const f of ['theory.js', 'parser.js', 'svgutil.js', 'chords.js', 'render.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), H, { filename: f });
  H.MstTheory.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'theory.json'), 'utf8')));
  H.MstChords.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'chords.json'), 'utf8')));
  const P = H.MstParser, R = H.MstRender, _ = R._, C = H.MstChords;
  const song = P.parse('key: G\ntime: 4/4\n\n[A]\n| [G]1 2 [Em7(C)]3 4 | [(G)]5 - [Em7/C]6 - | [N.C.]1 - [Cxyz]2 - | [D/F#]3 - - - |\n');
  const ms = song.sections[0].lines[0].measures;
  const chords = [].concat(...ms.map(m => m.chords));
  const by = name => chords.find(c => c.name === name || c.raw === name || (c.parsed && c.parsed.raw === name));
  const dc = R.displayCtx(song, {});
  const fr = v => v ? v.frets.join(',') : null;

  section('和弦名＋按法圖: which voicing (chordDiagramVoicing)');
  {
    const g = _.chordDiagramVoicing(by('G').parsed, dc, song);
    eq(fr(g.v), fr(C.voicing('G')), 'plain chord: the guitar views\' voicing');
    const e = _.chordDiagramVoicing(by('Em7(C)').parsed, dc, song);
    ok(e && fr(e.v) === fr(C.voicing('Em7')) && e.alt && fr(e.alt.v) === fr(C.voicing('C')), 'Em7(C): main Em7 + alternate C diagram (never a bass note)', JSON.stringify(e && { v: fr(e.v), alt: e.alt && fr(e.alt.v) }));
    eq(_.chordDiagramVoicing(by('(G)') ? by('(G)').parsed : chords[2].parsed, dc, song), null, '[(G)] optional chord: name only');
    const sl = _.chordDiagramVoicing(by('Em7/C').parsed, dc, song);
    ok(sl && fr(sl.v) === fr(C.voicing('Em7')) && !sl.alt, 'Em7/C (no own voicing): the plain Em7 diagram, bass in the name only');
    const df = _.chordDiagramVoicing(by('D/F#').parsed, dc, song);
    ok(df && fr(df.v) === fr(C.voicing('D/F#')) && C.DB['D/F#'], 'D/F#: the exact slash voicing from data/chords.json');
    eq(_.chordDiagramVoicing(chords.find(c => c.parsed && c.parsed.nc).parsed, dc, song), null, 'N.C.: no diagram');
    eq(_.chordDiagramVoicing(by('Cxyz').parsed, dc, song), null, 'unknown chord: no diagram, silently');
    // capo 2 (換指型): the shape the guitar views draw (G → F shape); 實際音高 keeps the written chord
    const shape = R.displayCtx(song, { capo: 2, capoMode: 'shape' }), raise = R.displayCtx(song, { capo: 2, capoMode: 'raise' });
    eq(fr(_.chordDiagramVoicing(by('G').parsed, shape, song).v), fr(C.voicing(shape.labelRaw(by('G').parsed))), 'capo 2 換指型: same voicing as the guitar views');
    eq(shape.labelRaw(by('G').parsed), 'G', 'capo 2: G stays G (no shape mode any more)');
    eq(shape.soundKey.name, 'A', 'capo 2 on G: you hear A');
    eq(fr(_.chordDiagramVoicing(by('G').parsed, raise, song).v), fr(C.voicing('G')), 'capo 2 實際音高: the written G');
    const up = R.displayCtx(song, { key: 'A' });
    eq(fr(_.chordDiagramVoicing(by('G').parsed, up, song).v), fr(C.voicing('A')), 'transposed to A: G → A diagram');
  }

  section('和弦名＋按法圖: placement in a row (planDiagrams)');
  {
    const v = C.voicing('G'), w = C.voicing('C');
    const S = 30;
    eq(_.planDiagrams([{ x: 0, key: 'G', v }, { x: 200, key: 'C', v: w }, { x: 400, key: 'G', v }], S, 698, 4).map(p => p.i), [0, 1, 2], 'every chord gets its diagram, also a chord seen earlier in the row');
    eq(_.planDiagrams([{ x: 0, key: 'G', v }, { x: 200, key: 'G', v }, { x: 400, key: 'C', v: w }], S, 698, 4).map(p => p.i), [0, 2], 'a chord repeating the one right before it (G | G): name only');
    const near = _.planDiagrams([{ x: 0, key: 'G', v }, { x: 44, key: 'C', v: w }, { x: 200, key: 'D', v }], S, 698, 4);
    ok(near.length === 3 && near[1].x0 >= near[0].x1 + 4 && near[1].x0 - 34 <= 14 && near.every(p => p.size === S), 'a little too close: the next diagram slides right (≤14px), full size', JSON.stringify(near));
    const crowd = _.planDiagrams([{ x: 0, key: 'G', v }, { x: 20, key: 'C', v: w }, { x: 200, key: 'D', v }], S, 698, 4);
    ok(crowd.length === 3 && crowd.every(p => p.size < S && p.size >= 20) && crowd[1].x0 >= crowd[0].x1 + 4, 'crowded: the whole row shrinks (never below 20) instead of dropping a diagram', JSON.stringify(crowd));
    const pl = _.planDiagrams([{ x: 10, key: 'G', v }, { x: S + 27, key: 'C', v: w }], S, 698, 4);
    ok(pl.length === 2 && pl[1].x0 >= pl[0].x1 + 4, 'boxes keep the minimum gap', JSON.stringify(pl));
    const many = Array.from({ length: 40 }, (_x, k) => ({ x: k * 17, key: ['G', 'C', 'D', 'Em'][k % 4], v }));
    const mp = _.planDiagrams(many, S, 698, 4);
    ok(mp.length >= 4 && mp.every((p, k) => k === 0 || p.x0 >= mp[k - 1].x1 + 4) && mp[mp.length - 1].x1 <= 698, 'more chords than the row can hold: no overlap, inside the width', mp.length);
    eq(_.planDiagrams([{ x: 0, key: 'X', v: null }, { x: 100, key: 'N.C.', v: null }], S, 698, 4), [], 'unknown voicings: nothing drawn');
    const edge = _.planDiagrams([{ x: 690, key: 'G', v }], S, 698, 4)[0];
    ok(edge.x1 <= 698, 'a diagram at the right edge stays inside the content width', JSON.stringify(edge));
    // Em7(C): main + alternate when there is room, alternate dropped first when the next chord is close
    const alt = { v: w };
    const wide = _.planDiagrams([{ x: 0, key: 'Em7(C)', v, alt }, { x: 300, key: 'D', v }], S, 698, 4);
    ok(wide.length === 2 && wide[0].alt && wide[0].x1 - wide[0].x0 === S + 13 + _.altDiagramW(S), 'Em7(C): both diagrams when the row has room', JSON.stringify(wide[0]));
    const tight = _.planDiagrams([{ x: 10, key: 'Em7(C)', v, alt }, { x: S + 30, key: 'D', v }], S, 698, 4);
    ok(tight.length === 2 && !tight[0].alt && tight[0].main, 'Em7(C) close to the next chord: the alternate diagram is dropped first', JSON.stringify(tight));
    const onlyAlt = _.planDiagrams([{ x: 0, key: 'Xq(C)', v: null, alt }], S, 698, 4);
    ok(onlyAlt.length === 1 && !onlyAlt[0].main && onlyAlt[0].alt, 'main chord unknown: only the alternate\'s diagram');
  }

  section('和弦名＋按法圖: height accounting (diagramRowExtra)');
  {
    ['name', 'roman', 'nashville', undefined].forEach(cs => eq(_.diagramRowExtra(ms, dc, song, { chordStyle: cs, view: 'staff' }), 0, `chord style ${cs}: no extra height (default layout unchanged)`));
    ['chords', 'arp', 'tab', 'pianofull', 'bass'].forEach(v => eq(_.diagramRowExtra(ms, dc, song, { chordStyle: 'diagram', view: v }), 0, `${v}: no diagram band (names only)`));
    const ex = _.diagramRowExtra(ms, dc, song, { chordStyle: 'diagram', view: 'staff' });
    eq(ex, _.diagramRowH(30) + _.SPACING_DEFAULT.diagramGap - 4, 'staff + diagram: diagram band + gap');
    ok(_.diagramRowH(30) >= 36 && _.diagramRowH(30) <= 38, 'diagram band ≈ 37px at size 30', _.diagramRowH(30));
    const none = P.parse('key: C\ntime: 4/4\n\n[A]\n| [N.C.]1 2 3 4 | [Cxyz]1 - - - |\n').sections[0].lines[0].measures;
    eq(_.diagramRowExtra(none, R.displayCtx(P.parse('key: C\n'), {}), song, { chordStyle: 'diagram', view: 'staff' }), 0, 'no chord with a voicing: no extra height');
    const segno = P.parse('key: G\ntime: 4/4\n\n[A]\n| [G]1 2 3 4 @segno |\n').sections[0].lines[0].measures;
    ok(_.diagramDirRoom(segno) > 0 || !segno.some(m => m.directions.length), 'directions in the row: room kept between diagrams and names');
    const tight = _.withSpacing(_.SPACING_LEVELS[_.SPACING_LEVELS.length - 1], () => _.diagramRowExtra(ms, dc, song, { chordStyle: 'diagram', view: 'staff' }));
    ok(tight < ex && tight >= _.diagramRowH(30) + _.SPACING_MIN.diagramGap - 4, '縮成一頁 tightest level squeezes the diagram gap (not the diagram)', tight + ' vs ' + ex);
  }

  section('和弦名＋按法圖 in 簡譜 / 簡易和弦五線譜: height accounting');
  {
    const ex = _.diagramRowExtra(ms, dc, song, { chordStyle: 'diagram', view: 'staff' });
    eq(_.diagramRowExtra(ms, dc, song, { chordStyle: 'diagram', view: 'piano' }, 22 - 14), ex, '簡易和弦五線譜: same band as 五線譜 (chord row at the same y)');
    const jp = _.diagramRowExtra(ms, dc, song, { chordStyle: 'diagram', view: 'jianpu' }, _.JP.chordY - 14);
    eq(jp, ex + 8 - (_.JP.chordY - 14), '簡譜: band measured from its higher chord row');
    ['name', 'roman', 'nashville'].forEach(cs => eq(_.diagramRowExtra(ms, dc, song, { chordStyle: cs, view: 'jianpu' }, 2), 0, `簡譜 chord style ${cs}: no band`));
    // the jianpu system block itself: h grows by exactly the band before anything is drawn (fits, pages, 縮成一頁 all read h)
    const line = song.sections[0].lines[0];
    _.prepass(song);
    const mk = cs => _.jianpuSystemBlock(song, line, line.measures, { dc, opts: { view: 'jianpu', chordStyle: cs }, sectionName: '', state: {} });
    const plain = mk('name'), withD = mk('diagram');
    eq(withD.h - plain.h, jp, '簡譜 system: h + diagram band (raised directions live inside the band)');
    eq(withD.fitsInner, plain.fitsInner, '簡譜 system: widths unchanged (no room reserved for diagrams)');
    const tightJ = _.withSpacing(_.SPACING_LEVELS[_.SPACING_LEVELS.length - 1], () => mk('diagram').h - mk('name').h);
    ok(tightJ < jp && tightJ > 0, '簡譜 縮成一頁: diagramGap squeezes the band', tightJ + ' vs ' + jp);
    // drawing: diagrams above the chord row, inside the band (visible top ≥ 0 after the band's translate)
    const segnoSong = P.parse('key: G\ntime: 4/4\n\n[A]\n| [G]1 2 [C]3 4 <Segno> | [D]5 - - - |\n');
    const sm = segnoSong.sections[0].lines[0].measures, sdc = R.displayCtx(segnoSong, {});
    const room = _.diagramDirRoom(sm);
    ok(room > 0, '<Segno> in the row: direction room kept', room);
    const band = _.diagramRowExtra(sm, sdc, segnoSong, { chordStyle: 'diagram', view: 'jianpu' }, 2);
    const top = band + (2 - _.SPACING_DEFAULT.diagramGap - room - (24 + 30 * 0.88)) + 14;
    ok(top >= 3 && top <= 6, '簡譜: diagrams start ≈4px below the band top, also with a Segno in the row', top);
    ok(2 - _.SPACING_DEFAULT.diagramGap - room <= 16 - 12 - 10, '簡譜: diagrams end above a raised direction (chordY − 12)');
  }

  section('選和弦圖 panel (opts.hiddenChords): a chord switched off loses its diagram everywhere, keeps its name');
  {
    const hs = new Set(['G']);
    const gc = by('G'), ec = by('Em7(C)');
    ok(_.diagramItem(0, gc, dc, song, {}).v && _.diagramItem(0, gc, dc, song, { hiddenChords: new Set() }).v, 'nothing hidden: unchanged');
    const hi = _.diagramItem(7, gc, dc, song, { hiddenChords: hs });
    ok(hi.v === null && hi.alt === null && hi.key === 'G' && hi.x === 7, 'hidden chord: no voicing, key kept (still "the chord before" for G | G)', JSON.stringify(hi));
    ok(_.diagramItem(0, ec, dc, song, { hiddenChords: hs }).v, 'other chords keep their diagram');
    eq(_.planDiagrams([_.diagramItem(0, gc, dc, song, { hiddenChords: hs }), _.diagramItem(200, ec, dc, song, { hiddenChords: hs })], 30, 698, 4).map(p => p.i), [1], 'planDiagrams: only the visible chord is planned');
    const all = new Set(R.diagramChords(song, {}).map(c => c.key));
    eq(_.diagramRowExtra(ms, dc, song, { chordStyle: 'diagram', view: 'staff', hiddenChords: all }), 0, 'every chord of the row hidden: no diagram band (the row keeps its normal height)');
    ok(_.diagramRowExtra(ms, dc, song, { chordStyle: 'diagram', view: 'staff', hiddenChords: hs }) > 0, 'some still visible: the band stays');
    const keys = R.diagramChords(song, {}).map(c => c.key);
    ok(keys[0] === 'G' && new Set(keys).size === keys.length, 'the panel lists distinct chords in order of appearance', keys.join(','));
    const chips = _.chordBandBlock(song, dc, { chordBand: true, hiddenChords: hs }, 'staff')._chordBand.chips.map(c => c.key);
    ok(chips.length === keys.length - 1 && !chips.includes('G'), '本首和弦圖: hidden chords leave the band', chips.join(','));
    eq(_.chordBandBlock(song, dc, { chordBand: true, hiddenChords: all }, 'staff'), null, '本首和弦圖: all hidden → no band at all');
  }
};
