/* MuSheefacT — 排版方案 (layout presets, docs/MST-SPEC.md §14.3): pure helpers shared by render.js, edit.js and app.js.
   A preset never changes the .mst text: it is {name, density, fit, breaks (global measure numbers that start a row),
   page_breaks (row indices that start a page), spacing, based_on_sha}. No DOM here (node tests load this file). */
(function (global) {
  'use strict';

  /* ---------------- sha256 of a string's UTF-8 bytes (sync; = Python hashlib.sha256(text.encode('utf-8'))) ---------------- */
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function utf8Bytes(str) {
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < str.length) { const d = str.charCodeAt(i + 1); if (d >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; } }
      if (c >= 0xd800 && c < 0xe000) c = 0xfffd; // a lone surrogate (Python would refuse to encode it)
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function sha256(str) {
    const bytes = utf8Bytes(String(str));
    const len = bytes.length;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    const bits = len * 8;
    for (let i = 7; i >= 0; i--) bytes.push(i >= 4 ? Math.floor(bits / 2 ** (8 * i)) & 255 : (bits >>> (8 * i)) & 255);
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const W = new Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < bytes.length; o += 64) {
      for (let t = 0; t < 16; t++) W[t] = (bytes[o + 4 * t] << 24) | (bytes[o + 4 * t + 1] << 16) | (bytes[o + 4 * t + 2] << 8) | bytes[o + 4 * t + 3];
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3), s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[t] + W[t]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    return H.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }

  /* ---------------- measure numbers (MST-SPEC §14.3; Python: mst/songpkg.py measure_index) ---------------- */
  /** every measure of the Song model's melody lines, in order of appearance (sections[].lines[] → measures[]), numbered
   *  from 1 across sections; repeats are not unrolled, `>>` refs / chord-lyric / text lines have no measures.
   *  → {count, list: [{m, line, mi, ln}], num: Map(measure → number), of(m) → number (0 = not a numbered measure)} */
  function measureIndex(song) {
    const list = [], num = new Map();
    for (const sec of (song && song.sections) || []) for (const line of sec.lines) {
      if (line.type !== 'melody') continue;
      (line.measures || []).forEach((m, mi) => { list.push({ m, line, mi, ln: line.src }); num.set(m, list.length); });
    }
    return { count: list.length, list, num, of: m => num.get(m) || 0 };
  }

  /* ---------------- presets ---------------- */
  const VERSION = 1;
  const NAME_MAX = 40;
  /** defaults of the optional fields (spec §14.3) */
  function normalize(p) {
    p = p || {};
    const ints = v => Array.from(new Set((Array.isArray(v) ? v : []).map(Number).filter(x => Number.isInteger(x) && x >= 1))).sort((a, b) => a - b);
    const dens = p.density === 'auto' || p.density == null ? 'auto' : (Number.isFinite(+p.density) ? +p.density : 'auto');
    const fit = p.fit && Number.isInteger(+p.fit.pages) && +p.fit.pages >= 1 ? Object.assign({}, p.fit, { pages: +p.fit.pages }) : null;
    const spacing = {};
    if (p.spacing && typeof p.spacing === 'object') Object.keys(p.spacing).forEach(k => { if (Number.isFinite(+p.spacing[k])) spacing[k] = +p.spacing[k]; });
    return Object.assign({}, p, { name: String(p.name || '').trim(), density: dens, fit, breaks: ints(p.breaks), page_breaks: ints(p.page_breaks), spacing, based_on_sha: p.based_on_sha || null });
  }
  /** the preset as the renderer can use it for a song with `count` measures: breaks beyond the end are dropped (a stale
   *  preset still renders) → {layout, dropped: how many breaks were dropped} */
  function clampToSong(p, count) {
    const n = normalize(p);
    const breaks = n.breaks.filter(b => b <= Math.max(1, count));
    return { layout: Object.assign({}, n, { breaks }), dropped: n.breaks.length - breaks.length };
  }
  /** the content changed since the preset was made (its based_on_sha is another text's fingerprint). The same text with
   *  CRLF line ends counts as the same (the editor works with LF; a file on disk may have CRLF). */
  const shaCache = new Map();
  function textShas(text) {
    let v = shaCache.get(text);
    if (!v) { v = [sha256(text), /\r/.test(text) ? sha256(text.replace(/\r\n/g, '\n')) : sha256(text.replace(/\n/g, '\r\n'))]; if (shaCache.size > 20) shaCache.clear(); shaCache.set(text, v); }
    return v;
  }
  function isStale(p, text) { return !!(p && p.based_on_sha && !textShas(text).includes(p.based_on_sha)); }
  /** 「我的排版 1」, 「我的排版 2」… the first name not taken */
  function uniqueName(base, names) {
    const taken = new Set((names || []).map(s => String(s).trim()));
    base = String(base || '我的排版').trim().slice(0, NAME_MAX - 3) || '我的排版';
    for (let i = 1; ; i++) { const n = `${base} ${i}`; if (!taken.has(n)) return n; }
  }
  /** a name for a copy: 「一頁版 (2)」… */
  function copyName(name, names) {
    const taken = new Set(names || []);
    for (let i = 2; ; i++) { const n = `${String(name).slice(0, NAME_MAX - 5)} (${i})`; if (!taken.has(n)) return n; }
  }
  /** a name the user typed: trimmed, 1–40 characters, not taken (except by `self`) → {name} | {error} */
  function checkName(name, names, self) {
    const n = String(name || '').trim();
    if (!n) return { error: '名稱不能是空的' };
    if (n.length > NAME_MAX) return { error: `名稱最多 ${NAME_MAX} 字` };
    if (n === '原稿排版') return { error: '「原稿排版」是保留的名稱' };
    if ((names || []).some(x => x === n && x !== self)) return { error: `已經有叫「${n}」的排版方案` };
    return { name: n };
  }

  /* ---------------- rows: what the user sees, as global measure numbers ----------------
     rows (from render: pages.layout.rows / pages.rows) = [{g (first measure's number), n, r (planned row), sub (a piece of
     a planned row the engraver had to split), fixed (the start of a line that cannot join the one before it)}]. Editing
     works on the rows as drawn: adoptRows turns them into starts (sorted measure numbers) + page breaks (row indices). */
  function adoptRows(rows, pageBreaks) {
    const starts = [], pb = [], fixed = new Set(), why = new Map();
    const want = new Set(pageBreaks || []);
    (rows || []).forEach(row => {
      if (!(row.g > 0) || starts.includes(row.g)) return;
      starts.push(row.g);
      if (row.fixed) { fixed.add(row.g); if (row.why) why.set(row.g, row.why); }
      if (!row.sub && want.has(row.r) && starts.length > 1) pb.push(starts.length - 1);
    });
    const order = starts.map((g, i) => ({ g, i })).sort((a, b) => a.g - b.g);
    const back = new Map(order.map((o, k) => [o.i, k]));
    return { starts: order.map(o => o.g), pb: pb.map(i => back.get(i)).filter(i => i > 0).sort((a, b) => a - b), fixed, why };
  }
  const FIXED_WHY = '這兩行不能接在同一行（和弦歌詞、說明文字、>>、第二聲部／TAB／鋼琴譜或翻譯行會自己佔一行）';
  /** why a row cannot join the one above (render.js joinFlow reasons, row.why) */
  const FIXED_TEXT = {
    chordlyric: '和弦歌詞行自己佔一行，前後的行不能和它接在一起',
    text: '說明文字自己佔一行，前後的行不能和它接在一起',
    ref: '段落引用（>>）自己佔一行，前後的行不能和它接在一起',
    staves: '有第二聲部／TAB／鋼琴譜的行自己佔一行，不能和別的行接在一起',
    rows: '這個視圖裡，歌詞段數不同的兩行不能接在同一行（五線譜、簡譜可以）',
    section: '這個視圖不跨段落接行（五線譜、簡譜才會把段落接在一起）',
    wt: '上一行有翻譯（wt:），翻譯畫在它正下方，所以下一行要另起',
    overflow: '上一行的歌詞比音符多（紅字畫在行尾），所以下一行要另起；先修好歌詞',
  };
  function fixedWhy(s, g) { const k = s.why && s.why.get(g); return (k && FIXED_TEXT[k]) || FIXED_WHY; }
  /* ---------- 純享 左右兩欄: the score as columns, two per screen ---------- */
  /** units (heights, never cut inside) → greedy columns no taller than cap: [[a, b), …]; a unit taller than cap gets its own */
  function greedyColumns(hs, cap) {
    const cols = [];
    for (let a = 0; a < hs.length;) { let b = a + 1, h = hs[a]; while (b < hs.length && h + hs[b] <= cap + 0.01) h += hs[b++]; cols.push([a, b]); a = b; }
    return cols;
  }
  /** how to show units (px heights at scale 1) of width w on a screen, two columns side by side. box = {w, h}: one column's
   *  room. Fewest screens whose scale stays ≥ minShrink of the full-width scale (one screen = the whole song at once);
   *  the columns are as even as they get. → {scale, cols: [[a, b), …], spreads} */
  function spreadColumns(hs, w, box, o) {
    const max = Math.min((o && o.maxScale) || 1.8, box.w / w), minShrink = (o && o.minShrink) || 0.72;
    if (!hs.length) return { scale: max, cols: [], spreads: 1 };
    const total = hs.reduce((a, b) => a + b, 0), tallest = Math.max(...hs);
    for (let n = 1; ; n++) {
      let lo = Math.max(tallest, total / (2 * n)), hi = total;    // the lowest column height that needs at most 2n columns
      if (greedyColumns(hs, lo).length <= 2 * n) hi = lo;
      for (let i = 0; i < 40 && hi - lo > 0.25; i++) { const c = (lo + hi) / 2; if (greedyColumns(hs, c).length <= 2 * n) hi = c; else lo = c; }
      const scale = Math.min(max, box.h / hi);
      if (scale >= max * minShrink || 2 * n >= hs.length) return { scale, cols: greedyColumns(hs, hi), spreads: n };
    }
  }
  function rowEnd(starts, r, count) { return r + 1 < starts.length ? starts[r + 1] - 1 : count; }
  /** the operations of 排版 on {starts, pb, fixed, count}; each → {starts, pb, grown (row index that got longer) | null,
   *  message} or {error}. They never touch the text. pb = rows (indices) that start a new page. */
  const ops = {
    /** ⤴ pull the next row's first measure up into row r */
    pull(s, r) {
      const { starts, count, fixed } = s;
      if (r < 0 || r + 1 >= starts.length) return { error: '這是最後一行，沒有下一行可以拉上來' };
      const nx = starts[r + 1];
      if (fixed.has(nx)) return { error: fixedWhy(s, nx) };
      const e = rowEnd(starts, r + 1, count);
      if (e === nx) { // the next row had one measure: the rows merge
        const st = starts.filter((_, i) => i !== r + 1);
        return { starts: st, pb: shift(s.pb.filter(i => i !== r + 1), r + 1, -1), grown: r, message: `第 ${nx} 小節拉上來，下一行併進這一行` };
      }
      const st = starts.slice(); st[r + 1] = nx + 1;
      return { starts: st, pb: s.pb.slice(), grown: r, message: `第 ${nx} 小節拉到上一行` };
    },
    /** ⤵ push row r's last measure down: into the next row, or (when the next row cannot take it) a new row */
    push(s, r) {
      const { starts, count, fixed } = s;
      if (r < 0 || r >= starts.length) return { error: '找不到這一行' };
      const a = starts[r], e = rowEnd(starts, r, count);
      if (e === a) return { error: '這一行只有一小節，不能再推' };
      const st = starts.slice();
      if (r + 1 < starts.length && !fixed.has(starts[r + 1])) { st[r + 1] = e; return { starts: st, pb: s.pb.slice(), grown: r + 1, message: `第 ${e} 小節推到下一行` }; }
      st.splice(r + 1, 0, e);
      return { starts: st, pb: shift(s.pb, r + 1, +1), grown: null, message: `第 ${e} 小節推到新的一行` };
    },
    /** ⤒ join row r into the row above */
    join(s, r) {
      const { starts, fixed } = s;
      if (r <= 0 || r >= starts.length) return { error: '這是第一行，上面沒有可以併的行' };
      if (fixed.has(starts[r])) return { error: fixedWhy(s, starts[r]) };
      return { starts: starts.filter((_, i) => i !== r), pb: shift(s.pb.filter(i => i !== r), r, -1), grown: r - 1, message: '這一行併到上一行' };
    },
    /** ✂ a new row starts at measure g */
    split(s, g) {
      const { starts, count } = s;
      if (!(g >= 1 && g <= count)) return { error: '找不到這一小節' };
      if (starts.includes(g)) return { error: '這一小節已經是行首' };
      const st = starts.concat([g]).sort((a, b) => a - b), at = st.indexOf(g);
      return { starts: st, pb: shift(s.pb, at, +1), grown: null, message: `從第 ${g} 小節換行` };
    },
    /** 從這裡換頁 (toggle): row r starts a new page */
    pageBreak(s, r) {
      if (r <= 0 || r >= s.starts.length) return { error: '第一行本來就在頁首' };
      const on = !s.pb.includes(r);
      return { starts: s.starts.slice(), pb: on ? s.pb.concat([r]).sort((a, b) => a - b) : s.pb.filter(i => i !== r), grown: null, message: on ? '從這一行開始換頁' : '取消這一行的換頁' };
    },
  };
  /** row indices ≥ at move by d (a row was inserted / removed at `at`) */
  function shift(pb, at, d) { return pb.map(i => (i >= at ? i + d : i)).filter(i => i > 0); }
  /** a preset with the result of an op: breaks = the row starts (measure 1 included), page_breaks */
  function withRows(p, res) { return Object.assign({}, p, { breaks: res.starts.slice(), page_breaks: res.pb.slice() }); }

  /** undo / redo of the score tools (edit.js): entries {kind: 'text' | 'layout', before, after, …}. An entry may only be
   *  undone while the current state is still its `after` (redo: its `before`) — `matches(entry, which)` says so; a
   *  new edit clears the redo list. */
  function history(limit) {
    limit = limit || 100;
    let done = [], undone = [];
    return {
      push(e) { done.push(e); if (done.length > limit) done.shift(); undone = []; },
      top() { return done[done.length - 1] || null; },
      topRedo() { return undone[undone.length - 1] || null; },
      undo() { const t = done.pop(); if (t) undone.push(t); return t || null; },
      redo() { const t = undone.pop(); if (t) done.push(t); return t || null; },
      clear() { done = []; undone = []; },
      clearRedo() { undone = []; },
      get size() { return done.length; },
      get redoSize() { return undone.length; },
    };
  }
  /** the layouts state as a comparable string (undo checks that nothing changed in between) */
  function snapshot(state, active) { return JSON.stringify({ l: (state && state.layouts) || [], a: active == null ? null : active }); }

  /** layouts.json-shaped state: {version, layouts: [...]} (active_layout is kept beside it) */
  function emptyState() { return { version: VERSION, layouts: [] }; }
  function find(state, name) { return name == null ? null : ((state && state.layouts) || []).find(l => l.name === name) || null; }

  global.MstLayouts = { spreadColumns, greedyColumns, VERSION, NAME_MAX, sha256, measureIndex, normalize, clampToSong, isStale, uniqueName, copyName, checkName, adoptRows, ops, withRows, emptyState, find, history, snapshot, FIXED_WHY, FIXED_TEXT, fixedWhy, _: { utf8Bytes, shift, rowEnd } };
})(typeof window !== 'undefined' ? window : globalThis);
