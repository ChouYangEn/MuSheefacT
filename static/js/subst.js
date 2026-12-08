/* MuSheefect — chord substitution ("更好聽的和弦") and passing-chord (bass walk) suggestions.
   Rules come from data/subst_rules.json (passing, alternatives) and data/progressions.json via MstSubst.load(). */
(function (global) {
  'use strict';
  const T = global.MstTheory, P = global.MstParser;
  const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];

  function family(q) {
    q = T.normalizeQuality ? T.normalizeQuality(q || '') : (q || '');
    if (/^(dim|m7b5|dim7)/.test(q)) return 'dim';
    if (/^m(?!aj)/.test(q)) return 'minor';
    if (/^(7|9|11|13|7sus4|9sus4|7b9|7#9|7#5)$/.test(q)) return 'dom';
    return 'major';
  }
  function degOf(pc, key) {
    const iv = T.mod(pc - key.relMajor.pc, 12);
    const i = MAJOR_STEPS.indexOf(iv);
    return i >= 0 ? i + 1 : 0;
  }
  function degPc(deg, key, acc) { return T.mod(key.relMajor.pc + MAJOR_STEPS[deg - 1] + (acc === '#' ? 1 : acc === 'b' ? -1 : 0), 12); }
  function nameOf(pc, key) { return T.pcToName(pc, key.useFlats); }
  function rootName(parsed) { return parsed.root + (parsed.acc || ''); }
  function bassOf(parsed, interval, key) { return nameOf(T.mod(parsed.pc + interval, 12), key); }

  /* ---------------- data ---------------- */
  let PASS = [], ALT_RULES = [];
  const PROGRESSIONS = [];
  function load(substRules, progressions) {
    PASS = ((substRules && substRules.passing) || []).slice();
    ALT_RULES = ((substRules && substRules.alternatives) || []).slice();
    PROGRESSIONS.length = 0;
    (((progressions && progressions.progressions) || [])).forEach(p => PROGRESSIONS.push(Object.assign({}, p)));
    return api;
  }

  /* Data-driven alternatives (data/subst_rules.json "alternatives"); shape documented in docs/notes/frontend.md:
     [{ when: {slash?, family?, q?: [..], deg?: n|[..]}, add: [{name: '{r}add9', why, if?: {...}}], stop?: true }]
     Placeholders: {r} root as written, {q} normalised quality, {bass} written bass, {d1}..{d7} scale-degree names. First matching rule wins. */
  function condOk(c, ctx) {
    if (!c) return true;
    if (c.slash != null && !!c.slash !== ctx.slash) return false;
    if (c.family != null && [].concat(c.family).indexOf(ctx.fam) < 0) return false;
    const qs = c.q != null ? c.q : c.quality;
    if (qs != null && [].concat(qs).indexOf(ctx.q) < 0) return false;
    if (c.deg != null && [].concat(c.deg).indexOf(ctx.deg) < 0) return false;
    if (c.not_deg != null && [].concat(c.not_deg).indexOf(ctx.deg) >= 0) return false;
    return true;
  }
  function fill(tpl, ctx) {
    return String(tpl).replace(/\{(r|root|q|bass|d([1-7]))\}/g, (m, k, d) => {
      if (k === 'r' || k === 'root') return ctx.r;
      if (k === 'q') return ctx.q;
      if (k === 'bass') return ctx.bass || '';
      return nameOf(degPc(+d, ctx.key), ctx.key);
    });
  }
  function alternativesFromRules(parsed, key) {
    if (!parsed || parsed.nc || parsed.unparsed || !parsed.root) return [];
    const q = T.normalizeQuality(parsed.quality || '');
    const ctx = { r: rootName(parsed), q, fam: family(q), deg: degOf(parsed.pc, key), slash: !!parsed.bass, bass: parsed.bass || '', key };
    const out = [];
    const add = (name, why) => { if (name && name !== T.chordToString(parsed) && !out.some(o => o.name === name)) out.push({ name, why: why || '' }); };
    for (const rule of ALT_RULES) {
      if (!condOk(rule.when || rule.match, ctx)) continue;
      (rule.add || rule.alts || rule.suggest || []).forEach(it => { if (condOk(it.if, ctx)) add(fill(it.name || it.chord || it.to, ctx), it.why); });
      if (rule.stop !== false) break;
    }
    return out;
  }

  /** alternatives for one chord in the song's key: data rules when present, else the built-in port */
  function alternatives(parsed, key) {
    if (ALT_RULES.length) return alternativesFromRules(parsed, key);
    return alternativesBuiltin(parsed, key);
  }
  /** port of the reference subst.js alternatives() — fallback while data/subst_rules.json has no "alternatives" */
  function alternativesBuiltin(parsed, key) {
    if (!parsed || parsed.nc || parsed.unparsed || !parsed.root) return [];
    const r = rootName(parsed), q = T.normalizeQuality(parsed.quality || ''), fam = family(q);
    const deg = degOf(parsed.pc, key);
    const out = [];
    const add = (name, why) => { if (name !== T.chordToString(parsed) && !out.some(o => o.name === name)) out.push({ name, why }); };
    const slash = (chordName, bassPc) => chordName + '/' + nameOf(bassPc, key);
    if (parsed.bass) {
      // slash chord: offer the plain chord and a 7th colouring
      add(r + q, '拿掉低音，回到基本和弦');
      if (fam === 'major' && q === '') add(r + 'maj7/' + parsed.bass, '加大七度，更柔');
      return out;
    }
    if (fam === 'major' && (q === '' || q === 'add9' || q === 'maj7' || q === 'sus2' || q === '6')) {
      if (deg === 1) {
        add(r + 'add9', '更開闊、現代（主和弦最常用的美化）');
        add(r + 'maj7', '柔和、帶爵士味');
        add(r + 'sus2', '空靈、懸浮');
        add(slash(r, degPc(3, key)), '低音在三音，之後接 IV 或 ii 很順');
        add(slash(r, degPc(5, key)), '低音在五音，當作過門');
      } else if (deg === 4) {
        add(r + 'maj7', 'IV 最常用的美化，柔而亮');
        add(r + 'add9', '更開闊');
        add(r + 'm', '借用小調（IV→iv），解決回主和弦時特別動人');
        add(r + '6', '復古、溫暖');
        add(nameOf(degPc(2, key), key) + 'm7', '同功能替代（IV→ii7），低音往下走');
      } else if (deg === 5) {
        add(r + 'sus4', '先懸念再解決：Vsus4 → V');
        add(r + '7', '更想回到主和弦（屬七）');
        add(r + '9', '爵士、R&B 味');
        add(slash(r, degPc(7, key)), '低音在三音（如 G/B），往 I 或 vi 走最順');
        add(nameOf(degPc(1, key), key) + '/' + nameOf(degPc(5, key), key), '同低音的主和弦第二轉位（I/5），常在 V 之前');
      } else {
        add(r + 'add9', '更開闊'); add(r + 'maj7', '更柔'); add(r + 'sus2', '空靈');
      }
    } else if (fam === 'minor' && (q === 'm' || q === 'm7' || q === 'm9' || q === 'madd9' || q === 'm11')) {
      if (deg === 6) {
        add(r + 'm7', '更柔');
        add(r + 'm9', '更濃、現代');
        add(r + 'madd9', '明亮一點的小和弦');
        add(nameOf(degPc(4, key), key) + 'maj7', '同功能替代（vi→IVmaj7）');
        add(slash(r + 'm', degPc(5, key)), '低音在五音（vi/5），接 IV 很順');
      } else if (deg === 2) {
        add(r + 'm7', '更柔');
        add(r + 'm9', '更濃');
        add(r + 'm11', '現代敬拜常用的開放聲響');
        add(nameOf(degPc(4, key), key), '同功能替代（ii→IV）');
      } else if (deg === 3) {
        add(r + 'm7', '更柔');
        add(nameOf(degPc(1, key), key) + '/' + nameOf(degPc(3, key), key), '同功能、低音不變（iii→I/3），更明亮');
      } else {
        add(r + 'm7', '更柔'); add(r + 'm9', '更濃');
      }
    } else if (fam === 'dom') {
      add(r + '9', '爵士味'); add(r + '13', '更豐富'); add(r + '7sus4', '先懸念再解決');
      if (deg === 5) add(r + 'sus4', '去掉七音的懸念版');
    } else if (q === 'sus4' || q === '7sus4') {
      add(r, '解決回大三和弦（sus4 → 大）'); add(r + '7', '解決到屬七');
    } else if (fam === 'dim') {
      if (q === 'dim') add(r + 'm7b5', '半減七，比減三和弦柔和');
    }
    return out;
  }

  /* passing-chord rules (PASS) come from data/subst_rules.json "passing": {f:[deg,family], t:[deg,family], ins:{deg,q,bass?,acc?}, why} */
  function insName(ins, key) {
    const root = nameOf(degPc(ins.deg, key, ins.acc), key);
    return root + ins.q + (ins.bass ? '/' + nameOf(degPc(ins.bass, key), key) : '');
  }

  /** every chord occurrence in song order, with where it lives in the text */
  function occurrences(song) {
    const occ = [];
    song.sections.forEach((sec, si) => sec.lines.forEach((line, li) => {
      if (line.type === 'melody') {
        let k = 0;
        line.measures.forEach((m, mi) => m.chords.forEach(c => { occ.push({ name: c.name, parsed: c.parsed, line, src: line.src, kind: 'melody', k: k++, mi, atEnd: c.atEnd }); }));
      } else if (line.type === 'chordlyric') {
        let k = 0;
        line.segments.forEach((sg, gi) => { if (sg.chord) occ.push({ name: sg.chord, parsed: T.parseChord(sg.chord), line, src: line.src, kind: 'chordlyric', k: k++, gi, text: sg.text }); });
      }
    }));
    return occ;
  }

  function suggestions(song) {
    const key = song.key;
    const occ = occurrences(song);
    const byName = new Map();
    occ.forEach(o => { if (!byName.has(o.name)) byName.set(o.name, { name: o.name, parsed: o.parsed, count: 0, alts: alternatives(o.parsed, key) }); byName.get(o.name).count++; });
    const chords = Array.from(byName.values());
    // passing chords
    const groups = new Map();
    for (let i = 0; i + 1 < occ.length; i++) {
      const a = occ[i], b = occ[i + 1];
      if (!a.parsed || !b.parsed || a.parsed.nc || b.parsed.nc || a.parsed.bass || b.parsed.bass || a.name === b.name) continue;
      const da = degOf(a.parsed.pc, key), db = degOf(b.parsed.pc, key);
      const fa = family(a.parsed.quality), fb = family(b.parsed.quality);
      PASS.forEach(rule => {
        if (rule.f[0] !== da || rule.f[1] !== (fa === 'dom' ? 'major' : fa) || rule.t[0] !== db || rule.t[1] !== (fb === 'dom' ? 'major' : fb)) return;
        const ins = insName(rule.ins, key);
        if (ins === a.name || ins === b.name) return;
        const gk = a.name + '>' + b.name + '>' + ins;
        if (!groups.has(gk)) groups.set(gk, { from: a.name, to: b.name, insert: ins, why: rule.why, pairs: [] });
        groups.get(gk).pairs.push([a, b]);
      });
    }
    return { chords, passing: Array.from(groups.values()), key };
  }

  /* ---------------- text edits ---------------- */
  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); }
  function isContentLine(l) { return !/^\s*(#|[a-zA-Z][\w-]*\s*:)/.test(l) || /^\s*(v[2-9]|rh|lh|bass)\s*:/.test(l); }
  /** replace [from] → [to] in chord tokens; all=false → first only */
  function replaceChord(text, from, to, all) {
    const lines = text.split('\n');
    const re = new RegExp('\\[\\s*' + esc(from) + '\\s*\\]', 'g');
    let n = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!isContentLine(lines[i])) continue;
      if (/^\s*(w\d*|wt|v[2-9]w)\s*:/.test(lines[i])) continue;
      lines[i] = lines[i].replace(re, () => { if (!all && n) return '[' + from + ']'; n++; return '[' + to + ']'; });
      if (!all && n) break;
    }
    return { text: lines.join('\n'), n };
  }

  /** melody-line tokens with char positions */
  function scanMelody(s) {
    const toks = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '[') { const j = s.indexOf(']', i); if (j < 0) break; toks.push({ t: 'chord', v: s.slice(i + 1, j).trim(), a: i, b: j + 1 }); i = j + 1; continue; }
      if (ch === '<') { const j = s.indexOf('>', i); if (j < 0) break; toks.push({ t: 'dir', a: i, b: j + 1 }); i = j + 1; continue; }
      if (ch === '(' || ch === ')' || ch === '}') { toks.push({ t: ch, a: i, b: i + 1 }); i++; continue; }
      if (ch === '{') { const m = /^\{\s*(\d+)(?::(\d+))?/.exec(s.slice(i)); if (m) { toks.push({ t: '{', a: i, b: i + m[0].length }); i += m[0].length; continue; } i++; continue; }
      if (ch === '|' || ch === ':') { const m = /^(:\|:|:\||\|:|\|\||\|\]|\|)/.exec(s.slice(i)); if (m) { toks.push({ t: 'bar', a: i, b: i + m[1].length }); i += m[1].length; continue; } }
      let j = i; while (j < s.length && !/[\s\[\]<>(){}|]/.test(s[j])) j++; if (j === i) j = i + 1;
      toks.push({ t: 'raw', v: s.slice(i, j), a: i, b: j }); i = j;
    }
    return toks;
  }
  const isNoteTok = v => /^[#b]?[0-7]|^-|^\/|^x/i.test(v);
  const isRestTok = v => /^0/.test(v);
  /** the parser's line.src is a 0-based row index */
  function melodyRow(lines, src) { return lines[src]; }

  /** insert [ins] between the chords of one occurrence pair; returns true when done */
  function insertPassing(lines, a, b, ins) {
    if (a.kind === 'chordlyric') {
      const row = lines[a.src]; if (row == null) return false;
      // k-th [chord] in this row → its following text up to the next [ or end
      const re = /\[[^\]]*\]/g; let m, k = 0, pos = -1, end = row.length;
      while ((m = re.exec(row))) { if (k === a.k) { pos = m.index + m[0].length; const nx = re.exec(row); end = nx ? nx.index : row.length; break; } k++; }
      if (pos < 0) return false;
      const seg = row.slice(pos, end);
      const chars = Array.from(seg.replace(/\s+$/, ''));
      if (chars.length < 2) return false;
      const cut = pos + chars.slice(0, Math.ceil(chars.length / 2)).join('').length;
      lines[a.src] = row.slice(0, cut) + '[' + ins + ']' + row.slice(cut);
      return true;
    }
    // melody line: put the passing chord half-way through chord a's span (on a note boundary)
    const row = melodyRow(lines, a.src); if (row == null) return false;
    const toks = scanMelody(row.replace(/#.*$/, (c) => ' '.repeat(c.length)));
    const chordToks = toks.filter(t => t.t === 'chord');
    const ca = chordToks[a.k]; if (!ca) return false;
    const cb = b.src === a.src ? chordToks[b.k] : null;
    const idxA = toks.indexOf(ca);
    let mStart = 0; for (let i = idxA - 1; i >= 0; i--) if (toks[i].t === 'bar') { mStart = i + 1; break; }
    let mEnd = toks.length; for (let i = idxA + 1; i < toks.length; i++) if (toks[i].t === 'bar') { mEnd = i; break; }
    // ticks of each note token in the measure (quarter = 48; _ halves; . ×1.5; - adds a quarter to the previous note)
    const notes = []; let tick = 0;
    for (let i = mStart; i < mEnd; i++) {
      const t = toks[i]; if (t.t !== 'raw' || !isNoteTok(t.v)) continue;
      if (/^-/.test(t.v)) { notes.push({ t, tick, ticks: 48, ext: true }); tick += 48; continue; }
      const us = (t.v.match(/_/g) || []).length, dots = (t.v.match(/\./g) || []).length;
      let d = 48 / Math.pow(2, us); if (dots) d *= 1.5;
      notes.push({ t, tick, ticks: d }); tick += d;
    }
    const after = notes.filter(n => n.t.a > ca.b);
    if (!after.length) return false;
    const aTick = after[0].tick;
    const endTick = cb && cb.a < toks[mEnd - 1].b + 1 && cb.a > ca.b ? (notes.find(n => n.t.a > cb.a) || { tick }).tick : tick;
    if (endTick - aTick < 72) return false;
    const mid = aTick + (endTick - aTick) / 2;
    let cands = after.filter(n => n.tick >= mid - 1 && n.tick < endTick && n.tick > aTick);
    if (!cands.length) return false;
    let target = cands.find(n => !isRestTok(n.t.v)) || cands[0];
    lines[a.src] = row.slice(0, target.t.a) + '[' + ins + '] ' + row.slice(target.t.a);
    return true;
  }
  function applyPassing(text, group) {
    const lines = text.split('\n');
    let n = 0;
    // apply from the end so earlier char positions stay valid
    const pairs = group.pairs.slice().sort((p, q) => (q[0].src - p[0].src) || (q[0].k - p[0].k));
    pairs.forEach(([a, b]) => { if (insertPassing(lines, a, b, group.insert)) n++; });
    return { text: lines.join('\n'), n };
  }

  /* ---------------- whole-progression experiments ---------------- */
  /** '1 5/7 6m 4' in the song's relative major → ['C','G/B','Am','F'] */
  function progressionChords(key, spec) {
    return spec.trim().split(/\s+/).filter(Boolean).map(tok => {
      const m = /^([#b]?)([1-7])([^\/]*)(?:\/([#b]?)([1-7]))?$/.exec(tok);
      if (!m) return tok; // already a chord name
      const root = nameOf(degPc(+m[2], key, m[1]), key);
      const bass = m[5] ? '/' + nameOf(degPc(+m[5], key, m[4]), key) : '';
      return root + (m[3] || '') + bass;
    });
  }
  /** chord occurrences of one section, in order (melody chords and chord-lyric segments), with text positions */
  function sectionChords(song, si) {
    const sec = song.sections[si]; if (!sec) return [];
    const out = [];
    sec.lines.forEach(line => {
      if (line.type === 'melody') line.measures.forEach(m => m.chords.forEach(c => out.push({ ref: c, name: c.name, parsed: c.parsed, src: c.src ? { ln: c.src.ln, a: c.src.a, b: c.src.b } : null })));
      else if (line.type === 'chordlyric') line.segments.forEach(seg => { if (seg.chord) out.push({ ref: seg, name: seg.chord, parsed: T.parseChord(seg.chord), src: seg.src ? { ln: line.src, a: seg.src.a, b: seg.src.b } : null }); });
    });
    return out;
  }
  /** map occurrences onto a chord list cyclically → [{occ, name}] ; repeated same chord in a row keeps the same new chord */
  function planProgression(occs, names) {
    if (!names.length) return occs.map(o => ({ occ: o, name: o.name }));
    const plan = []; let i = 0, prev = null;
    occs.forEach(o => {
      if (prev && prev.name === o.name) { plan.push({ occ: o, name: plan[plan.length - 1].name }); return; }
      plan.push({ occ: o, name: names[i % names.length] }); i++; prev = o;
    });
    return plan;
  }
  function applyPlan(text, plan) {
    const lines = text.split('\n');
    plan.filter(p => p.occ.src && p.name !== p.occ.name).sort((x, y) => (y.occ.src.ln - x.occ.src.ln) || (y.occ.src.a - x.occ.src.a)).forEach(p => {
      const l = lines[p.occ.src.ln]; lines[p.occ.src.ln] = l.slice(0, p.occ.src.a) + '[' + p.name + ']' + l.slice(p.occ.src.b);
    });
    return lines.join('\n');
  }

  const api = { load, suggestions, alternatives, alternativesBuiltin, alternativesFromRules, replaceChord, applyPassing, family, degOf, PROGRESSIONS, progressionChords, sectionChords, planProgression, applyPlan, get PASS() { return PASS; }, get ALT_RULES() { return ALT_RULES; } };
  global.MstSubst = api;
})(typeof window !== 'undefined' ? window : globalThis);
