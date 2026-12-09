/* MuSheefect — practice.js timeline vs the Python timeline (mst/timeline.py + mst/midi.py tempo map).
   Expected data: tests/js/fixtures/timeline/expected.json, written by tests/js/gen_timeline_fixture.py.
   Run from run.js (harness passed in). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');
const readJson = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', n + '.json'), 'utf8'));

module.exports = function timelineParity(h) {
  const { ok, eq, section } = h;
  section('practice timeline = Python timeline');
  const file = path.join(__dirname, 'fixtures', 'timeline', 'expected.json');
  if (!fs.existsSync(file)) { ok(false, 'timeline parity: fixture missing (run tests/js/gen_timeline_fixture.py)'); return; }
  const ctx = { console, Math, JSON, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN };
  ctx.globalThis = ctx; ctx.MstAudio = {}; ctx.MstSvg = {};
  vm.createContext(ctx);
  ['theory.js', 'parser.js', 'patterns.js', 'chords.js', 'practice.js'].forEach(f => vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), ctx, { filename: f }));
  ctx.MstTheory.load(readJson('theory')); ctx.MstPatterns.load(readJson('patterns')); ctx.MstChords.load(readJson('chords'));
  const T = ctx.MstTheory, P = ctx.MstParser, PR = ctx.MstPractice;
  const r = x => Math.round(x * 1e4) / 1e4;
  for (const c of JSON.parse(fs.readFileSync(file, 'utf8'))) {
    const song = P.parse(c.text);
    // the file's pattern as mst/patterns.py resolve_for_line picks it: arp (line > section > header) before strum
    const pick = (m, kind) => (m.line && m.line[kind]) || (m.sec && m.sec.attrs && m.sec.attrs[kind]) || song.meta[kind] || null;
    const patternFor = m => { const a = pick(m, 'arp'); if (a) return { kind: 'arp', seq: a }; const s = pick(m, 'strum'); return s ? { kind: 'strum', s } : null; };
    const tl = PR.buildTimeline(song, { patternFor });
    const exp = c.timeline, name = c.name;
    eq(r(tl.total), exp.total, name + ': total ticks');
    eq(tl.played.map(pm => [pm.idx, pm.pass, pm.si]), exp.played.map(pm => [pm.idx, pm.pass, pm.si]), name + ': played order (idx, pass, section)');
    eq(tl.sections.map(s => { const o = { si: s.si, name: s.name, from: s.from, to: s.to, startTick: s.startTick, endTick: s.endTick, pass: s.pass }; if (s.refSi != null) o.refSi = s.refSi; return o; }), exp.sections, name + ': section runs');
    if (tl.played.length !== exp.played.length) continue;
    const firstDiff = (what, f) => {
      for (let i = 0; i < exp.played.length; i++) {
        const a = JSON.stringify(f(tl.played[i])), b = JSON.stringify(exp.played[i][what]);
        if (a !== b) return ok(false, `${name}: ${what} match Python`, `measure ${i}: expected ${b}, got ${a}`);
      }
      return ok(true, `${name}: ${what} match Python`);
    };
    firstDiff('notes', pm => pm.notes.map(n => [r(n.tick), r(n.dur), n.midis]));
    firstDiff('chords', pm => pm.chords.map(ch => [r(ch.tick), r(ch.dur), ch.name, ch.carried]));
    firstDiff('slots', pm => pm.slots.map(s => [r(s.tick), s.tok, s.parsed && !s.parsed.nc && !s.parsed.unparsed ? T.chordToString(s.parsed) : null, s.kind]));
    const tempos = tl.tempoMap.filter((s, i) => i > 0 || Math.abs(s.scale - 1) > 1e-9).map(s => [s.tick, Math.round(s.scale * tl.baseTempo)]);
    eq(tempos, exp.tempos, name + ': tempo changes (section @tempo per run, <=N> to section end)');
  }
};
