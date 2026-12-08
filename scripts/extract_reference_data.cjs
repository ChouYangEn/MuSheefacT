// One-off: pull the data tables out of the reference JS modules into data/*.json (so nothing stays hardcoded).
// Usage: node scripts/extract_reference_data.cjs
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const ref = f => fs.readFileSync(path.join(root, 'reference/artifact-src/js', f), 'utf8');
const g = { window: undefined };
g.globalThis = g;
vm.createContext(g);
// theory + patterns + subst are DOM-free; chords needs MstSvg only for drawing (stub it)
g.MstSvg = {};
vm.runInContext(ref('theory.js').replace(/^if \(typeof module.*$/m, ''), g);
vm.runInContext(ref('patterns.js'), g);
// chords.js keeps DB/SHAPES private except DB; re-run with exposure hack
const chordsSrc = ref('chords.js').replace('global.MstChords = {', 'global.MstChords = { SHAPES, ROOT_FRET_E, ROOT_FRET_A,');
vm.runInContext(chordsSrc, g);
const substSrc = ref('subst.js').replace('global.MstSubst = {', 'global.MstSubst = { PASS,');
vm.runInContext(substSrc, g);
const T = g.MstTheory, C = g.MstChords, PT = g.MstPatterns, SB = g.MstSubst;
const out = (name, obj) => { fs.writeFileSync(path.join(root, 'data', name), JSON.stringify(obj, null, 1) + '\n'); console.log('wrote data/' + name); };

// chords.json: voicing DB (string spec "frets f=fingers b=base" → structured), shapes, root frets
const voicings = {};
for (const [k, v] of Object.entries(C.DB)) {
  const parts = v.trim().split(/\s+/); const e = { frets: parts[0] };
  parts.slice(1).forEach(p => { const m = /^(f|b)=(\S+)$/.exec(p); if (m) { if (m[1] === 'f') e.fingers = m[2]; else e.base = +m[2]; } });
  voicings[k] = e;
}
out('chords.json', {
  _schema: 'mst-chords/1', _note: 'frets: low E→high e, x=mute; fingers: 0-4 per string; base: first fret shown. shapes: movable E/A forms relative to root fret.',
  instrument: 'guitar', tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'], string_midi: [40, 45, 50, 55, 59, 64],
  voicings, shapes: C.SHAPES, root_fret: { E: C.ROOT_FRET_E, A: C.ROOT_FRET_A },
});
// theory.json: chord intervals + quality aliases + key tables
out('theory.json', {
  _schema: 'mst-theory/1', chord_intervals: T.CHORD_INTERVALS, key_sig_sharps: T.KEY_SIG_SHARPS,
  sharp_names: T.SHARP_NAMES, flat_names: T.FLAT_NAMES,
  flat_keys: ['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm'],
  quality_aliases: (() => { // re-derive from source text (not exported)
    const m = /const QUALITY_ALIASES = (\{[\s\S]*?\});/.exec(ref('theory.js')); return vm.runInContext('(' + m[1] + ')', g); })(),
  transpose_key_names: { major: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'], minor: ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'] },
});
// patterns.json
out('patterns.json', { _schema: 'mst-patterns/1', _tokens: { strum: 'D=down U=up B=bass b=bass2 X=cut -=rest', arp: 'T=thumb-root t=thumb-2nd 1/2/3=strings 3/2/1 P=T+3 -=rest' }, strums: PT.RHYTHMS, picks: PT.PICKS });
// subst: passing rules + progressions (alternatives() is code → agent converts to rules table)
out('progressions.json', { _schema: 'mst-progressions/1', progressions: SB.PROGRESSIONS });
out('subst_rules.json', { _schema: 'mst-subst/1', _note: 'passing: from/to = [degree, family]; ins = {deg, q, bass?, acc?}. alternatives (per-degree beautifications) to be added by the implementer from subst.js alternatives().', passing: SB.PASS, alternatives: [] });
// examples
const exDir = path.join(root, 'reference/artifact-src/examples');
const idx = JSON.parse(fs.readFileSync(path.join(exDir, 'index.json'), 'utf8'));
const have = [];
for (const it of idx) { const src = path.join(exDir, path.basename(it.file)); if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(root, 'data/examples', it.id + '.mst')); have.push(Object.assign({}, it, { file: 'data/examples/' + it.id + '.mst' })); } else have.push(Object.assign({}, it, { file: null, missing: true })); }
out('examples/index.json', have);
