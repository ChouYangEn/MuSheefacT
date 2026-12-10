/* MuSheefacT — 換行工具 tests: static/js/reflow.js (pure text → text). Run from run.js (gets its harness) or standalone.
   Also checks a reflowed fixture with the Python side: `python -m mst validate` and tests/js/reflow_py_sig.py
   (skipped when no Python with the mst package is found; set MST_PYTHON to point at one). */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const JS = path.join(ROOT, 'static', 'js');

module.exports = function reflowTests(h) {
  const { ok, eq, section } = h;
  const G = { console, Math, JSON, Date, Map, Set, Array, Object, String, Number, RegExp, Error, parseInt, parseFloat, isNaN };
  G.globalThis = G; vm.createContext(G);
  for (const f of ['theory.js', 'parser.js', 'reflow.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), G, { filename: f });
  G.MstTheory.load(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'theory.json'), 'utf8')));
  const R = G.MstReflow, P = G.MstParser;
  const rowsOf = t => t.split('\n');
  const melodyLines = t => { const out = []; P.parse(t).sections.forEach(s => s.lines.forEach(l => { if (l.type === 'melody' && !l.standalone) out.push(l); })); return out; };

  section('reflow: bars at the seam');
  {
    const { splitBar, joinBars } = R._;
    for (const t of ['|', '||', '|]', '|:', ':|', ':|:', '|] |:']) eq(joinBars(...splitBar(t)), t, `reflow: split / join bar ${t} round-trips`);
    eq(splitBar(':|:'), [':|', '|:'], 'reflow: :|: → :| at the line end, |: at the next start');
    eq(joinBars('', ''), '|', 'reflow: a line without an end bar gets one');
  }

  // two verses (latin hyphens + CJK), v2 with its own words, tab, a tie across the line break, a measure lock
  const SONG = [
    'mst: 2', 'key: C', 'time: 4/4', '',
    '[A]',
    '| [C] 1 2 3 4 | [G] 5 6 7 1\' |   # @src image=1 line=1',
    'w: Ho-ly ho-ly ho-ly ho-ly',
    'w: 清晨的風 吹過窗前',
    'v2: | 1 - - - | 5 - - - |',
    'v2w: 啊 啊',
    'tab: | 6:3 - - - | 5:3 - - - |',
    '| [F] 2 2 2 2~ | 2 3 4 5 |   # ✓ 2',
    'w: x y z w q r s',
    'w: 一 二 三 四 五 六 七',
    'v2: | 2 - - - | 3 - - - |',
    'v2w: 喔 喔',
    'tab: | 6:1 - - - | 5:1 - - - |',
    '',
    '[B]',
    '| 1 - - - |',
    'w: end',
    'w: 完',
  ].join('\n');

  section('reflow: pull / push / join / split');
  {
    const r = R.pullUp(SONG, 5);
    ok(!r.error, 'reflow: pull up works', r.error);
    const rows = rowsOf(r.text);
    eq(rows[5], '| [C] 1 2 3 4 | [G] 5 6 7 1\' | [F] 2 2 2 2~ |   # @src image=1 line=1', 'reflow pull: measure + its chord appended, comment stays at the end');
    eq(rows[6], 'w: Ho-ly ho-ly ho-ly ho-ly x y z w', 'reflow pull: verse 1 syllables of the measure come along');
    eq(rows[7], 'w: 清晨的風 吹過窗前 一 二 三 四', 'reflow pull: verse 2 (CJK) syllables come along');
    eq(rows[8], 'v2: | 1 - - - | 5 - - - | 2 - - - |', 'reflow pull: v2 measure comes along');
    eq(rows[9], 'v2w: 啊 啊 喔', 'reflow pull: v2w syllable comes along');
    eq(rows[10], 'tab: | 6:3 - - - | 5:3 - - - | 6:1 - - - |', 'reflow pull: tab measure comes along');
    eq(rows[11], '| 2 3 4 5 |   # ✓ 1', 'reflow pull: the tied-into note stays (tie across the break), lock renumbered 2 → 1');
    eq(rows[12], 'w: q r s', 'reflow pull: rest of verse 1 (tied note takes no syllable)');
    eq(r.sel, { ln: 5, mi: 2 }, 'reflow pull: selection = the moved measure');
    ok(r.notes.some(n => /鎖定/.test(n)), 'reflow pull: says the lock numbers changed');
    const back = R.pushDown(r.text, 5);
    eq(back.text, SONG, 'reflow: pull then push = original text');
    const l = melodyLines(r.text);
    eq(l.map(x => x.measures.length), [3, 1, 1], 'reflow pull: measures per line after');
    ok(l[1].measures[0].notes[0].tiedFrom && !(l[1].measures[0].notes[0].lyric || [])[0], 'reflow pull: the note after the break is still tied (no syllable)');
  }
  {
    const r = R.pushDown(SONG, 5);
    ok(!r.error, 'reflow: push down works', r.error);
    const rows = rowsOf(r.text);
    eq(rows.slice(5, 11), ['| [C] 1 2 3 4 |   # @src image=1 line=1', 'w: Ho-ly ho-ly', 'w: 清晨的風', 'v2: | 1 - - - |', 'v2w: 啊', 'tab: | 6:3 - - - |'], 'reflow push: line A keeps its first measure');
    eq(rows.slice(11, 17), ['| [G] 5 6 7 1\' | [F] 2 2 2 2~ | 2 3 4 5 |   # ✓ 3', 'w: ho-ly ho-ly x y z w q r s', 'w: 吹過窗前 一 二 三 四 五 六 七', 'v2: | 5 - - - | 2 - - - | 3 - - - |', 'v2w: 啊 喔 喔', 'tab: | 5:3 - - - | 6:1 - - - | 5:1 - - - |'], 'reflow push: measure goes to the start of the next line');
    eq(r.sel, { ln: 11, mi: 0 }, 'reflow push: selection = the moved measure');
    eq(R.pullUp(r.text, 5).text, SONG, 'reflow: push then pull = original text');
  }
  {
    const r = R.joinUp(SONG, 11);
    ok(!r.error, 'reflow: join up works', r.error);
    const rows = rowsOf(r.text);
    eq(rows[5], '| [C] 1 2 3 4 | [G] 5 6 7 1\' | [F] 2 2 2 2~ | 2 3 4 5 |   # ✓ 4  @src image=1 line=1', 'reflow join: one line, lock renumbered (2 → 4) and merged with the @src comment');
    eq(rows.slice(6, 11), ['w: Ho-ly ho-ly ho-ly ho-ly x y z w q r s', 'w: 清晨的風 吹過窗前 一 二 三 四 五 六 七', 'v2: | 1 - - - | 5 - - - | 2 - - - | 3 - - - |', 'v2w: 啊 啊 喔 喔', 'tab: | 6:3 - - - | 5:3 - - - | 6:1 - - - | 5:1 - - - |'], 'reflow join: every attached row joined');
    eq(rows[11], '', 'reflow join: the lower line\'s rows are gone');
    eq(r.sel, { ln: 5, mi: 2 }, 'reflow join: selection = first measure of the joined line');
    const s = R.splitAt(r.text, 5, 2);
    ok(!s.error, 'reflow: split works', s.error);
    eq(s.text.replace('# ✓ 2  @src image=1 line=1', '# @src image=1 line=1'), SONG.replace('   # ✓ 2', '   # ✓ 2'), 'reflow: join then split = original rows');
    eq(rowsOf(s.text)[11], '| [F] 2 2 2 2~ | 2 3 4 5 |   # ✓ 2', 'reflow split: lock goes with its measure to the new line');
  }
  {
    const r = R.splitAt(SONG, 5, 1);
    eq(rowsOf(r.text).slice(5, 17), ['| [C] 1 2 3 4 |   # @src image=1 line=1', 'w: Ho-ly ho-ly', 'w: 清晨的風', 'v2: | 1 - - - |', 'v2w: 啊', 'tab: | 6:3 - - - |',
      '| [G] 5 6 7 1\' |', 'w: ho-ly ho-ly', 'w: 吹過窗前', 'v2: | 5 - - - |', 'v2w: 啊', 'tab: | 5:3 - - - |'], 'reflow split: new line right after, with its own w:/v2/v2w/tab rows');
    eq(r.sel, { ln: 11, mi: 0 }, 'reflow split: selection = first measure of the new line');
    eq(R.splitAt(SONG, 5, 0).error, '已經是這一行的第一小節', 'reflow split: not at the first measure');
  }
  {
    // the last line of a section: ⤵ makes a new line; a one-measure last line cannot be pushed
    const t = 'key: C\n[A]\n| 1 2 3 4 | 5 6 7 1 | 2 2 2 2 |\nw: a b c d e f g h i j k l\nwt: one two three\nstrum: D-DU-UDU\n[B]\n| 1 - - - |\n';
    const r = R.pushDown(t, 2);
    eq(rowsOf(r.text).slice(2, 10), ['| 1 2 3 4 | 5 6 7 1 |', 'w: a b c d e f g h', 'wt: one two three', 'strum: D-DU-UDU', '| 2 2 2 2 |', 'w: i j k l', 'strum: D-DU-UDU', '[B]'], 'reflow push (last line): new line; wt: stays, strum: copied');
    eq(r.message, '已推到新的一行', 'reflow push (last line): message');
    ok(/只有一小節/.test(R.pushDown(t, 7).error), 'reflow push: one-measure last line is refused');
  }

  section('reflow: lines with a different number of lyric verses');
  {
    const T = ['key: C', '', '[Verse]', '| 1 2 3 4 | 5 - - - :|', 'w: 一 二 三 四 五', 'w: 甲 乙 丙 丁 戊', '| 6 5 4 3 | 2 - - - |', 'w: 六 五 四 三 二', ''].join('\n');
    const same = (a, b) => R._.sameMusic(P.parse(a), P.parse(b));
    const r1 = R.pullUp(T, 3, {});
    ok(!r1.error, 'reflow verses: pull from a 1-verse line into a 2-verse line works', r1.error);
    if (!r1.error) {
      ok(same(T, r1.text), 'reflow verses: pull keeps every note\'s words');
      ok(!/^w:\s*(_\s*)+$/m.test(r1.text), 'reflow verses: no all-_ helper rows left behind');
      ok((r1.notes || []).some(x => /歌詞段數不同/.test(x)), 'reflow verses: the result says why');
    }
    const r2 = R.pushDown(T, 3, {});
    ok(!r2.error && same(T, r2.text), 'reflow verses: push from a 2-verse line into a 1-verse line keeps the words', r2.error);
    const r3 = R.joinUp(T, 6, {});
    ok(!r3.error && same(T, r3.text), 'reflow verses: join 1-verse line onto a 2-verse line keeps the words', r3.error);
  }

  section('reflow: barlines, voltas, words that run out');
  {
    const t = 'key: C\n|: 1 2 3 4 | <1.> 5 6 7 1 :|\n| <2.> 5 6 7 1 || 1 - - - |]\n';
    const r = R.pullUp(t, 1);
    eq(rowsOf(r.text)[1], '|: 1 2 3 4 | <1.> 5 6 7 1 :| <2.> 5 6 7 1 ||', 'reflow: :| + | → :|, volta kept');
    eq(rowsOf(r.text)[2], '| 1 - - - |]', 'reflow: || splits off, next line opens with |');
    eq(R.pushDown(r.text, 1).text, t, 'reflow: voltas round-trip');
    const t2 = 'key: C\n| 1 2 3 4 |: 5 6 7 1 :|\n| 2 2 2 2 |\n';
    const p = R.pushDown(t2, 1);
    eq(rowsOf(p.text).slice(1, 3), ['| 1 2 3 4 |', '|: 5 6 7 1 :| 2 2 2 2 |'], 'reflow: |: stays with the measure it opens');
    eq(R.pullUp(p.text, 1).text, t2, 'reflow: |: round-trips');
  }
  {
    // verse 2 runs out of words before the end of line 1: the moved words must keep their notes (pad with _)
    const t = 'key: C\n| 1 2 3 4 | 5 6 7 1 |\nw: a b c d e f g h\nw: 甲 乙\n| 2 2 2 2 |\nw: i j k l\nw: 丙 丁 戊 己\n';
    const r = R.pullUp(t, 1);
    eq(rowsOf(r.text)[3], 'w: 甲 乙 _ _ _ _ _ _ 丙 丁 戊 己', 'reflow: missing words padded with _ so the moved words stay on their notes');
    const r2 = R.joinUp(t, 4);
    eq(rowsOf(r2.text)[3], 'w: 甲 乙 _ _ _ _ _ _ 丙 丁 戊 己', 'reflow join: same padding');
  }

  section('reflow: refusals');
  {
    ok(/另一|［B］/.test(R.pullUp(SONG, 11).error), 'reflow: pull across a section header is refused', R.pullUp(SONG, 11).error);
    ok(/［A］|段落/.test(R.joinUp(SONG, 19).error), 'reflow: join across a section header is refused', R.joinUp(SONG, 19).error);
    { const e = R.pullUp(SONG, 11); ok(e.section && /段落開頭要另起一行，不能和上一段接在同一行；要整首擠在一起，請用「每行 → 縮成一頁」（不改文字）/.test(e.error), 'reflow: the section refusal explains and points to 每行 → 縮成一頁', e.error); }
    { const e = R.joinUp(SONG, 19); ok(e.section && /縮成一頁/.test(e.error), 'reflow: … for ⤒ too', e.error); }
    { const sg = P.parse(SONG); const c = R.canDo(sg, 11), d = R.canDo(sg, 19); eq([!!c.pull, c.crossPull, !!d.join, d.crossJoin], [false, true, false, true], 'reflow canDo: ⤴ / ⤒ at a section header are offered (to explain)'); }
    ok(!R.pullUp('key: C\n| 1 2 3 4 |\n', 1).section, 'reflow: the last line of the song is not a section refusal');
    const t = 'key: C\n| 1 2 3 4 |\nw: a b c d\nw: e f g h\n| 5 6 7 1 |\nw: i j k l\n';
    { const r = R.pullUp(t, 1); ok(!r.error && R._.sameMusic(P.parse(t), P.parse(r.text)), 'reflow: different number of verses is padded (not refused), words unchanged', r.error); }
    const t2 = 'key: C\n| 1 2 3 4 |\nv2: | 1 - - - |\n| 5 6 7 1 |\n';
    ok(/聲部不一樣.*v2/.test(R.pullUp(t2, 1).error), 'reflow: v2 on one line only is refused', R.pullUp(t2, 1).error);
    const t3 = 'key: C\n| 1 2 3 4 | 5 6 7 1 |\nv2: | 1 - - - |\n| 5 6 7 1 |\nv2: | 2 - - - |\n';
    ok(/只有 1 小節/.test(R.pullUp(t3, 1).error), 'reflow: a short v2 cannot take more measures', R.pullUp(t3, 1).error);
    ok(!R.splitAt(t3, 1, 1).error, 'reflow: …but the line can still be split');
    const t4 = 'key: C\n| 1 2 3 4 |\n[G]這是和弦歌詞\n| 5 6 7 1 |\n';
    ok(/不是旋律行.*和弦歌詞/.test(R.pullUp(t4, 1).error), 'reflow: chord-lyric neighbour is refused', R.pullUp(t4, 1).error);
    const t5 = 'key: C\n| 1 2 3 4 |   # ✓\n| 5 6 7 1 |\n';
    ok(/鎖定/.test(R.pullUp(t5, 1).error) && /鎖定/.test(R.joinUp(t5, 2).error), 'reflow: a locked line is refused');
    const t6 = 'key: C\n| 1 2 3 4 |\nw: a b c d e\n| 5 6 7 1 |\nw: f g h i\n';
    eq(R.pullUp(t6, 1).error, '上一行（文字第 3 行）第 1 段歌詞多了 1 個字：『e』——這行的音符唱不到這些字。先把歌詞修好（刪掉、移到下一行，或用「↹ 跨行重排」）再搬', 'reflow: extra syllables must be fixed first (which row, which verse, which words)');
    const t6b = 'key: C\n| 1 2 3 4 |\nw: a b c d\nw: 一 二 三 四 天 上\n| 5 6 7 1 |\nw: f g h i\nw: 五 六 七 八\n';
    ok(/文字第 4 行）第 2 段歌詞多了 2 個字：『天 上』/.test(R.joinUp(t6b, 4).error || ''), 'reflow: the second verse\'s extra words are named', R.joinUp(t6b, 4).error);
    const t6c = 'key: C\n| 1 2 | 3 4 |\nw: a b c d e\n';
    ok(/這一行（文字第 3 行）第 1 段歌詞多了 1 個字：『e』/.test(R.splitAt(t6c, 1, 1).error || ''), 'reflow: split also refuses a line with extra words', R.splitAt(t6c, 1, 1).error);
    // the warnings of the song must not change (numbers / positions aside): half measures the parser already flags stay flagged the same
    const tp = 'key: C\ntime: 4/4\n| 1 2 3 4 | 5 6 |\n| 7 1 | 2 3 4 5 |\n';
    ok(!R.joinUp(tp, 3).error && P.parse(R.joinUp(tp, 3).text).warnings.length === P.parse(tp).warnings.length, 'reflow: same warnings before and after', R.joinUp(tp, 3).error);
    // padding: verse 1 ran out of words in the first line; pulling a worded measure up pads exactly the wordless notes
    const tq = 'key: C\n| 1 2 3 4 | 5 6 7 1 |\nw: a b c d\n| 2 2 2 2 | 3 3 |\nw: e f g h i j\n';
    const rq = R.pullUp(tq, 1);
    eq(rowsOf(rq.text || '')[2], 'w: a b c d _ _ _ _ e f g h', 'reflow: padding only where needed');
    ok((rq.notes || []).some(n => /第 1 段歌詞在接縫補了 4 個「_」/.test(n)), 'reflow: the padding is reported', JSON.stringify(rq.notes));
    const rr = R.pushDown(tq, 1);
    eq(rowsOf(rr.text || '')[4], 'w: _ _ _ _ e f g h i j', 'reflow: pushing a wordless measure in front of words pads it');
    const t7 = 'key: C\n| 1 2 3 4 |\nstrum: D-DU-UDU\n| 5 6 7 1 |\nstrum: B-DU-UDU\n';
    ok(/伴奏型/.test(R.joinUp(t7, 3).error), 'reflow: joining lines with different strum: is refused');
    ok(/伴奏型/.test(R.pushDown(t7, 1).error), 'reflow: pushing a one-measure line (= joining) with a different strum: is refused');
    const t7b = t7.replace('B-DU', 'D-DU');
    eq(R.pushDown(t7b, 1).text, 'key: C\n| 1 2 3 4 | 5 6 7 1 |\nstrum: D-DU-UDU\n', 'reflow: a one-measure line pushed down joins the next one (same strum: kept once)');
    const t8 = 'key: C\n| 1 2 3 4 | 5 6 7 1 |   # ✓ 2\n| 5 6 7 1 |   # ? 看不清楚\n';
    ok(/# \?/.test(R.pushDown(t8, 1).error), 'reflow: a locked measure cannot go into a line with # ?', R.pushDown(t8, 1).error);
  }
  {
    // density: a fake fits() that allows at most 3 measures
    // a fake fits(): room for 3 measures at 0.85, 4 at 0.72, 5 at 0.65 (100px a measure × k / 0.85, 340px a line)
    const fits = (song, line, k) => { k = k || 0.85; const need = Math.round(line.measures.length * 100 * k / 0.85); return { ok: need <= 340, need, avail: 340, view: 'staff', widest: { mi: 0, w: 100 }, word: null }; };
    const levels = { level: { name: '標準' }, denser: [{ value: '0.72', name: '緊湊', k: 0.72 }, { value: '0.65', name: '很緊湊', k: 0.65 }] };
    const t = 'key: C\n| 1 2 3 4 | 5 6 7 1 | 1 1 1 1 |\n| 2 2 2 2 | 3 3 3 3 | 4 4 4 4 |\n';
    const r = R.pullUp(t, 1, Object.assign({ fits }, levels));
    ok(r.offer && r.offer.value === '0.72' && !r.text && !r.error, 'reflow: fits only when denser → an offer, nothing applied', JSON.stringify(r));
    eq(r.why, '「標準」放不下 4 小節（最少要 400px，一行只有 340px）；「緊湊」可以', 'reflow: the offer says why');
    const r2 = R.pullUp(t, 1, { fits: (s, l) => fits(s, l, 0.72), level: { name: '緊湊' }, denser: [] });
    ok(!r2.error && !r2.offer && r2.text && r2.grown === 1, 'reflow: run again at the offered density → applied', JSON.stringify(r2).slice(0, 200));
    const big = R.joinUp(R.pullUp(t, 1, { fits: (s, l) => fits(s, l, 0.65) }).text, 2, Object.assign({ fits }, levels));
    eq(big.error, '這 6 小節的音符和歌詞最少需要 459px，一行只有 340px，即使「很緊湊」也排不下（最寬的是第 1 小節，至少 100px）。少放一小節。', 'reflow: no level fits → refused with the numbers', JSON.stringify(big));
    ok(!R.pushDown(t, 1, Object.assign({ fits }, levels)).error, 'reflow: density only checks the line that grows');
    const fj = (song, line) => ({ ok: line.measures.length <= 3, need: 800, avail: 702, view: 'jianpu' });
    const ej = R.joinUp(t, 2, { fits: fj, level: { name: '標準' }, denser: levels.denser }).error || '';
    ok(/簡譜的寬度不受「密度」影響.*換成五線譜/.test(ej) && !/很緊湊/.test(ej), 'reflow: jianpu → no density offer, says why', ej);
  }
  {
    // join merges the comments of the line that goes away
    const t = 'key: C\n| 1 2 3 4 |   # ? 第一行\n| 5 6 7 1 |   # ? 第二行\n| 1 1 1 1 |   # @src image=1 line=3\n';
    eq(rowsOf(R.joinUp(t, 2).text)[1], '| 1 2 3 4 | 5 6 7 1 |   # ? 第一行；第二行', 'reflow join: two # ? reasons merged');
    const j = R.joinUp(R.joinUp(t, 2).text, 2);
    eq(rowsOf(j.text).slice(1, 3), ['# @src image=1 line=3', '| 1 2 3 4 | 5 6 7 1 | 1 1 1 1 |   # ? 第一行；第二行'], 'reflow join: a comment that cannot be merged is kept on its own row above');
    const t2 = 'key: C\n| 1 2 3 4 |\n# ? 第二行看不清\n| 5 6 7 1 |\n| 1 1 1 1 |\n';
    const j2 = R.joinUp(t2, 3);
    eq(j2.text, 'key: C\n# ? 第二行看不清\n| 1 2 3 4 | 5 6 7 1 |\n| 1 1 1 1 |\n', 'reflow join: a # ? row above the joined line moves above the result (does not mark the next line)');
    eq(P.parse(j2.text).sections[0].lines.map(l => !!l.uncertain), [true, false], 'reflow join: the mark stays on the right line');
    eq(R.pullUp(t2, 1).text, j2.text, 'reflow pull of a one-measure line = join: same');
  }

  section('render.lineFits (density check used by the editor)');
  {
    // render.js in node: a stub canvas that measures text as 0.6 em per character (wide characters 1 em)
    const ctx2 = { measureText: s => ({ width: Array.from(String(s)).reduce((a, c) => a + (/[　-鿿＀-￯]/.test(c) ? 1 : 0.6), 0) * (parseFloat(/(\d+(?:\.\d+)?)px/.exec(ctx2.font || '13px') [1]) || 13) }), font: '' };
    // … and a minimal SVG DOM so render() can run the non-VexFlow views (jianpu) end to end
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
    const fitsOf = (t, view, k) => { const sg = H.MstParser.parse(t); const l = sg.sections[0].lines[0]; return H.MstRender._.lineFits(sg, l, { view, staffScale: k }); };
    const bar = '| 1_ 2_ 3_ 4_ 5_ 6_ 7_ 1\'_ ';
    const four = 'key: C\n' + bar.repeat(4) + '|\n', twelve = 'key: C\n' + bar.repeat(12) + '|\n';
    ok(fitsOf(four, 'staff', 0.85).ok, 'lineFits: 4 measures of eighths fit');
    const f12 = fitsOf(twelve, 'staff', 0.85);
    ok(!f12.ok && f12.scale < 0.72 && f12.view === 'staff', 'lineFits: 12 measures of eighths do not', JSON.stringify(f12));
    ok(fitsOf(twelve, 'staff', 0.65).scale > f12.scale, 'lineFits: a tighter density makes more room');
    ok(fitsOf(twelve, 'jianpu').view === 'jianpu', 'lineFits: checks the given view');
    const r = R.pullUp('key: C\n' + bar.repeat(11) + '|\n' + bar + '|\n', 1, { fits: (sg, l) => H.MstRender._.lineFits(sg, l, { view: 'staff', staffScale: 0.85 }) });
    ok(/這 12 小節的音符和歌詞最少需要 \d+px，一行只有 702px/.test(r.error || ''), 'lineFits + pullUp: refused with the renderer\'s numbers', r.error);

    // regression: lineFits(original line) agrees with the renderer's own split decision (pages.plan, from splitLine) for every
    // melody line of every fixture and example (jianpu here; the staff views need VexFlow and are checked in the browser QA)
    const songFiles = fs.readdirSync(path.join(ROOT, 'tests', 'fixtures', 'songs')).filter(f => f.endsWith('.mst')).map(f => 'tests/fixtures/songs/' + f)
      .concat(fs.readdirSync(path.join(ROOT, 'data', 'examples')).filter(f => f.endsWith('.mst')).map(f => 'data/examples/' + f));
    let checked = 0; const disagree = [];
    for (const f of songFiles) {
      const sg = H.MstParser.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
      const pages = H.MstRender.render(sg, { view: 'jianpu', perLine: 'source' });
      const byLn = {}; sg.sections.forEach(s => s.lines.forEach(l => { if (l.type === 'melody') byLn[l.src] = l; }));
      (pages.plan || []).forEach(p => { const fit = H.MstRender._.lineFits(sg, byLn[p.src], { view: 'jianpu' }); checked++; if (fit.ok === p.split) disagree.push(`${f}@${p.src + 1}`); });
    }
    ok(checked > 40 && !disagree.length, `lineFits agrees with the renderer's split on ${checked} melody lines (jianpu)`, disagree.join(' '));
    // a line squeezed past the limit: both say "split"
    { const sg = H.MstParser.parse(twelve); const pages = H.MstRender.render(sg, { view: 'jianpu', perLine: 'source' }); eq([pages.plan[0].split, H.MstRender._.lineFits(sg, sg.sections[0].lines[0], { view: 'jianpu' }).ok], [true, false], 'lineFits and render agree on a line that must split'); }

    // lyrics beyond the last note are drawn (red, class lyric-overflow, after the barline), not dropped
    {
      const sg = H.MstParser.parse('key: C\n| 1 2 3 4 | 5 6 7 1 |\nw: a b c d e f g h 天 上\n');
      const pages = H.MstRender.render(sg, { view: 'jianpu', perLine: 'source' });
      const ov = all(pages[0], e => e.tagName === 'text' && e.getAttribute('class') === 'lyric-overflow');
      ok(ov.length === 1 && /⚠多：天 上/.test(ov[0].childNodes.filter(c => typeof c === 'string').join('') + ov[0].textContent), 'render: overflow syllables drawn in red', JSON.stringify(ov.map(o => o.textContent)));
      const lastNoteLyric = all(pages[0], e => e.tagName === 'text' && e.textContent === 'h')[0];
      ok(ov.length && lastNoteLyric && +ov[0].getAttribute('x') > +lastNoteLyric.getAttribute('x') + 10 && ov[0].getAttribute('fill') === '#c62828', 'render: … after the last note, in red');
      ok(sg.warnings.some(w => /歌詞比音符多 2 個字：「天上」/.test(w.msg)), 'parser: the 驗證 list gets 「歌詞比音符多」');
    }
  }

  section('reflow: fixtures (every pull / push keeps the music; Python agrees)');
  const files = ['tests/fixtures/songs/morning-path-staff.mst', 'tests/fixtures/songs/counting-stars.mst', 'tests/fixtures/songs/little-river-jianpu.mst', 'tests/js/fixtures/v2-features.mst', 'tests/fixtures/v2-full.mst']
    .concat(fs.readdirSync(path.join(ROOT, 'data', 'examples')).filter(f => f.endsWith('.mst')).map(f => 'data/examples/' + f));
  const samples = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r/g, '');
    let tried = 0, done = 0, rt = 0, bad = [];
    melodyLines(text).forEach(l => {
      for (const op of ['pullUp', 'pushDown', 'joinUp']) {
        tried++;
        const r = R[op](text, l.src);
        if (r.error) { if (/內部檢查/.test(r.error)) bad.push(op + '@' + l.src); continue; }
        done++;
        if (op === 'pullUp' && r.sel) { const back = R.pushDown(r.text, l.src); if (back.text === text) rt++; }
        if (samples.length < 40 && (samples.length < 3 || done % 3 === 0)) samples.push({ f, op, ln: l.src, text: r.text });
      }
    });
    ok(!bad.length, `reflow ${path.basename(f)}: no operation breaks the music`, bad.join(' '));
    ok(done > 0 || tried === 0, `reflow ${path.basename(f)}: some operations allowed`);
    console.log(`  ${path.basename(f)}: ${done}/${tried} operations allowed, ${rt} pull→push round-trips`);
  }

  // Python: the reflowed texts validate and read the same music as the originals
  const py = findPython();
  if (!py) { console.log('  (skip) Python with the mst package not found — set MST_PYTHON'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mst-reflow-'));
  try {
    const pairs = samples.map((s, i) => { const a = path.join(dir, i + '-a.mst'), b = path.join(dir, i + '-b.mst'); fs.writeFileSync(a, fs.readFileSync(path.join(ROOT, s.f), 'utf8')); fs.writeFileSync(b, s.text); return { s, a, b }; });
    const out = spawnSync(py, [path.join(__dirname, 'reflow_py_sig.py')].concat(pairs.flatMap(p => [p.a, p.b])), { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    if (out.status !== 0) { ok(false, 'reflow: python signature script ran', out.stderr); return; }
    const sigs = JSON.parse(out.stdout);
    console.log(`  python (${py}): ${pairs.length} reflowed texts compared`);
    pairs.forEach((p, i) => {
      const A = sigs[2 * i], B = sigs[2 * i + 1];
      const tag = `${path.basename(p.s.f)} ${p.s.op}@${p.s.ln}`;
      ok(JSON.stringify(A.notes) === JSON.stringify(B.notes) && A.warnings === B.warnings, `reflow (python): ${tag} reads the same notes and words`);
      eq(B.lines, melodyLines(p.s.text).map(l => l.measures.length), `reflow (python): ${tag} has the same line breaks as JS`);
    });
    const v = spawnSync(py, ['-m', 'mst', 'validate', '--json', pairs[0].b], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    const vj = v.stdout ? JSON.parse(v.stdout) : null;
    const v0 = JSON.parse(spawnSync(py, ['-m', 'mst', 'validate', '--json', pairs[0].a], { cwd: ROOT, encoding: 'utf8', timeout: 60000 }).stdout);
    ok(vj && vj.ok && vj.counts.error === v0.counts.error && vj.counts.warning === v0.counts.warning, `reflow (python): mst validate passes on ${path.basename(pairs[0].s.f)} after ${pairs[0].s.op}`, v.stdout + v.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

function findPython() {
  const cands = [process.env.MST_PYTHON,
    path.join(ROOT, '.venv', 'Scripts', 'python.exe'), path.join(ROOT, '.venv', 'bin', 'python'),
    path.resolve(ROOT, '..', '..', '..', '.venv', 'Scripts', 'python.exe'), path.resolve(ROOT, '..', '..', '..', '.venv', 'bin', 'python'), // a git worktree under .claude/worktrees/
    'python', 'python3'].filter(Boolean);
  for (const c of cands) {
    if (/[\\/]/.test(c) && !fs.existsSync(c)) continue;
    const r = spawnSync(c, ['-c', 'import mst.parser, click'], { cwd: ROOT, encoding: 'utf8', timeout: 20000 });
    if (r.status === 0) return c;
  }
  return null;
}

if (require.main === module) {
  let passed = 0, failed = 0;
  const h = {
    ok(c, n, d) { if (c) passed++; else { failed++; console.log('  ✗ ' + n + (d ? ' — ' + d : '')); } return c; },
    eq(a, b, n) { return h.ok(JSON.stringify(a) === JSON.stringify(b), n, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
    section(t) { console.log('\n# ' + t); },
  };
  module.exports(h);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
