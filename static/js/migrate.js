/* MuSheefacT — browser data adjuster: localStorage migrations, keyed by 'mst.schema'.
   Table-driven like mst/migrate.py: each step {to, desc, run(ls)} upgrades from the previous version.
   Runs once at boot (app.js) before anything reads localStorage; idempotent; a failing step stops the run
   and leaves the schema at the last completed version (the step is retried next time).
   Rule: every change to what the app keeps in localStorage ships a step here + a test (tests/js/frontend.js). */
(function (global) {
  'use strict';
  const KEY = 'mst.schema';

  function getJson(ls, k, dflt) { try { const v = ls.getItem(k); return v == null ? dflt : JSON.parse(v); } catch (e) { return dflt; } }

  const STEPS = [
    {
      to: 1,
      desc: '移除舊的「簡譜 do」設定（簡譜一律以顯示的調為 1）',
      run(ls) { ls.removeItem('mst.jianpuDo'); ls.removeItem('mst.hintJianpuDo'); },
    },
    {
      to: 2,
      desc: '瀏覽器曲庫：舊列的 text 欄改名 mst；人工檢查標記統一為 {at, mst}',
      run(ls) {
        const list = getJson(ls, 'mst.lib', null);
        if (!Array.isArray(list)) return;
        const out = list.filter(r => r && typeof r === 'object').map(r => {
          const row = Object.assign({}, r);
          if (row.mst == null && typeof row.text === 'string') { row.mst = row.text; delete row.text; }
          const v = row.verified;
          if (v === true || typeof v === 'number') row.verified = { at: typeof v === 'number' ? v : (row.updatedAt || 0), mst: null }; // text at check time unknown → shows as needing a re-check
          else if (!v) delete row.verified;
          return row;
        });
        ls.setItem('mst.lib', JSON.stringify(out));
      },
    },
    {
      to: 3,
      desc: '「每行」選單改成「排版方案」（存在每首歌裡）：移除舊的 mst.perLine 顯示設定',
      run(ls) { ls.removeItem('mst.perLine'); },
    },
  ];
  const SCHEMA = STEPS[STEPS.length - 1].to;

  /** → {from, to, ran:[desc], error?}; never throws */
  function run(ls) {
    const res = { from: 0, to: 0, ran: [] };
    try {
      ls = ls || global.localStorage;
      if (!ls) return res;
      const cur = parseInt(ls.getItem(KEY) || '0', 10) || 0;
      res.from = res.to = cur;
      for (const s of STEPS) {
        if (s.to <= res.to) continue;
        try { s.run(ls); } catch (e) { res.error = s.desc + '：' + (e && e.message || e); break; }
        res.to = s.to; res.ran.push(s.desc);
        ls.setItem(KEY, String(s.to));
      }
    } catch (e) { res.error = String(e && e.message || e); }
    return res;
  }

  global.MstMigrate = { KEY, SCHEMA, STEPS, run };
})(typeof window !== 'undefined' ? window : globalThis);
