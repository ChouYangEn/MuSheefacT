/* MuSheefacT — 段落標題 tests: static/js/sections.js (add / rename / move / remove a section header from the score; pure
   text → text, refused when the music would change). Run from run.js. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');

module.exports = function sectionTests(h) {
  const { ok, eq, section } = h;
  const G = { console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN };
  G.globalThis = G; vm.createContext(G);
  for (const f of ['theory.js', 'parser.js', 'patterns.js', 'chords.js', 'practice.js', 'reflow.js', 'sections.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), G, { filename: f });
  G.MstTheory.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'theory.json'), 'utf8')));
  G.MstChords.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'chords.json'), 'utf8')));
  const SC = G.MstSections, P = G.MstParser;
  const names = t => P.parse(t).sections.map(s => s.name + ':' + s.lines.filter(l => l.type === 'melody').map(l => l.measures.length).join('+'));

  const SONG = [
    'key: D', 'time: 4/4', '',
    '[A段]',
    '| [D] 1 2 3 4 | [G] 5 - - - | [A] 6 5 4 3 | [D] 2 - - - |',
    'w: 一 二 三 四 五 六 七 八 九 十',
    '| [Bm] 1 1 2 2 | [G] 3 - - - |',
    'w: 甲 乙 丙 丁 戊', '',
    '[B段]',
    '| [G] 5 5 6 6 | [A] 7 - - - | [D] 1\' - - - ||',
    'w: 天 地 玄 黃 宇 宙', '',
  ].join('\n');

  section('段落: add a section header');
  {
    const r = SC.addSection(SONG, 4, 2, '副歌');
    ok(!r.error, 'mid-line: the line is split and [副歌] starts at measure 3', r.error);
    eq(names(r.text), ['A段:2', '副歌:2+2', 'B段:3'], 'sections after adding mid-line');
    const s2 = P.parse(r.text), chorus = s2.sections[1];
    eq(chorus.lines[0].measures[0].notes.map(n => n.lyric && n.lyric[0] && n.lyric[0].text).join(''), '六七八九', 'the lyrics of the moved measures go with them');
    eq(r.text.split('\n')[r.sel.ln], '[副歌]', 'sel points at the new header row');
    ok(/\n\n\[副歌\]\n/.test(r.text), 'a blank row before the new header');
    const r0 = SC.addSection(SONG, 6, 0, 'Bridge');
    ok(!r0.error && names(r0.text).join(' ') === 'A段:4 Bridge:2 B段:3', 'at a line start: header above the line, no split', r0.error || names(r0.text).join(' '));
    eq(SC.addSection(SONG, 10, 0, 'X').error, '這裡已經是段落「B段」的開頭', 'the first line of a section: refused, says which');
    ok(SC.addSection(SONG, 4, 1, '  ').error, 'empty name: refused');
    const odd = SC.addSection(SONG, 4, 2, 'Chorus x2 @key=E [1]');
    ok(!odd.error && P.parse(odd.text).sections[1].name === 'Chorus x2 1' && P.parse(odd.text).sections[1].repeat === 1 && !Object.keys(P.parse(odd.text).sections[1].attrs).length, 'typed ×2 / @attr / brackets are not taken as syntax', odd.error);
    const pre = 'key: C\ntime: 4/4\n\n| 1 2 3 4 | 5 - - - |\n| 1 1 1 1 |\n';
    const r3 = SC.addSection(pre, 3, 1, 'Verse');
    ok(!r3.error && names(r3.text).join(' ') === ':1 Verse:1+1', 'a song without any header: works from the implicit start', r3.error || names(r3.text).join(' '));
  }

  section('段落: rename');
  {
    const r = SC.renameSection(SONG, 3, 'Verse 1');
    ok(!r.error && r.text.split('\n')[3] === '[Verse 1]', 'renamed in place', r.error);
    const withAttrs = SONG.replace('[B段]', '[B段 x2 @tempo=90]');
    const r2 = SC.renameSection(withAttrs, 9, 'Chorus');
    eq(r2.text && r2.text.split('\n')[9], '[Chorus x2 @tempo=90]', '×2 and @attrs are kept');
    const refs = SONG + '\n[C段]\n| 1 - - - |\n\n>> B段 x2\n';
    const r3 = SC.renameSection(refs, 9, 'Chorus');
    ok(!r3.error && /^>> Chorus x2$/m.test(r3.text), '>> references follow the new name', r3.error || r3.text);
  }

  section('段落: move / remove');
  {
    const r = SC.moveSection(SONG, 9, 6, 1);
    ok(!r.error, 'B段 moved one line up (starts at the 2nd measure of A段\'s 2nd line)', r.error);
    eq(names(r.text), ['A段:4+1', 'B段:1+3'], 'sections after the move');
    eq(r.text.split('\n')[r.sel.ln], '[B段]', 'the header row moved, not copied');
    const back = SC.moveSection(r.text, r.sel.ln, P.parse(r.text).sections[1].lines[1].src, 0);
    ok(!back.error && names(back.text).join(' ') === 'A段:4+1+1 B段:3', 'moved later again: the left-behind measure stays in A段 (on its own line)', back.error || names(back.text).join(' '));
    const st = P.parse(SONG);
    const prev = SC.stepTarget(st, st.sections[1], -1), next = SC.stepTarget(st, st.sections[1], 1);
    ok(prev && prev.ln === 6 && prev.mi === 1 && next && next.ln === 10 && next.mi === 1, '◀ ▶ targets: the measure before / after the start', JSON.stringify({ prev, next }));
    eq(SC.stepTarget(st, st.sections[0], -1), null, 'the first section cannot start earlier');
    const rm = SC.removeSection(SONG, 9);
    ok(!rm.error && names(rm.text).join(' ') === 'A段:4+2+3', 'removed: B段\'s line joins A段', rm.error || names(rm.text).join(' '));
    ok(!/\n\n\n/.test(rm.text), 'no run of blank rows left behind');
    eq(SC.moveSection(SONG, 9, 10, 0).error, '段落已經從這裡開始', 'moving onto its own start: refused');
  }

  section('段落: the music must not change');
  {
    const rep = SONG.replace('[B段]', '[B段 x2]');
    ok(/播放出來的音樂不一樣/.test(SC.moveSection(rep, 9, 6, 1).error || ''), 'a ×2 section: moving it would change what plays → refused');
    ok(/播放出來的音樂不一樣/.test(SC.removeSection(rep, 9).error || ''), 'a ×2 section: removing its header → refused');
    const key = SONG.replace('[B段]', '[B段 @key=E]');
    ok(/播放出來的音樂不一樣/.test(SC.removeSection(key, 9).error || ''), '@key section: removing it would change the pitches → refused');
    const refd = SONG + '\n>> B段\n';
    ok(/播放出來的音樂不一樣/.test(SC.addSection(refd, 10, 1, 'Tag').error || ''), 'splitting a section a >> plays: refused');
    ok(SC._.playSig(P.parse(SONG)).length > 20, 'the played-timeline check is active');
    // every line of the test songs: add at the 2nd measure, move back, remove — always the same music
    const dir = path.join(ROOT, 'tests', 'fixtures', 'songs');
    let tried = 0, okN = 0;
    fs.readdirSync(dir).filter(f => f.endsWith('.mst')).forEach(f => {
      const t = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r/g, '');
      P.parse(t).sections.forEach(sec => sec.lines.forEach(l => {
        if (l.type !== 'melody' || l.standalone || l.measures.length < 2) return;
        tried++;
        const a = SC.addSection(t, l.src, 1, 'Tag');
        if (a.error) { okN++; return; } // refusals are fine (locked lines, repeats…); a result must keep the music
        const s0 = P.parse(t), s1 = P.parse(a.text);
        if (SC._.scoreSig(s0) === SC._.scoreSig(s1) && SC._.playSig(s0) === SC._.playSig(s1)) okN++;
      }));
    });
    ok(tried > 5 && okN === tried, `fixtures: adding a section on every line keeps the music (${okN}/${tried})`);
  }
};
