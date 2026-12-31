#!/usr/bin/env node
/* MuSheefacT — frontend core tests (node, no framework).
   Loads static/js/{theory,parser,serializer,patterns,chords,subst}.js into a vm context (tiny module shim),
   feeds them data/*.json, parses the original test songs tests/fixtures/songs/*.mst (+ tests/js/fixtures/*.mst, tests/fixtures/*.mst) and checks:
   tick totals per measure, warning counts, serializer round-trip, v2 features, data-driven tables,
   and — when tests/fixtures/*.expected.json exist (backend) — key fields against the Python parser. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');
const DATA = path.join(ROOT, 'data');

/* ---------------- harness ---------------- */
let passed = 0, failed = 0, skipped = 0;
const failures = [];
function ok(cond, name, detail) {
  if (cond) { passed++; return true; }
  failed++; failures.push(name + (detail ? ' — ' + detail : ''));
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
  return false;
}
function eq(a, b, name) { return ok(JSON.stringify(a) === JSON.stringify(b), name, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function section(t) { console.log('\n# ' + t); }

/* ---------------- module shim ---------------- */
function loadModules(files) {
  const ctx = { console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN, Promise };
  ctx.globalThis = ctx; ctx.window = undefined;
  vm.createContext(ctx);
  for (const f of files) {
    const code = fs.readFileSync(path.join(JS, f), 'utf8');
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx;
}
const readJson = n => JSON.parse(fs.readFileSync(path.join(DATA, n + '.json'), 'utf8'));
const G = loadModules(['theory.js', 'parser.js', 'serializer.js', 'patterns.js', 'chords.js', 'subst.js']);
const T = G.MstTheory, P = G.MstParser, SER = G.MstSerializer, PT = G.MstPatterns, C = G.MstChords, SB = G.MstSubst;
T.load(readJson('theory'));
PT.load(readJson('patterns'));
C.load(readJson('chords'));
SB.load(readJson('subst_rules'), readJson('progressions'));

const Q = 48;
const mTicks = t => t.num * (Q * 4 / t.den);
const norm = t => t.replace(/\r/g, '').split('\n').map(l => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');

/* ---------------- data-driven tables ---------------- */
section('data tables');
{
  const th = readJson('theory');
  eq(Object.keys(T.CHORD_INTERVALS).length, Object.keys(th.chord_intervals).length, 'theory: chord interval table loaded from JSON');
  eq(T.chordTones(T.parseChord('Bm7')).pcs, [11, 2, 6, 9], 'theory: Bm7 tones');
  eq(T.normalizeQuality('M7'), 'maj7', 'theory: alias M7 → maj7 (from quality_aliases)');
  eq(T.transposeKey(T.parseKey('D'), 1).name, th.transpose_key_names.major[3], 'theory: transposeKey spelling from JSON');
  eq(T.chordToNumeral(T.parseChord('A/C#'), T.parseKey('D'), 'roman'), 'V/VII', 'theory: numeral of A/C# in D');
  const ch = readJson('chords');
  eq(Object.keys(C.DB).length, Object.keys(ch.voicings).length, 'chords: voicing DB loaded from JSON');
  eq(C.voicing('Bm7').frets, [-1, 2, 4, 2, 3, 2], 'chords: Bm7 from DB');
  ok(C.voicing('C#m9') && C.voicing('C#m9').frets.length === 6, 'chords: generated voicing for C#m9 (shape templates)');
  eq(C.voicing('G', { '@uke': { G: { frets: '0232' } } }, 'ukulele').frets, [0, 2, 3, 2], 'chords: @uke custom voicing (4 strings)');
  const pt = readJson('patterns');
  eq(PT.RHYTHMS.length, pt.strums.length, 'patterns: strums loaded');
  eq(PT.PICKS.length, pt.picks.length, 'patterns: picks loaded');
  eq(PT.arpBarSteps('T1213121', [96], 192, { num: 4, den: 4 }).map(s => s.tok).join(''), 'T121T121', 'patterns: arp slice restarts at T on chord change');
  eq(SB.PROGRESSIONS.length, readJson('progressions').progressions.length, 'subst: progressions loaded');
  { const sr0 = readJson('subst_rules'); eq(SB.PASS.length, sr0.passing.length + (sr0.alternatives || []).filter(r => r.kind === 'passing' && r.f && r.t && r.ins).length, 'subst: passing rules loaded (top-level + typed extras)'); }
  eq(SB.progressionChords(T.parseKey('D'), '1 5/7 6m 4'), ['D', 'A/C#', 'Bm', 'G'], 'subst: progression in D');
  // alternatives: data rules when present, built-in port otherwise
  const sr = readJson('subst_rules');
  const builtin = SB.alternativesBuiltin(T.parseChord('G'), T.parseKey('G')).map(a => a.name);
  ok(builtin.includes('Gadd9') && builtin.includes('G/B'), 'subst: built-in alternatives for I');
  if (sr.alternatives && sr.alternatives.length) {
    const viaData = SB.alternatives(T.parseChord('G'), T.parseKey('G')).map(a => a.name);
    ok(viaData.length > 0, 'subst: data-driven alternatives produce suggestions', JSON.stringify(viaData));
    // the legacy rules (one per add() of the reference subst.js) must cover the built-in port's suggestions in major keys
    if (sr.alternatives.some(r => r.kind)) {
      const missing = [];
      ['C', 'F', 'G', 'Am', 'Dm', 'Em', 'G7', 'Gsus4', 'G/B', 'C/E'].forEach(n => {
        const dataNames = SB.typedAlternatives(T.parseChord(n), T.parseKey('C'), null, { diatonic: false, kinds: ['beautify', 'functional', 'by_quality'] }).map(a => a.name);
        SB.alternativesBuiltin(T.parseChord(n), T.parseKey('C')).forEach(a => { if (dataNames.indexOf(a.name) < 0) missing.push(n + '→' + a.name); });
      });
      ok(!missing.length, 'subst: typed data rules cover the reference alternatives', missing.join(', '));
      eq(SB.resolveToken('5/7', T.parseKey('C'), 'rel'), 'G/B', 'subst: degree token resolve');
    }
  } else {
    eq(SB.alternatives(T.parseChord('G'), T.parseKey('G')).map(a => a.name), builtin, 'subst: alternatives falls back to built-in port (data array empty)');
  }
  // the rules engine itself, with a sample array in the documented shape
  const SB2 = loadModules(['theory.js', 'parser.js', 'subst.js']);
  SB2.MstTheory.load(readJson('theory'));
  SB2.MstSubst.load({ passing: [], alternatives: [
    { when: { slash: true }, add: [{ name: '{r}{q}', why: 'drop bass' }] },
    { when: { family: 'major', q: ['', 'add9'], deg: 1 }, add: [{ name: '{r}add9', why: 'open' }, { name: '{r}/{d3}', why: 'bass on 3' }] },
    { when: { family: 'dom' }, add: [{ name: '{r}9', why: 'jazz' }, { name: '{r}sus4', why: 'sus', if: { deg: 5 } }] },
  ] }, { progressions: [] });
  eq(SB2.MstSubst.alternatives(SB2.MstTheory.parseChord('C'), SB2.MstTheory.parseKey('C')).map(a => a.name), ['Cadd9', 'C/E'], 'subst: rules engine (deg 1, {d3})');
  eq(SB2.MstSubst.alternatives(SB2.MstTheory.parseChord('G7'), SB2.MstTheory.parseKey('C')).map(a => a.name), ['G9', 'Gsus4'], 'subst: rules engine (item-level if)');
  eq(SB2.MstSubst.alternatives(SB2.MstTheory.parseChord('C/G'), SB2.MstTheory.parseKey('C')).map(a => a.name), ['C'], 'subst: rules engine (slash)');
}

/* ---------------- test songs ---------------- */
// original songs written for the tests (the public repo ships no copyrighted built-in examples)
const SONGS = path.join(ROOT, 'tests', 'fixtures', 'songs');
const exampleFiles = fs.readdirSync(SONGS).filter(f => f.endsWith('.mst')).map(f => path.join(SONGS, f));
const fixtureFiles = fs.existsSync(path.join(__dirname, 'fixtures')) ? fs.readdirSync(path.join(__dirname, 'fixtures')).filter(f => f.endsWith('.mst')).map(f => path.join(__dirname, 'fixtures', f)) : [];
// backend's v2 fixtures (tests/fixtures/*.mst) are parsed and round-tripped too
const backendMst = fs.existsSync(path.join(ROOT, 'tests', 'fixtures')) ? fs.readdirSync(path.join(ROOT, 'tests', 'fixtures')).filter(f => f.endsWith('.mst')).map(f => path.join(ROOT, 'tests', 'fixtures', f)) : [];
fixtureFiles.push(...backendMst);
// little-river-jianpu deliberately keeps two 3.5-beat bars (marked '# ?') to exercise the warnings
const EXPECTED_WARNINGS = { 'vineyard-guitar.mst': 0, 'counting-stars.mst': 0, 'little-river-jianpu.mst': 2, 'morning-path-staff.mst': 0, 'v2-features.mst': 0 };
const parsed = {};

section('parse examples: ticks per measure, warnings');
for (const f of exampleFiles.concat(fixtureFiles)) {
  const name = path.basename(f);
  const text = fs.readFileSync(f, 'utf8');
  let song;
  try { song = P.parse(text); } catch (e) { ok(false, name + ': parse throws', e.stack); continue; }
  parsed[name] = song;
  if (EXPECTED_WARNINGS[name] != null) eq(song.warnings.length, EXPECTED_WARNINGS[name], name + ': warning count');
  let bad = 0, lines = 0, first = true;
  song.sections.forEach(sec => sec.lines.forEach(line => {
    if (line.type !== 'melody') return;
    lines++;
    line.measures.forEach((m, mi) => {
      const sum = m.notes.reduce((a, n) => a + n.ticks, 0);
      if (sum !== m.ticks) bad++;
      const isEdge = mi === line.measures.length - 1 || (first && mi === 0);
      const warned = song.warnings.some(w => w.line === line.src + 1 && w.mi === mi);
      if (m.ticks !== mTicks(m.time || song.time) && m.notes.length && !isEdge && !warned) bad++;
    });
    first = false;
  }));
  eq(bad, 0, `${name}: note ticks add up per measure (${lines} melody lines)`);
}

section('serializer round-trip');
for (const f of exampleFiles.concat(fixtureFiles)) {
  const name = path.basename(f);
  const text = fs.readFileSync(f, 'utf8');
  const song = parsed[name]; if (!song) continue;
  const out = SER.serialize(song);
  if (norm(out) === norm(text)) ok(true, name);
  else {
    const a = norm(text).split('\n'), b = norm(out).split('\n');
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    ok(false, name + ': serialize(parse(text)) === text', `line ${i + 1}\n      expected: ${a[i]}\n      got:      ${b[i]}`);
  }
  // parse(serialize(song)) is equivalent
  const again = P.parse(out);
  eq(shape(again), shape(song), name + ': parse(serialize(song)) equivalent');
}
const up = SER.upgradeText('title: x\nkey: C\n');
ok(/^mst: 2\n/.test(up) && P.parse(up).format === 2, 'serializer: upgradeText adds mst: 2');

/** compact structural signature: sections → lines → measures → (chords, note ticks) */
function shape(song) {
  return song.sections.map(sec => ({ n: sec.name, r: sec.repeat, l: sec.lines.map(line => line.type === 'melody'
    ? line.measures.map(m => [m.chords.map(c => c.name + '@' + c.tick).join(','), m.notes.map(n => n.ticks).join(',')])
    : line.type) }));
}

/* ---------------- v2 features ---------------- */
section('MST v2 features');
{
  const s = parsed['v2-features.mst'];
  if (!s) { skipped++; console.log('  (fixture missing)'); }
  else {
    eq(s.format, 2, 'mst: 2 → format 2');
    eq(s.views, ['staff', 'chords'], 'views (chart → chords alias)');
    eq(s.tuning, ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'], 'tuning');
    eq([s.capoMode, s.swing, s.tags, s.meta.id], ['raise', 0.5, ['民謠', '慢歌'], 'morning-path-v2'], 'capo-mode / swing / tags / id');
    eq(s.meta.chords['@uke'].G.frets, '0232', 'chord: … @uke');
    eq(s.sections.map(x => x.name), ['Intro', 'Verse', 'Chorus', 'Bridge', 'Ending'], 'sections');
    eq(s.sections[0].attrs, { view: 'arp' }, 'section @view');
    eq([s.sections[2].repeat, s.sections[2].tempo], [2, 78], 'section x2 @tempo');
    eq([s.sections[3].key.name, s.sections[3].attrs.strum], ['E', 'D-DU-UDU'], 'section @key @strum');
    eq(s.sections[0].lines[0].arp, 'T1213121', 'line-level arp: override');
    const verse = s.sections[1].lines[0];
    eq(verse.origin, { image: 1, line: 2 }, '# @src comment → origin');
    eq(verse.translations[0].text, 'Morning wind across the window, softly waking up the road', 'wt: translation');
    eq(verse.lh.measures.map(m => m.ticks), [192, 192, 192, 192], 'lh: hand part');
    const br = s.sections[3].lines[0];
    eq(br.v2.measures[0].ticks, 192, 'v2 voice');
    eq(br.v2.lyrics.length, 1, 'v2w lyrics');
    eq(br.tab.measures.map(m => m.notes.length), [8, 8], 'tab: measures');
    eq(br.tab.measures[0].notes[0].strings, [{ string: 6, fret: 3 }], 'tab: string:fret');
    const end = s.sections[4].lines[0];
    const m0 = end.measures[0];
    eq(m0.chords[0].name + (m0.chords[0].optional ? '?' : ''), 'G?', '[(G)] optional chord');
    eq([m0.notes[0].degree].concat(m0.notes[0].stacked.map(p => p.degree)), [1, 3, 5], '1+3+5_ stacked (extra pitches in stacked)');
    eq(m0.notes[0].ticks, 24, 'stacked duration on last pitch');
    eq(m0.notes[1].grace.map(g => g.degree), [6, 7], '{g …} grace notes attach to the next note');
    eq(m0.ticks, 192, 'grace notes take no time');
    eq([m0.notes[2].artic, m0.notes[3].artic], [['staccato'], ['accent']], '! * articulations');
    eq(m0.directions.map(d => d.kind), ['dynamic', 'dynamic'], '<mf> <cresc> dynamics');
    eq(end.measures[1].directions.map(d => d.kind + (d.bpm || '')), ['tempo80', 'breath'], '<=80> <breath>');
    eq(Object.keys(end.voices), ['v3'], 'v3 voice');
    eq(end.rh.measures[0].notes[0].stacked.length, 2, 'rh: stacked chord');
    eq(end.bass.measures.length, 3, 'bass: line');
    eq(end.strum, 'D-D-D-D-', 'line-level strum: override');
    eq(s.sections[4].lines.map(l => l.type), ['melody', 'raw', 'ref'], 'drum: raw line, >> ref');
    eq([s.sections[4].lines[2].section, s.sections[4].lines[2].repeat], ['Chorus', 2], '>> Chorus x2');
    const ch = s.sections[2].lines[0];
    eq(ch.measures[3].notes.find(n => n.artic).artic, ['fermata'], '^ fermata');
  }
  // standalone layer + bar-hint chord-lyric line + v1 file stays v1
  const s2 = P.parse('key: G\n[Solo]\ntab: | 6:3_ 5:2_ 4:0 - 3:0_. 2:3__ |\n[V]\n[D]午後 | [A/C#]的陽光\n');
  eq([s2.sections[0].lines[0].type, s2.sections[0].lines[0].standalone, s2.sections[0].lines[0].measures.length], ['melody', true, 0], 'standalone tab: melody-less holder line');
  eq(s2.sections[0].lines[0].tab.measures[0].ticks, 192, 'tab: ticks (dots, ext)');
  eq(s2.sections[1].lines[0].type, 'chordlyric', 'chord-lyric line with | bar hints');
  eq(P.parse('title: a\n| 1 2 3 4 |\n').format, 1, 'no mst: → format 1');
  eq(P.transposeText('key: D\n[B @key=E]\n| [(G)] 1 [A/C#] 2 |\n', 2), 'key: E\n[B @key=F#]\n| [(A)] 1 [B/D#] 2 |\n', 'transposeText: optional chords + section @key');
  eq(SB.replaceChord('| [(G)] 1 [G] 2 |', 'G', 'Gadd9', true).text, '| [(Gadd9)] 1 [Gadd9] 2 |', 'replaceChord keeps [(…)]');
  const s3 = P.parse('[V]\n[(G)]午[D]後\nwt: in the afternoon\n');
  eq([s3.sections[0].lines[0].segments[0].chord, s3.sections[0].lines[0].segments[0].optional, s3.sections[0].lines[0].translations[0].text], ['G', true, 'in the afternoon'], 'chord-lyric: [(G)] optional + wt:');
  eq(norm(SER.serialize(s3)), norm('[V]\n[(G)]午[D]後\nwt: in the afternoon\n'), 'chord-lyric optional/wt round-trip');
}

/* ---------------- practice timeline (refs, repeats, tempo map) ---------------- */
section('endings + capo rule');
  {
    const s = P.parse("time: 4/4\n[A]\n|: 1 1 1 1 | <1.> 2 2 2 2 | 3 3 3 3 | 4 4 4 4 :| <2.> 5 5 5 5 | <2.> 6 6 6 6 | 7 7 7 7 |]\n");
    const ms = s.sections[0].lines[0].measures;
    eq(ms.map(m => m.volta || null), [null, '1.', '1.', '1.', '2.', '2.', null], 'first ending runs to its :|');
    eq(ms.map(m => !!m.voltaCont), [false, false, true, true, false, true, false], 'continuation measures draw one bracket');
    const mc = P.migrateCapoText('key: E\ncapo: 2\ncapo-mode: shape\n| [E] 1 - [B7] 5 - |\n');
    ok(mc.changed && /key: D/.test(mc.text) && /\[D\]/.test(mc.text) && /\[A7\]/.test(mc.text) && !/capo-mode/.test(mc.text), 'old capo-mode: shape → written in the shape key', mc.text);
    eq(P.migrateCapoText(mc.text).changed, false, 'capo migration is idempotent');
  }
  section('practice timeline');
try {
  const G2 = loadModules(['theory.js', 'parser.js', 'patterns.js', 'chords.js', 'practice.js']);
  G2.MstTheory.load(readJson('theory')); G2.MstPatterns.load(readJson('patterns')); G2.MstChords.load(readJson('chords'));
  const PR = G2.MstPractice;
  const s = G2.MstParser.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'v2-features.mst'), 'utf8'));
  const tl = PR.buildTimeline(s, { repeats: true });
  const chorusRuns = tl.sections.filter(x => x.name === 'Chorus').length;
  ok(chorusRuns >= 2, 'timeline: >> Chorus x2 expands (Chorus appears in ' + chorusRuns + ' runs)');
  const chorusMeasures = tl.played.filter(p => p.sec && p.sec.name === 'Chorus').length;
  // as mst/timeline.py: [Chorus x2] with its own :| plays twice (the :| is the x2), >> Chorus x2 plays that twice
  eq(chorusMeasures, 4 * 2 + 4 * 2 * 2, 'timeline: [Chorus x2] with :| repeat, plus >> Chorus x2');
  const t78 = tl.played.find(p => p.sec.name === 'Chorus');
  ok(t78 && Math.abs(t78.tempoScale - 78 / 74) < 1e-9, 'timeline: section @tempo → tempo scale');
  ok(tl.warp(tl.total) > 0 && tl.unwarp(tl.warp(1000)) === 1000, 'timeline: tempo warp is invertible');
  const st = G2.MstParser.parse(fs.readFileSync(path.join(SONGS, 'morning-path-staff.mst'), 'utf8'));
  const tl2 = PR.buildTimeline(st, { repeats: true });
  ok(tl2.played.length > 0 && tl2.total === tl2.played.reduce((a, p) => a + p.ticks, 0), 'timeline: morning-path-staff total ticks consistent');
} catch (e) { ok(false, 'practice timeline loads in node', e.stack); }

/* ---------------- backend fixtures (optional) ---------------- */
section('backend fixtures (tests/fixtures/*.expected.json)');
{
  const dir = path.join(ROOT, 'tests', 'fixtures');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.expected.json')) : [];
  if (!files.length) { skipped++; console.log('  (none yet — skipped)'); }
  for (const f of files) {
    let exp;
    try { exp = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { ok(false, f + ': readable JSON', e.message); continue; }
    const base = f.replace(/\.expected\.json$/, '');
    const src = [path.join(dir, 'songs', base + '.mst'), path.join(dir, base + '.mst'), path.join(__dirname, 'fixtures', base + '.mst')].find(p => fs.existsSync(p));
    if (!src) { skipped++; console.log('  (no .mst for ' + f + ')'); continue; }
    const song = P.parse(fs.readFileSync(src, 'utf8'));
    const expSong = exp.song || exp;
    const diffs = compareSong(song, expSong);
    if (exp.warnings != null || expSong.warnings != null) {
      const ew = (exp.warnings || expSong.warnings);
      if (Array.isArray(ew) && ew.length !== song.warnings.length) diffs.push(`warnings: python ${ew.length} vs js ${song.warnings.length}`);
    }
    if (diffs.length) { ok(false, base + ': matches Python parser', '\n      ' + diffs.slice(0, 12).join('\n      ') + (diffs.length > 12 ? `\n      … ${diffs.length - 12} more` : '')); }
    else { ok(true, base + ': matches Python parser'); console.log('  ✓ ' + base + ': sections / measures / chords / note ticks match the Python parser'); }
  }
}
/** compare key fields with a Python-produced Song (tolerant to extra fields / camel vs snake case) */
function compareSong(js, py) {
  const d = [];
  const pySecs = py.sections || [];
  if (pySecs.length !== js.sections.length) d.push(`sections: python ${pySecs.length} vs js ${js.sections.length}`);
  const melodyLines = s => s.lines.filter(l => l.type === 'melody');
  pySecs.forEach((ps, si) => {
    const jsec = js.sections[si]; if (!jsec) return;
    if ((ps.name || '') !== (jsec.name || '')) d.push(`section ${si} name: ${ps.name} vs ${jsec.name}`);
    const pl = (ps.lines || []).filter(l => l.type === 'melody'), jl = melodyLines(jsec);
    if (pl.length !== jl.length) d.push(`section ${si} melody lines: ${pl.length} vs ${jl.length}`);
    pl.forEach((pline, li) => {
      const jline = jl[li]; if (!jline) return;
      const pm = pline.measures || [];
      if (pm.length !== jline.measures.length) d.push(`s${si} l${li} measures: ${pm.length} vs ${jline.measures.length}`);
      pm.forEach((m, mi) => {
        const jm = jline.measures[mi]; if (!jm) return;
        const pc = (m.chords || []).map(c => c.name).join(' '), jc = jm.chords.map(c => c.name).join(' ');
        if (pc !== jc) d.push(`s${si} l${li} m${mi} chords: [${pc}] vs [${jc}]`);
        const pt = (m.notes || []).map(n => n.ticks).join(','), jt = jm.notes.map(n => n.ticks).join(',');
        if (pt !== jt) d.push(`s${si} l${li} m${mi} note ticks: ${pt} vs ${jt}`);
        if (m.ticks != null && m.ticks !== jm.ticks) d.push(`s${si} l${li} m${mi} ticks: ${m.ticks} vs ${jm.ticks}`);
      });
    });
  });
  return d;
}

/* ---------------- regressions (bugs fixed in both parsers) ---------------- */
section('regressions');
{
  // slur round-trip: `)` stays where it was written; a dangling `(` at the end of a line is kept
  ['key: C\n| 1 - - ( 2 | 3 ) - - - |\n', 'key: C\n| 1 ( 2 - - | 3 - ) 4 - |\n', 'key: C\n| 1 2 3 4 ( |\n| 5 ) 6 7 1 |\n', 'key: C\n| 1 2 3 4 (\n| 5 ) 6 7 1 |\n']
    .forEach(t => eq(SER.serialize(P.parse(t)), t, 'slur round-trip ' + JSON.stringify(t)));
  eq(P.transposeText('key: C\n[Chorus]\n[C]hi\n[Bridge x2 @key=D] # b\n| [F] 1 |\n[A]\n', 2), 'key: D\n[Chorus]\n[D]hi\n[Bridge x2 @key=E] # b\n| [G] 1 |\n[A]\n', 'transposeText skips section header lines');
  eq(SB.replaceChord('[A]\n| [A] 1 - - - |', 'A', 'Am', true).text, '[A]\n| [Am] 1 - - - |', 'replaceChord skips section header [A]');
  { const s = P.parse('title: X\nkey: C\n[Verse]\n| 1 2 3 4 |\nkey: G\ncapo: 3\n| 5 6 7 1\' |\n');
    eq([s.meta.key, s.key.name, s.meta.capo, s.sections[0].lines.map(l => l.type)], ['C', 'C', 0, ['melody', 'text', 'text', 'melody']], 'header keys ignored after first section'); }
  eq(P.parse('[Sax 2]\n| 1 2 3 4 |\n[Chorus x2]\n| 1 2 3 4 |\n>> Sax 2\n').sections.map(x => [x.name, x.repeat]).concat([P.parse('[A]\n>> Sax 2\n').sections[0].lines[0].section]), [['Sax 2', 1], ['Chorus', 2], 'Sax 2'], '[Sax 2] is a name, not Sa x2');
  eq(['| 1 2 3 0 | - 5 5 5 |', '| 1 2 3 / | - 5 5 5 |', '| 1 2 3 4 | - 5 5 5 |'].map(t => P.parse(t).sections[0].lines[0].measures[1].notes[0].kind), ['rest', 'rest', 'note'], 'bar-initial - after a rest/slash is a rest');
  eq([P.splitLyrics('我來 ， 了 啊').map(s => s.text), P.splitLyrics('love , joy').map(s => s.text)], [['我', '來，', '了', '啊'], ['love,', 'joy']], 'lyrics: standalone punctuation attaches to previous syllable');
  eq(P.parse('title: x\n| 1 2 | 1 2 3 4 5 6 |\n| 1 2 3 4 | 1 2 3 |\n| 1 2 3 4 | 1 2 |\n').warnings.map(w => [w.line, w.mi]), [[2, 1], [3, 1]], 'beat check: line ends checked, overfull flagged, song first/last exempt');
  eq(P.parse('| 1 2 3 4 | <loco> | 5 6 7 1 |').sections[0].lines[0].measures.length, 3, 'a measure with only <loco> is kept (as in Python)');
  eq(P.classifyDirection('To Chorus').kind, 'structure', '<To Chorus> is a structure direction');
  eq(P.parse('| {g 5_ 6_ |').warnings.length, 1, 'unclosed {g: one warning (as in Python)');
  eq(P.parse('[A @tempo=84 @capo=2 @swing=0.67 @key=E]\n| 1 2 3 4 |').sections[0].attrs, { tempo: 84, capo: 2, swing: 0.67, key: 'E' }, 'section numeric attrs are numbers');
  ['time: 4/0\n| [G] | 1 2 3 4 |', '[A @time=0/0]\n| 1 2 3 4 |', '| 1 2 3 4 | <4/0> 1 2 3 4 |', 'time: 3/5\n| 1 2 3 4 |'].forEach(t => {
    const s = P.parse(t);
    ok(s.warnings.length === 1 && s.sections.every(sec => sec.lines.every(l => (l.measures || []).every(m => m.time.num === 4 && m.time.den === 4))) && norm(SER.serialize(s)) === norm(t), 'bad time signature → 4/4 + warning: ' + JSON.stringify(t), JSON.stringify(s.warnings));
  });
  { const t = 'key: C\n[V]\n| [(C)] 1 2 3 4 | [G] 1 2 3 4 |';
    const s = P.parse(t); const plan = SB.planProgression(SB.sectionChords(s, 0), ['F', 'G']);
    eq(SB.applyPlan(t, plan), 'key: C\n[V]\n| [(F)] 1 2 3 4 | [G] 1 2 3 4 |', 'applyPlan keeps [(…)] optional marker'); }
  eq([PT.strumBarSteps('D-DU-UDU', 72, { num: 4, den: 4 }, true, 192).map(s => s.tok + '@' + s.tick).join(' '), PT.strumBarSteps('D-DU-UDU', 192, { num: 4, den: 4 }).map(s => s.tok).join('')], ['U@0 D@24 U@48', 'D-DU-UDU'], 'patterns: pickup bar strums the pattern tail');
  eq(['G#dim', 'F#m7b5', 'C#', 'E', 'G', 'Bb', 'Eb'].map(n => T.chordToNumeral(T.parseChord(n), T.parseKey('Am'), 'roman')), ['#viidim', '#vi7b5', '#III', 'V', 'VII', 'bII', 'bV'], 'theory: minor-key chromatic numerals');
  eq(['# ✓', '# ✓ 1 2', '# ✓ 1  @src image=1 line=2', '# ✓  checked by ear', '# ok, done', '# okay then', '# ? ✓'].map(c => { const ml = P.parse('| 1 2 3 4 | 5 6 7 1 | ' + c).sections[0].lines[0]; return [!!ml.locked, ml.lockedMeasures || null]; }),
    [[true, null], [false, [1, 2]], [false, [1]], [true, null], [true, null], [false, null], [false, null]], 'lock comments with trailing text');
  eq([T.parseChord('C6/9').quality, T.parseChord('C6/9').bass, T.parseChord('C6/9/E').bass, P.transposeText('key: C\n| [C6/9] 1 |', 2)], ['6/9', null, 'E', 'key: D\n| [D6/9] 1 |'], 'theory: C6/9 is a quality, not a bass');
  ['| 1 2 0^ 0_ 0_ |', '| {g 5_.} 1 2 3 4 |', '| {g 5! 6_*} 1 2 3 4 |', '[Verse]\nstrum: D-DU-UDU  # main\n| 1 2 3 4 |'].forEach(t => eq(norm(SER.serialize(P.parse(t))), t, 'round-trip ' + JSON.stringify(t)));
}

/* ---------------- manual beam marks `=` / `;` ---------------- */
section('beam marks');
{
  const s = G.MstParser.parse('key: C\n\n| 5. 6_; 5_ 1__= 1__~= 1_ 3_ |\n');
  const notes = s.sections[0].lines.find(l => l.measures).measures[0].notes;
  eq(s.warnings.length, 0, 'beam marks parse without warnings');
  eq(notes.map(n => n.beam || ''), ['', 'break', '', 'join', 'join', '', ''], 'beam marks land on their notes');
  ok(G.MstSerializer.serialize(s).includes('| 5. 6_; 5_ 1__= 1__~= 1_ 3_ |'), 'serializer writes the beam marks back');
}

/* ---------------- read queue: grouping dropped images by file name ---------------- */
section('readqueue.groupFiles');
{
  const RQ = loadModules(['readqueue.js']).MstReadQueue;
  const names = g => g.map(x => x.title + ':' + x.files.map(f => f.name).join(','));
  eq(names(RQ.groupFiles([{ name: '晨光 2.png' }, { name: '晨光 1.png' }, { name: 'song_p1.jpg' }, { name: 'song_p2.jpg' }])),
    ['晨光:晨光 1.png,晨光 2.png', 'song:song_p1.jpg,song_p2.jpg'], 'same base → one song, sorted by page');
  eq(names(RQ.groupFiles([{ name: '詩歌 第2頁.png' }, { name: '詩歌 第1頁.png' }, { name: 'Amazing(2).png' }, { name: 'Amazing(1).png' }])),
    ['詩歌:詩歌 第1頁.png,詩歌 第2頁.png', 'Amazing:Amazing(1).png,Amazing(2).png'], '第N頁 and (N) suffixes');
  eq(names(RQ.groupFiles([{ name: 'IMG_0012.jpg' }, { name: 'IMG_0013.jpg' }, { name: 'scan.png' }])),
    ['IMG_0012:IMG_0012.jpg', 'IMG_0013:IMG_0013.jpg', 'scan:scan.png'], 'camera counters / unnumbered → one song each');
  eq(names(RQ.groupFiles([{ name: 'A-page3.png' }, { name: 'B.png' }, { name: 'a-page1.png' }])),
    ['A:a-page1.png,A-page3.png', 'B:B.png'], 'case-insensitive base, order of first appearance');
  eq(names(RQ.groupFiles([{ name: 'Step 2.png' }, { name: 'Step 1.png' }, { name: 'hymn_02.png' }, { name: 'hymn_01.png' }])),
    ['Step:Step 1.png,Step 2.png', 'hymn:hymn_01.png,hymn_02.png'], 'a title ending in p is not a page prefix; 01/02 are pages');
}

/* ---------------- read queue: persisted state (a reload never loses results) ---------------- */
section('readqueue.serializeQueue / restoreQueue');
{
  const RQ = loadModules(['readqueue.js']).MstReadQueue;
  const file = (name, type) => ({ name, type: type || 'image/png' });
  const pg = (id, name) => ({ id, key: 'k' + id, file: file(name), name, url: 'blob:x' + id });
  const songs = [
    { id: 1, title: '晨光', titleEdited: true, hint: 'E♭', status: 'done', pages: [pg(2, '晨光 1.png'), pg(3, '晨光 2.png')],
      result: { text: 'title: 晨光\n| 1 2 3 4 |\n', model: 'm' }, info: { title: '晨光', notes: 4, warnings: 0, uncertain: 0, emptyPages: [] },
      savedId: 'chen-guang', resultId: '20261210-120000-abc', jobId: 'abc', opened: true, abort: {}, dataUrls: ['data:big'] },
    { id: 4, title: 'B', hint: '', status: 'running', jobId: 'j2', pages: [pg(5, 'b.png')], msg: '第 1 張…', frac: 0.4 },
    { id: 6, title: 'C', hint: '', status: 'running', pages: [pg(7, 'c.png')] },
    { id: 8, title: 'D', hint: '', status: 'queued', pages: [pg(9, 'd.png')] },
    { id: 10, title: 'E', hint: '', status: 'error', error: '第 1/1 張圖辨識失敗：逾時', errHint: '調高 ai.timeout_s', pages: [pg(11, 'e.jpg')] },
    { id: 12, title: 'F', status: 'pending', pages: [] },
  ];
  const st = RQ.serializeQueue(songs);
  const json = JSON.parse(JSON.stringify(st)); // must survive JSON (localStorage) and structured clone (IndexedDB)
  eq([json.v, json.songs.length], [RQ.QUEUE_V, 6], 'serialize: versioned, every song');
  ok(!('abort' in json.songs[0]) && !('dataUrls' in json.songs[0]) && !('file' in json.songs[0].pages[0]) && !('url' in json.songs[0].pages[0]), 'serialize: no live objects (abort, data URLs, files, blob URLs)');
  eq(json.songs[0].pages, [{ id: 2, key: 'k2', name: '晨光 1.png', type: 'image/png' }, { id: 3, key: 'k3', name: '晨光 2.png', type: 'image/png' }], 'serialize: page order + blob keys + names');
  const r = RQ.restoreQueue(json);
  const s0 = r.songs[0];
  eq([s0.status, s0.title, s0.titleEdited, s0.hint, s0.result.text, s0.savedId, s0.resultId, s0.opened, s0.info.notes],
    ['done', '晨光', true, 'E♭', 'title: 晨光\n| 1 2 3 4 |\n', 'chen-guang', '20261210-120000-abc', true, 4], 'restore: finished song keeps result, library id, result id');
  eq(s0.pages.map(p => [p.id, p.key, p.name, p.file, p.url]), [[2, 'k2', '晨光 1.png', null, ''], [3, 'k3', '晨光 2.png', null, '']], 'restore: pages wait for their blobs');
  eq(r.songs.map(s => s.status), ['done', 'running', 'error', 'pending', 'error'], 'restore: running+job → running, uploading → error, queued → pending; empty song dropped');
  eq([r.songs[1].resume, r.songs[1].jobId, r.songs[2].resume], [true, 'j2', false], 'restore: only a song with a server job resumes polling');
  ok(/上傳/.test(r.songs[2].error), 'restore: an interrupted upload says so (retryable)');
  eq([r.songs[4].error, r.songs[4].errHint], ['第 1/1 張圖辨識失敗：逾時', '調高 ai.timeout_s'], 'restore: error + hint kept for the retry');
  eq(r.seq, 12, 'restore: id counter continues after the restored ids');
  eq(RQ.serializeQueue(r.songs).songs.map(s => s.pages.length), [2, 1, 1, 1, 1], 'restore → serialize round-trip keeps the pages');
  eq([RQ.restoreQueue(null).songs.length, RQ.restoreQueue({ v: 99, songs: [{}] }).songs.length, RQ.restoreQueue({ v: 1, songs: 'x' }).songs.length, RQ.restoreQueue({ v: 1, songs: [null, { status: 'weird', pages: [{ id: 1 }] }] }).songs[0].status],
    [0, 0, 0, 'pending'], 'restore: missing / unknown version / garbage → empty or sane');
  eq(RQ.restoreQueue({ v: 1, songs: [{ id: 1, status: 'done', pages: [{ id: 2 }] }] }).songs[0].status, 'error', 'restore: done without result text → error (retry)');
}

/* ---------------- practice.js timeline vs Python (tests/js/timeline_parity.js) ---------------- */
try { require('./timeline_parity.js')({ ok, eq, section }); } catch (e) { ok(false, 'timeline parity tests crashed', e && e.stack); }

/* ---------------- 換行工具 static/js/reflow.js (tests/js/reflow.js; also runs the Python parser on reflowed texts) ---------------- */
try { require('./reflow.js')({ ok, eq, section }); } catch (e) { ok(false, 'reflow tests crashed', e && e.stack); }
/* ---------------- 每行 → 縮成一頁 (tests/js/onepage.js: render.js joinFlow / cutRows / fitSearch) ---------------- */
try { require('./onepage.js')({ ok, eq, section }); } catch (e) { ok(false, 'onepage tests crashed', e && e.stack); }
try { require('./keyjoin.js')({ ok, eq, section, ROOT }); } catch (e) { ok(false, 'keyjoin tests crashed', e && e.stack); }
try { require('./directions.js')({ ok, eq, section }); } catch (e) { ok(false, 'direction tests crashed', e && e.stack); }
/* ---------------- 排版方案 (tests/js/layouts.js: layouts.js helpers + render.js renderPreset; measureIndex vs Python) ---------------- */
try { require('./diagrams.js')({ ok, eq, section }); } catch (e) { ok(false, 'diagram tests crashed', e && e.stack); }
try { require('./chordband.js')({ ok, eq, section }); } catch (e) { ok(false, 'chord band tests crashed', e && e.stack); }
try { require('./sections.js')({ ok, eq, section }); } catch (e) { ok(false, 'section header tests crashed', e && e.stack); }
try { require('./layouts.js')({ ok, eq, section }); } catch (e) { ok(false, 'layout preset tests crashed', e && e.stack); }

/* ---------------- frontend UI-layer tests (tests/js/frontend.js) + summary ---------------- */
require('./frontend.js')({ ok, eq, section }).catch(e => ok(false, 'frontend tests crashed', e && e.stack)).then(() => {
console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed) { console.log('\nFAILURES:\n- ' + failures.join('\n- ')); process.exit(1); }
process.exit(0);
});
