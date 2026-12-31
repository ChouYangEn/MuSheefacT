/* MuSheefacT renderers: staff (VexFlow), jianpu, chord chart (+ registry for chart/arp/piano/tab/bass views). Output: A4 SVG pages.
   v2: per-section @key/@time, articulations, grace notes, stacked notes, optional chords, dynamics, >> refs, wt: lines. */
(function (global) {
  'use strict';
  const T = global.MstTheory, S = global.MstSvg, C = global.MstChords;
  const Q = 48;
  const PAGE = { w: 794, h: 1123, mx: 46, mt: 44, mb: 44 };
  const CONTENT_W = PAGE.w - PAGE.mx * 2;

  /* ------------------------------------------------------------------ */
  /* shared helpers                                                       */
  function displayCtx(song, opts, sec) {
    // an @key section is written relative to its own key; the display transposition (opts.key) shifts it by the same amount
    const secKey = sec && sec.key ? sec.key : null;
    const fromKey = secKey || song.key;
    const toKey = opts.key ? (secKey ? T.transposeKey(secKey, T.keyDistance(song.key, T.parseKey(opts.key))) : T.parseKey(opts.key)) : fromKey;
    const semis = T.keyDistance(fromKey, toKey);
    const capo = opts.capo || 0;
    const raise = !!capo; // the one capo rule: written chords/notes stay (what you press), the sound goes up by the capo
    const shapeKey = capo && !raise ? T.transposeKey(toKey, -capo) : toKey;
    const soundKey = raise ? T.transposeKey(toKey, capo) : toKey;
    // jianpu digit basis: 'movable' 首調 (relative to the displayed key, digits as written) | 'fixedC' 固定調 1=C | 'fixedOrig' 1=原調
    const jianpuDo = opts.jianpuDo === 'fixedC' || opts.jianpuDo === 'fixedOrig' ? opts.jianpuDo : 'movable';
    const jpRef = jianpuDo === 'fixedC' ? T.parseKey('C') : jianpuDo === 'fixedOrig' ? (fromKey || null) : null;
    return {
      fromKey, toKey, semis, capo, shapeKey, raise, soundKey, jianpuDo, jpRef,
      /** digits to draw for a jianpu note: written degree (首調), or its sounding pitch re-expressed relative to jpRef */
      jpNote(n) {
        if (!jpRef || n.kind !== 'note') return n;
        const p = T.degreeToPitch(soundKey, n.degree, n.acc, n.oct);
        return T.pitchToDegree(jpRef, p, soundKey.useFlats);
      },
      chordStyle: opts.chordStyle || 'name',
      tieReach: opts.tieReach != null ? opts.tieReach : 9, // px a tie reaches into each notehead (config render.tie_reach)
      label(parsed) {
        if (!parsed) return '';
        let txt;
        if (parsed.nc || parsed.unparsed) txt = parsed.raw;
        else {
          let c = semis ? T.transposeChord(parsed, semis, toKey, fromKey) : parsed;
          if (this.chordStyle === 'roman' || this.chordStyle === 'nashville') txt = T.chordToNumeral(c, toKey, this.chordStyle);
          else { if (capo && !raise) c = T.transposeChord(c, -capo, shapeKey, toKey); txt = T.prettyChordName(T.chordToString(c)); }
        }
        return parsed.optional ? '(' + txt + ')' : txt; // [(G)] optional chord
      },
      labelRaw(parsed) { // ASCII name for voicing lookup
        if (!parsed || parsed.nc || parsed.unparsed) return parsed ? parsed.raw : '';
        let c = semis ? T.transposeChord(parsed, semis, toKey, fromKey) : parsed;
        if (capo && !raise) c = T.transposeChord(c, -capo, shapeKey, toKey);
        return T.chordToString(c);
      },
    };
  }

  /** key signature of a displayed key: sharps > 0, flats < 0 */
  const sigOf = key => T.KEY_SIG_SHARPS[key.relMajor.tonic] || 0;
  /** symbols drawn where the key changes inside a row: the new signature plus the naturals that cancel the old one (0 = same signature) */
  function keyChangeSigns(from, to) {
    const a = sigOf(from), b = sigOf(to);
    if (a === b) return 0;
    return Math.abs(b) + (a * b < 0 ? Math.abs(a) : Math.max(0, Math.abs(a) - Math.abs(b)));
  }
  /** px a staff measure needs before its notes: the row's first measure clef + key (+ time); a later one only a key change.
   *  dcOf(m) = the display context of the measure's section (排版方案 / 縮成一頁 rows may run across an @key section) */
  function staffHeadPx(measures, i, dcOf, songStart, k) {
    const key = dcOf(measures[i]).toKey;
    if (i === 0) return Math.round((62 + (songStart ? 24 : 0) + Math.abs(sigOf(key)) * 9) * k);
    const n = keyChangeSigns(dcOf(measures[i - 1]).toKey, key);
    return n ? Math.round((16 + n * 10) * k) : 0;
  }
  const vfKeyName = key => (key.mode === 'minor' ? key.name : key.tonic);
  /** lyric rows of a measure (its own .mst line's verses) / of a row (the most any of its lines has) */
  const measureVerses = (m, line) => Math.max(1, ((m && m._srcLine) || line).lyrics.length);
  const rowVerses = (measures, line) => measures.reduce((a, m) => Math.max(a, measureVerses(m, line)), 1);

  let curStaffK = 0.85; // engraving scale of the current render (staff / piano views)
  const lyricPxFor = k => (k >= 0.85 ? 14 : k >= 0.78 ? 13 : k >= 0.72 ? 12 : 11.5);
  function slotWidth(n, view) {
    const h = n.head;
    let w = h >= 192 ? 40 : h >= 96 ? 32 : h >= 72 ? 30 : h >= 48 ? 26 : h >= 36 ? 22 : h >= 24 ? 18 : h >= 18 ? 16 : h >= 12 ? 14 : 11;
    if (n.kind === 'rest') w = Math.max(14, w - 4);
    if (view === 'staff') w = Math.round(w * curStaffK / 0.85);
    let lyricW = 0;
    const lpx = view === 'staff' ? lyricPxFor(curStaffK) : 14;
    if (n.lyric) for (const l of n.lyric) if (l && l.text) lyricW = Math.max(lyricW, S.measure(l.text, lpx, S.FONT_SANS) + 3);
    w = Math.max(w, lyricW);
    const ext = n.ext || 0;
    const extW = view === 'jianpu' ? 20 : 14;
    // hard minimum: the engraver cannot pack a note tighter than its lyric (or ~80% of its natural slot)
    const min = Math.max(lyricW - 1, view === 'staff' ? 11 * curStaffK / 0.85 : 11) + ext * extW * 0.4;
    return { head: w, ext: ext * extW, total: w + ext * extW, min };
  }

  /** room for the second voice: a main note must be at least as wide as the v2 notes it covers */
  function applyV2Needs(line, measures) {
    const v2 = line.v2 && line.v2.measures && line.v2.measures.length ? line.v2 : null;
    measures.forEach(m => {
      const k = line.measures.indexOf(m);
      const vm = v2 && v2.measures[k];
      m.notes.forEach(n => {
        n._v2need = 0;
        if (!vm) return;
        let need = 0;
        vm.notes.forEach(vn => {
          if (vn.tick >= n.tick && vn.tick < n.tick + n.ticks && vn.kind !== 'rest') {
            let w = 16;
            if (vn.lyric && vn.lyric[0] && vn.lyric[0].text) w = Math.max(w, S.measure(vn.lyric[0].text, 13, S.FONT_SANS) + 4);
            need += w + (vn.ext || 0) * 16;
          }
        });
        n._v2need = need ? need + 6 : 0;
      });
    });
  }

  /** compute measure widths for a line; returns {widths:[], total, scale} fitting into availW (after fixed extras) */
  function measureWidths(line, availW, view, extras, hardMins) {
    const mins = [];
    const ws = line.measures.map((m, i) => {
      let w = 10;
      m.notes.forEach(n => { n._slot = slotWidth(n, view); const need = Math.max(n._v2need || 0, n._patNeed || 0); if (need > n._slot.total) n._slot.total = need; w += n._slot.total; });
      // chords need room; they set a hard minimum so a chord-heavy measure never gets squeezed
      let chordW = 0;
      m.chords.forEach(c => { chordW += S.measure(c._label || c.name, 13, S.FONT_CHORD, 'bold') + 8; });
      const extra = (extras && extras[i] ? extras[i] : 0) + (m.volta ? 6 : 0);
      const noteMin = 10 + m.notes.reduce((a, n) => a + Math.max(n._slot.min, n._v2need ? n._v2need * 0.9 : 0, n._patNeed ? n._patNeed * 0.8 : 0), 0);
      let min = Math.max(chordW + 10, 44, noteMin) + extra;
      if (hardMins && hardMins[i] > min) min = hardMins[i];
      mins.push(min);
      return Math.max(w + extra, min);
    });
    const natural = ws.reduce((a, b) => a + b, 0);
    const scale = availW / natural;
    const minSum = mins.reduce((a, b) => a + b, 0);
    const flex = ws.map((w, i) => w - mins[i]);
    const flexSum = flex.reduce((a, b) => a + b, 0) || 1;
    let widths, squeeze = 1;
    if (natural <= availW) widths = ws.map(w => w * scale);
    else if (minSum >= availW) { widths = mins.map(w => w * availW / minSum); squeeze = 0; }
    else {
      const room = availW - minSum;
      squeeze = room / flexSum;
      widths = ws.map((w, i) => mins[i] + flex[i] * room / flexSum);
    }
    return { widths, natural, scale, squeeze, mins, minSum };
  }

  /** split a line with too many measures into several systems (fit threshold) */
  /** 每行小節 (opts.perLine): runs of plain melody lines in one section are joined into one virtual line, then cut again
   *  every N measures ('fill': cut by width). Only lines without extra staves (tab / v2… / rh / lh) and with the same
   *  number of lyric rows are joined; notes keep their own n._line (set by prepass), so editing still hits the right text. */
  function plainMelody(line) {
    if (line.type !== 'melody' || line.standalone || !line.measures.length || line.tab || voiceList(line).length) return false;
    return !Object.keys(line).some(k => k !== 'measures' && line[k] && typeof line[k] === 'object' && Array.isArray(line[k].measures));
  }
  function joinSectionLines(lines) {
    const out = [];
    for (const line of lines) {
      const prev = out[out.length - 1];
      if (prev && plainMelody(line) && plainMelody(prev) && (prev.lyrics || []).length === (line.lyrics || []).length) {
        if (!prev._joined) out[out.length - 1] = Object.assign({}, prev, { measures: prev.measures.slice(), translations: (prev.translations || []).slice(), _joined: true });
        const j = out[out.length - 1];
        j.measures.push(...line.measures);
        if (line.translations && line.translations.length) {
          if (j.translations.length === line.translations.length) j.translations = j.translations.map((t, i) => Object.assign({}, t, { text: t.text + ' ' + line.translations[i].text }));
          else j.translations.push(...line.translations);
        }
        continue;
      }
      out.push(line);
    }
    return out;
  }
  /** at most n per chunk, sizes as even as possible (4 by 3 → 2+2, 8 by 3 → 3+3+2): no lonely stretched last measure */
  function chunkEven(list, n) {
    const k = Math.ceil(list.length / n), out = [];
    let i = 0;
    for (let c = 0; c < k; c++) { const size = Math.ceil((list.length - i) / (k - c)); out.push(list.slice(i, i + size)); i += size; }
    return out;
  }
  /** 縮成一頁 (opts.perLine 'onepage'): the song as one flow. Like joinSectionLines, but a run of plain melody lines may also
   *  continue across a section header (cross = true: the staff and jianpu views, which draw the label mid-system), also into
   *  an @key section (the new key signature is drawn at that measure) and between lines with a different number of lyric
   *  rows (the row gets the larger number). The other views (cross = false) keep lines with the same lyric rows. Not joined
   *  after a line with wt: (the translation is drawn right after it) or with lyrics beyond its last note (drawn in red
   *  after it). Chord-lyric, text, `>>` and melody lines with v2…/tab/rh/lh stay their own systems and end the flow;
   *  drum:/uke: lines (never drawn) are skipped. The .mst text is not touched: notes keep n._line.
   *  → { groups: [{sec, first, lines}], breaks: {reason: count} }; a joined line is a copy with _joined and
   *  _sectionStarts: [{mi, sec}] (index into its measures where a later section begins: its label goes above that measure).
   *  first = the section's label is still to be drawn at its first system (false when its first line joined the flow). */
  function joinFlow(song, cross) {
    const hasExtra = l => (l.lyrics || []).some(v => v.extra && v.extra.length);
    const kindOf = l => (l.type === 'chordlyric' || l.type === 'text' || l.type === 'ref' ? l.type : 'staves'); // staves: v2…/tab/rh/lh
    const groups = [], breaks = {};
    const why = r => { breaks[r] = (breaks[r] || 0) + 1; };
    const lineWhy = new Map(); // .mst row of a line that starts its own system → why it could not continue the one before
    let flow = null;      // the open run: {g, idx, sec} (a plain melody line at groups[…].lines[idx])
    let stop = null;      // why the previous line ended the flow (its kind, wt, overflow)
    for (const sec of song.sections) {
      const g = { sec, first: true, lines: [] };
      groups.push(g);
      for (const line of sec.lines) {
        if (line.type === 'raw') continue;
        const plain = plainMelody(line);
        const endsRun = plain && ((line.translations && line.translations.length) ? 'wt' : hasExtra(line) ? 'overflow' : null);
        if (flow && plain) {
          const head = flow.g.lines[flow.idx];
          const reason = cross ? null : (head.lyrics || []).length !== (line.lyrics || []).length ? 'rows' : flow.sec !== sec ? 'section' : null;
          if (!reason) {
            let j = head;
            if (!j._joined) { j = Object.assign({}, head, { measures: head.measures.slice(), _joined: true, _sectionStarts: [] }); flow.g.lines[flow.idx] = j; }
            if (!j._sectionStarts) j._sectionStarts = [];
            if (flow.sec !== sec && g.first) { j._sectionStarts.push({ mi: j.measures.length, sec }); g.first = false; }
            j.measures.push(...line.measures);
            j.lyrics = line.lyrics;               // the run's last line: its overflow (if any) is drawn at the run's end
            j.translations = line.translations || [];
            flow.sec = sec;
            if (endsRun) { flow = null; why(endsRun); stop = endsRun; }
            continue;
          }
          why(reason);
          lineWhy.set(line.src, reason);
        } else lineWhy.set(line.src, !plain ? kindOf(line) : stop);
        if (!plain) why(kindOf(line)); else if (endsRun) why(endsRun); // each line that stops the flow, once
        g.lines.push(line);
        flow = plain && !endsRun ? { g, idx: g.lines.length - 1, sec } : null;
        stop = !plain ? kindOf(line) : endsRun;
      }
    }
    return { groups, breaks, why: lineWhy };
  }
  /** cut measures [0, n) into rows: fits(a, b) → measures a … b-1 fit one system. Longest rows first (greedy, fewest rows),
   *  then the same number of rows made as even as possible (no lonely stretched last measure) when every row still fits.
   *  A single measure always gets a row of its own. → [[a, b], …] */
  function cutRows(n, fits) {
    const rows = [];
    for (let a = 0; a < n;) { let b = a + 1; while (b < n && fits(a, b + 1)) b++; rows.push([a, b]); a = b; }
    if (rows.length < 2) return rows;
    // even sizes by count (as chunkEven) when they all fit
    const k = rows.length, even = [];
    for (let c = 0, i = 0; c < k; c++) { const size = Math.ceil((n - i) / (k - c)); even.push([i, i + size]); i += size; }
    if (even.every(([a, b]) => b - a <= 1 || fits(a, b))) return even;
    // otherwise move measures from the end of each row into the next one while the next is shorter and both fit
    for (let r = k - 1; r > 0; r--) {
      for (;;) {
        const [a0, b0] = rows[r - 1], [, b1] = rows[r];
        if (b0 - a0 <= (b1 - b0) + 1 || b0 - a0 <= 1) break;
        if (!fits(b0 - 1, b1)) break;
        rows[r - 1] = [a0, b0 - 1]; rows[r] = [b0 - 1, b1];
      }
    }
    return rows;
  }
  /** lyric syllables a verse has beyond its last note (parser: verse.extra, 「歌詞比音符多」): they are drawn in red after the
   *  line's last barline, so the system that holds the line's last measure keeps room for them → {w, rows:[{vi, text}]} | null */
  const OVERFLOW_PX = 12;
  function lyricOverflow(line, measures) {
    if (!line || !line.lyrics || !line.measures.length || (measures && measures[measures.length - 1] !== line.measures[line.measures.length - 1])) return null;
    const rows = [];
    line.lyrics.forEach((v, vi) => { if (v.extra && v.extra.length) rows.push({ vi, text: '⚠多：' + v.extra.map(s => s.text || (s.ext ? '-' : '_')).join(' ') }); });
    if (!rows.length) return null;
    let w = 0;
    rows.forEach(r => { r.w = S.measure(r.text, OVERFLOW_PX, S.FONT_SANS); w = Math.max(w, r.w); });
    return { w: Math.min(Math.round(w) + 12, Math.round(CONTENT_W * 0.45)), rows };
  }
  /** red, after the last barline, one row per verse; class lyric-overflow (the 驗證 list also flags 「歌詞比音符多」) */
  function drawLyricOverflow(g, xBar, yOf, ov, line) {
    ov.rows.forEach(r => {
      const t = S.text(g, xBar + 6, yOf(r.vi), r.text, { size: OVERFLOW_PX, fill: '#c62828' });
      if (t && t.setAttribute) {
        t.setAttribute('class', 'lyric-overflow');
        const tt = (typeof document !== 'undefined' && document.createElementNS) ? document.createElementNS('http://www.w3.org/2000/svg', 'title') : null;
        if (tt) { tt.textContent = `第 ${r.vi + 1} 段歌詞比音符多 ${line.lyrics[r.vi].extra.length} 個字（.mst 第 ${line.lyrics[r.vi].src + 1} 行）`; t.appendChild(tt); }
      }
    });
  }
  /** the one-system fit test shared by splitLine (render) and lineFits (editor): same widths, same threshold.
   *  ok = the renderer keeps the line on one system; need = px the line needs at least (max of the minimum widths and
   *  natural × 72%), avail = px it gets (content width minus room for overflowing lyrics) */
  const FIT_MIN = 0.72;
  function fitLine(line, availW, view, firstExtra) {
    applyV2Needs(line, line.measures);
    const ov = lyricOverflow(line, null);
    const avail = availW - (ov ? ov.w : 0);
    // firstExtra: px before the first measure's notes (clef + key [+ time]), or one number per measure (縮成一頁: section labels)
    const extras = Array.isArray(firstExtra) ? firstExtra : line.measures.map((m, i) => (i === 0 ? firstExtra : 0));
    const mw = measureWidths(line, avail, view, extras);
    const ok = (mw.scale >= FIT_MIN && mw.squeeze > 0) || line.measures.length <= 1;
    return { ok, mw, avail, overflow: ov, need: Math.ceil(Math.max(mw.minSum + 1, mw.natural * FIT_MIN)) };
  }
  function splitLine(line, availW, view, firstExtra) {
    const f = fitLine(line, availW, view, firstExtra);
    const mw = f.mw;
    if (f.ok) return [line.measures];
    // split into k groups
    const k = Math.max(2, Math.ceil(1 / mw.scale));
    const per = Math.ceil(line.measures.length / k);
    const groups = [];
    for (let i = 0; i < line.measures.length; i += per) groups.push(line.measures.slice(i, i + per));
    return groups;
  }

  /** a section that starts mid-measure: the first measure opens with notes whose lyrics are all explicit `_` (the tail of
   *  the previous section, e.g. an intro's last beats) and the words begin later in that measure → that first worded note */
  const TICKS_OF = { w: 192, h: 96, q: 48, '8': 24, '16': 12, '32': 6, '64': 3 };
  /** beam groups by beat position (VexFlow's generateBeams drifts after a dotted quarter): notes shorter than a
   *  quarter that start and end inside the same beat (dotted quarter in x/8 compound time) are beamed; rests break a
   *  beam; MST `=` on a note forces a join with the next note, `;` breaks after it. items: [{sn, n, start, dur, last, beamable}] */
  function beamGroups(items, tsig, offset) {
    const unit = tsig.den === 8 && tsig.num % 3 === 0 ? 72 : (tsig.den === 8 ? 48 : 192 / tsig.den);
    const groups = [];
    let g = [], gUnit = null, prev = null;
    const close = () => { if (g.length > 1) groups.push(g.map(x => x.sn)); g = []; gUnit = null; };
    for (const it of items) {
      if (!it.beamable) { close(); prev = it; continue; }
      const st = it.start + offset, u = Math.floor((st + 1e-6) / unit), inside = st + it.dur <= (u + 1) * unit + 1e-6;
      const forced = prev && prev.beamable && g.length && prev.last && prev.n.beam === 'join';
      const broke = prev && prev.last && prev.n.beam === 'break';
      if (g.length && !forced && (broke || gUnit === null || u !== gUnit || !inside)) close();
      if (!g.length) gUnit = inside ? u : null; // a note crossing the beat only joins by hand (`=`)
      g.push(it);
      prev = it;
    }
    close();
    return groups;
  }
  function sectionStartNote(line, measures) {
    const m = measures[0];
    if (!m || !line.lyrics || !line.lyrics.length) return null;
    const nV = (m._srcLine || line).lyrics.length;
    let skipped = 0;
    for (const n of m.notes) {
      if (n.kind !== 'note') continue;
      const ls = Array.from({ length: nV }, (_, vi) => n.lyric && n.lyric[vi]);
      if (ls.some(l => l && l.text)) return skipped ? n : null;
      if (ls.some(l => l && l.ext)) return null;          // a melisma before the words: not a clear pickup
      if (ls.some(l => l && l.empty)) skipped++;           // explicit `_`; notes taking no word (tied-to) are neutral
    }
    return null;
  }
  /** src: the section's header row (.mst) — tags the label (data-sec-ln) so the editor can make it clickable */
  function sectionLabelBox(g, x, y, name, src) {
    const w = S.measure(name, 12, S.FONT_SANS, 'bold') + 10;
    if (src != null) g = S.group(g, { class: 'sec-label', 'data-sec-ln': src });
    S.rect(g, x, y - 13, w, 18, { stroke: '#111', width: 1, fill: '#fff' });
    S.text(g, x + 5, y, name, { size: 12, weight: 'bold' });
    return w;
  }

  function chordText(g, x, y, label, o) {
    o = o || {};
    // superscript qualities like 7, sus4, maj7, m7, add9, dim after the root
    const size = o.size || 14;
    const t = S.el('text', { x, y, 'font-family': S.FONT_CHORD, 'font-size': size, 'font-weight': 'bold', fill: o.fill || '#111', 'text-anchor': o.anchor || 'start', 'xml:space': 'preserve' }, g);
    if (o.halo) { t.setAttribute('stroke', '#fff'); t.setAttribute('stroke-width', '3'); t.setAttribute('stroke-linejoin', 'round'); t.setAttribute('paint-order', 'stroke'); }
    const parts = splitChordLabel(label);
    let width = 0;
    parts.forEach(p => {
      const ts = S.el('tspan', {}, t);
      if (p.sup) { ts.setAttribute('font-size', size * 0.68); ts.setAttribute('dy', -size * 0.38); ts.setAttribute('font-weight', 'normal'); }
      else if (width && parts.some(q => q.sup)) { /* reset baseline after a superscript */ ts.setAttribute('dy', 0); }
      ts.textContent = p.text;
      width += S.measure(p.text, p.sup ? size * 0.68 : size, S.FONT_CHORD, p.sup ? 'normal' : 'bold');
    });
    // fix dy accumulation: tspans after a superscript need dy back to baseline
    let acc = 0;
    Array.from(t.childNodes).forEach(ts => {
      const dy = parseFloat(ts.getAttribute('dy') || 0);
      if (dy) { acc += dy; } else if (acc) { ts.setAttribute('dy', -acc); acc = 0; }
    });
    return width;
  }
  /* ------------------------------------------------------------------ */
  /* 和弦名＋按法圖 (staff view, chordStyle 'diagram'): guitar diagrams above the chord names                         */
  /** diagram grid width in px (config render.staff_diagram_size → opts.diagramSize; 20–60, default 30) */
  function diagramSize(opts) { const s = +(opts && opts.diagramSize); return s >= 20 && s <= 60 ? s : 30; }
  /** visible height of a C.drawDiagram without its name: from the ×/○ markers (≈ y 14) to the last fret line (24 + 4 × 0.22·size) */
  function diagramRowH(size) { return Math.ceil(10 + size * 0.88); }
  /** the voicing(s) the guitar views use for this chord with the current key / capo / capo mode (dc.labelRaw → C.voicing)
   *  → {key (distinct-chord key), v (main chord's voicing or null), alt: {v} | null} or null (no diagram at all).
   *  None for N.C., unparsed, optional [(G)] or unknown chords. Em7(C) (alternate writing, MST-SPEC: the score also allows
   *  C there): the main chord's diagram plus the alternate's, each only when known — never read as a bass note. Slash
   *  chords Em7/C: the exact slash voicing from data/chords.json, else the plain chord's diagram (C.voicing's approximation;
   *  the bass stays in the name only). */
  function chordDiagramVoicing(parsed, dc, song) {
    if (!parsed || parsed.nc || parsed.unparsed || parsed.optional || !parsed.root || !C) return null;
    const custom = song && song.meta ? song.meta.chords : null;
    const look = p => { let v = null; try { v = C.voicing(dc.labelRaw(p), custom); } catch (e) { v = null; } return v && v.frets ? v : null; };
    const main = look(Object.assign({}, parsed, { alt: null }));
    const altV = parsed.alt && parsed.alt.root ? look(parsed.alt) : null;
    if (!main && !altV) return null;
    return { key: dc.labelRaw(parsed), v: main, alt: altV ? { v: altV } : null };
  }
  /** 要畫哪些和弦的按法圖 (opts.hiddenChords: Set of dc.labelRaw names the person switched off in the panel; this session only,
   *  never stored): true → this chord gets no diagram anywhere (行內按法圖、本首和弦圖、吉他譜、本曲和弦), its name stays. */
  function diagramHidden(parsed, dc, opts) {
    const h = opts && opts.hiddenChords;
    return !!(h && h.size && parsed && !parsed.nc && !parsed.unparsed && h.has(dc.labelRaw(parsed)));
  }
  /** the chords the panel lists: distinct chords of the song as the score shows them → [{key (dc.labelRaw), label}] Pure. */
  function diagramChords(song, opts) {
    return collectBandChords(song, displayCtx(song, opts || {})).map(c => ({ key: c.key, label: c.label }));
  }
  /** px the alternate diagram (smaller, in brackets) takes right of the main one */
  function altDiagramW(size) { return Math.round(size * 0.7) + 22; }
  /** smallest diagram size a crowded row shrinks to */
  const DIAGRAM_MIN = 20;
  /** px a diagram may slide sideways from its chord name before the row tries a smaller size */
  const DIAGRAM_SHIFT = 14;
  /** which chords of one system get a diagram, where, and how big. items: [{x (left of the chord name, page-content px),
   *  key, v, alt}] in drawing order (v and alt null = never). Rule: every chord gets its diagram — only a chord that
   *  repeats the chord right before it (G | G) is skipped. Crowded diagrams keep their order and slide sideways (at most
   *  DIAGRAM_SHIFT px from their name, never closer than gap px to each other, inside the content width); when that is
   *  not enough the row first drops the alternate diagrams of Em7(C), then shrinks every diagram of the row (size → 20,
   *  2px a step); at the smallest size any slide that fits is taken. Only a row that cannot hold all of them even then
   *  falls back to one diagram per distinct chord, then to skipping the ones that would overlap. Pure.
   *  → [{i, dx (x for C.drawDiagram of the first diagram), x0, x1 (box), main (bool), alt: {dx} | null, size}] */
  function planDiagrams(items, size, contentW, gap) {
    contentW = contentW || CONTENT_W; gap = gap == null ? 4 : gap;
    const cand = [];
    let prevKey = null;
    items.forEach((it, i) => {
      const key = it ? it.key : null;
      if (it && (it.v || it.alt) && key !== prevKey) cand.push({ it, i });
      if (it && key) prevKey = key;
    });
    if (!cand.length) return [];
    const widthOf = (it, s, withAlt) => {
      const mainW = it.v ? s + 13 : 0;   // base-fret number left of the grid … grid (starts at the name) + ×/○ overhang
      const altW = withAlt && it.alt ? (it.v ? altDiagramW(s) : Math.round(s * 0.7) + 13) : 0;
      return { mainW, w: mainW + altW };
    };
    /** pack left to right (each at its name or pushed right by the previous one), then pull back from the right edge */
    const pack = (list, s, withAlt, maxShift) => {
      const bx = list.map(c => { const wd = widthOf(c.it, s, withAlt && !!c.it.alt); return { c, want: Math.max(-2, c.it.x - 10), mainW: wd.mainW, w: wd.w, withAlt: withAlt && !!c.it.alt }; });
      let right = -1e9;
      bx.forEach(b => { b.x0 = Math.max(b.want, right + gap); b.x1 = b.x0 + b.w; right = b.x1; });
      let limit = contentW;
      for (let k = bx.length - 1; k >= 0; k--) {
        const b = bx[k];
        if (b.x1 > limit) { b.x1 = limit; b.x0 = limit - b.w; }
        limit = b.x0 - gap;
      }
      if (bx[0].x0 < -2 - 0.01) return null;
      if (maxShift != null && bx.some(b => Math.abs(b.x0 - b.want) > maxShift)) return null;
      return bx;
    };
    const out = (bx, s) => bx.map(b => ({ i: b.c.i, dx: b.x0 + 2, x0: b.x0, x1: b.x1, main: !!b.c.it.v, alt: b.withAlt ? { dx: b.x0 + b.mainW + (b.c.it.v ? 9 : 2) } : null, size: s }));
    const minS = Math.min(size, DIAGRAM_MIN);
    const sizes = [];
    for (let s = size; s > minS; s -= 2) sizes.push(s);
    sizes.push(minS);
    const anyAlt = cand.some(c => c.it.alt);
    // 1) full size with the alternates, 2) full size without, 3) smaller sizes, 4) smallest size, any slide that fits
    if (anyAlt) { const r = pack(cand, size, true, DIAGRAM_SHIFT); if (r) return out(r, size); }
    for (const s of sizes) { const r = pack(cand, s, false, s === minS ? null : DIAGRAM_SHIFT); if (r) return out(r, s); }
    // 5) more chords than the row can hold: one diagram per distinct chord (first occurrence)
    const seen = new Set(), firsts = cand.filter(c => !seen.has(c.it.key) && seen.add(c.it.key));
    if (firsts.length < cand.length) { const r = pack(firsts, minS, false, null); if (r) return out(r, minS); }
    // 6) last resort: left to right, skip what would overlap
    const res = [];
    let right = -1e9;
    firsts.forEach(c => {
      const r = pack([c], minS, false, null);
      if (r && r[0].x0 >= right + gap) { res.push(r[0]); right = r[0].x1; }
    });
    return out(res, minS);
  }
  /** extra px above the chord row of a staff system for diagrams (0 when no chord there has one, or not 'diagram'):
   *  the diagram band + gap to the chord names (SPACE.diagramGap) + room for directions raised above a chord
   *  (Segno / Coda / D.S. … drawn at chordY − 13), − the 4px the chord row already keeps above the names' tops */
  /*  anchor: y (in the system's own coordinates) the diagrams' visible bottom + gap + direction room must stay above —
   *  chordY - 14 (staff / 簡易和弦五線譜: 8, 簡譜: 2). The band keeps 4px above the diagrams' visible top. */
  const DIAGRAM_VIEWS = { staff: 1, jianpu: 1, piano: 1 };
  function diagramRowExtra(measures, dc, song, opts, anchor, dcOf) {
    if (!opts || opts.chordStyle !== 'diagram' || (opts.view && !DIAGRAM_VIEWS[opts.view])) return 0;
    if (!measures.some(m => m.chords.some(ch => { const d = dcOf ? dcOf(m) : dc; return !diagramHidden(ch.parsed, d, opts) && chordDiagramVoicing(ch.parsed, d, song); }))) return 0;
    return diagramRowH(diagramSize(opts)) + SPACE.diagramGap + diagramDirRoom(measures) + 4 - (anchor == null ? 8 : anchor);
  }
  /** draws the planned diagrams of one system into parent (system coordinates). items: [{x, key, v, alt}] (see
   *  planDiagrams); anchor as in diagramRowExtra. Shared by 五線譜, 簡譜 and 簡易和弦五線譜. */
  function drawDiagramBand(parent, items, measures, opts, anchor) {
    const full = diagramSize(opts), dirRoom = diagramDirRoom(measures);
    const yBottom = anchor - SPACE.diagramGap - dirRoom; // visible bottom (last fret line) ends gap px above the names
    const dg = S.group(parent, { class: 'staff-diagrams' });
    planDiagrams(items, full, CONTENT_W, 4).forEach(p => {
      const it = items[p.i], size = p.size || full, y0 = yBottom - (24 + size * 0.88);
      if (p.main) C.drawDiagram(dg, p.dx, y0, it.key, it.v, size, { showName: false });
      if (p.alt) {
        // the alternate writing's chord (Em7(C) → C): smaller and grey, in brackets
        const as = Math.round(size * 0.7), ay = y0 + (24 + size * 0.88) - (24 + as * 0.88);
        const ag = S.group(dg, { class: 'staff-diagram-alt', opacity: 0.75 });
        const bt = y0 + 14 + (size * 0.88 + 10) / 2 + 5;
        if (p.main) S.text(ag, p.alt.dx - 1, bt, '(', { size: 16, fill: '#555' });
        C.drawDiagram(ag, p.alt.dx + (p.main ? 2 : 0), ay, '', it.alt.v, as, { showName: false });
        if (p.main) S.text(ag, p.alt.dx + as + 15, bt, ')', { size: 16, fill: '#555' });
      }
    });
  }
  /** a chord's entry for planDiagrams */
  function diagramItem(x, ch, dc, song, opts) {
    if (diagramHidden(ch.parsed, dc, opts)) return { x, key: dc.labelRaw(ch.parsed), v: null, alt: null }; // switched off: the key still counts as "the chord before"
    const dv = chordDiagramVoicing(ch.parsed, dc, song); return { x, key: dv ? dv.key : null, v: dv ? dv.v : null, alt: dv ? dv.alt : null }; }
  /** room kept between the diagrams and the chord names for text directions of this row (they may sit above a chord) */
  function diagramDirRoom(measures) {
    return measures.some(m => (m.directions || []).some(d => d.kind !== 'breath' && !dirStyle(d, 'staff').dyn)) ? 12 : 0;
  }
  /* ------------------------------------------------------------------ */
  /* 本首和弦圖 (opts.chordBand): ONE band of guitar diagrams for every distinct chord of the song, first page only, right
     under the title block (staff / piano / jianpu views). Off (default) → no block at all: the output is unchanged. */
  const BAND = { tightGap: 2, capTight: 5, sizeMax: 34, sizeMin: 26, hardMin: 20, gap: 4, caption: 14, nameRow: 18, rowGap: 4, maxRows: 2 };
  /** the distinct chords of the song in order of first appearance, as the score shows them (key / capo / capo mode /
   *  chord style through dc): [{key (dc.labelRaw), label (dc.label), v (voicing or null → name-only chip), alt (bool: written Em7(C))}].
   *  N.C., optional [(G)] and unparsed chords are left out. Em7(C): the main chord's diagram (the alternate's when the
   *  main one has none); the alternate is only visible in the name. Slash chords: chordDiagramVoicing's rule. Pure. */
  function collectBandChords(song, dc) {
    const out = [], seen = new Set();
    const add = parsed => {
      if (!parsed || parsed.nc || parsed.unparsed || parsed.optional || !parsed.root) return;
      const key = dc.labelRaw(parsed);
      if (seen.has(key)) return;
      seen.add(key);
      const dv = chordDiagramVoicing(parsed, dc, song);
      out.push({ key, label: dc.label(parsed), v: dv ? (dv.v || (dv.alt && dv.alt.v) || null) : null, alt: !!parsed.alt });
    };
    for (const sec of song.sections) for (const line of sec.lines) {
      if (line.type === 'melody') line.measures.forEach(m => m.chords.forEach(c => add(c.parsed)));
      else if (line.type === 'chordlyric') line.segments.forEach(sg => { if (sg.chord) add(T.parseChord(sg.chord)); });
    }
    return out;
  }
  /** width of a chord label in px at the given size (chordText's parts: the quality is a smaller superscript) */
  function chordLabelW(label, size) {
    return splitChordLabel(label).reduce((w, p) => w + S.measure(p.text, p.sup ? size * 0.68 : size, S.FONT_CHORD, p.sup ? 'normal' : 'bold'), 0);
  }
  function bandChipW(chip, size) { return Math.max(chip.v ? size + 16 : 0, chip.nameW + 8); }
  /** rows of the band. chips: [{v, nameW}]. Rule: everything in ONE row, diagram size from sizeMax down to sizeMin; else
   *  at most maxRows rows (greedy fill, same size walk); else (very many chords) the size goes down to hardMin and rows
   *  grow as needed. → {size, rows: [[chip index]], h: height of the band's rows (without caption / spacing)} Pure. */
  function planChordBand(chips, contentW, o) {
    o = o || {};
    contentW = contentW || CONTENT_W;
    const sMax = o.sizeMax || BAND.sizeMax, sMin = Math.min(sMax, o.sizeMin || BAND.sizeMin), hard = Math.min(sMin, o.hardMin || BAND.hardMin);
    const wrap = size => {
      const rows = [[]]; let x = 0;
      chips.forEach((c, i) => {
        const w = bandChipW(c, size), cur = rows[rows.length - 1];
        if (cur.length && x + BAND.gap + w > contentW) { rows.push([i]); x = w; }
        else { x += (cur.length ? BAND.gap : 0) + w; cur.push(i); }
      });
      return rows;
    };
    const finish = (size, rows) => ({ size, rows, h: rows.length * (diagramRowH(size) + BAND.nameRow) + (rows.length - 1) * BAND.rowGap });
    for (let R = 1; R <= BAND.maxRows; R++) for (let s = sMax; s >= sMin; s -= 2) { const rows = wrap(s); if (rows.length <= R) return finish(s, rows); }
    for (let s = sMin - 2; s >= hard; s -= 2) { const rows = wrap(s); if (rows.length <= BAND.maxRows) return finish(s, rows); }
    return finish(hard, wrap(hard));
  }
  /** the band block (null when off, not a supported view, or the song has no chord) */
  function chordBandBlock(song, dc, opts, view) {
    if (!opts || !opts.chordBand || !(view === 'staff' || view === 'piano' || view === 'jianpu')) return null;
    const hid = opts.hiddenChords && opts.hiddenChords.size ? opts.hiddenChords : null;
    const chips = collectBandChords(song, dc).filter(c => !hid || !hid.has(c.key));
    if (!chips.length) return null;
    chips.forEach(c => { c.nameW = chordLabelW(c.label, 12.5); });
    const plan = planChordBand(chips, CONTENT_W - 12, { sizeMax: +opts.bandDiagramSize >= 20 ? +opts.bandDiagramSize : BAND.sizeMax });
    const cap = SPACE.chordBandGap > BAND.tightGap ? BAND.caption : BAND.capTight;   // the tightest 縮成一頁 level drops the caption line
    const inner = cap + plan.h + 4;                          // the strip: caption + rows + 4px under
    const h = inner + SPACE.chordBandGap;
    return {
      h, _chordBand: { chips, plan },
      draw(g) {
        S.rect(g, 0, 0, CONTENT_W, inner, { fill: '#faf6ef', stroke: '#e6dccb', width: 0.6, rx: 4 });
        if (cap === BAND.caption) S.text(g, 6, 10.5, '本首用到的和弦', { size: 9.5, fill: '#8a7a62' });
        const size = plan.size, dh = diagramRowH(size);
        plan.rows.forEach((row, r) => {
          const total = row.reduce((a, i, k) => a + bandChipW(chips[i], size) + (k ? BAND.gap : 0), 0);
          let x = Math.max(6, (CONTENT_W - total) / 2);
          const top = cap + r * (dh + BAND.nameRow + BAND.rowGap);
          row.forEach(i => {
            const c = chips[i], w = bandChipW(c, size);
            if (c.v) C.drawDiagram(g, x + (w - size) / 2 - 8, top - 14, c.key, c.v, size, { showName: false });
            const ng = S.group(g, { transform: `translate(${x + w / 2 - c.nameW / 2},0)` });
            chordText(ng, 0, top + dh + 13, c.label, { size: 12.5, fill: '#8a2a1a' });
            x += w + BAND.gap;
          });
        });
      },
    };
  }

  function splitChordLabel(label) {
    // returns [{text, sup}] — root (+accidental) normal, quality superscript, /bass normal, (alt) normal
    const parts = [];
    const m = /^([A-G][♯♭#b]?|[IViv]+|[b♭#♯]?[IViv]+|[b♭#♯]?\d)(.*)$/.exec(label || '');
    if (!m) return [{ text: label || '' }];
    parts.push({ text: m[1] });
    let rest = m[2];
    const slash = rest.indexOf('/');
    const paren = rest.indexOf('(');
    let cut = rest.length;
    if (slash >= 0) cut = Math.min(cut, slash);
    if (paren >= 0) cut = Math.min(cut, paren);
    const qual = rest.slice(0, cut), tail = rest.slice(cut);
    if (/^m$/.test(qual)) parts.push({ text: 'm' });
    else if (qual.startsWith('m') && !qual.startsWith('maj')) { parts.push({ text: 'm' }); if (qual.length > 1) parts.push({ text: qual.slice(1), sup: true }); }
    else if (qual) parts.push({ text: qual, sup: true });
    if (tail) parts.push({ text: tail });
    return parts;
  }

  /* ------------------------------------------------------------------ */
  /* page machinery                                                       */
  function newPage(pages) {
    const svg = S.el('svg', { xmlns: S.NS, width: PAGE.w, height: PAGE.h, viewBox: `0 0 ${PAGE.w} ${PAGE.h}`, class: 'mst-page' });
    S.rect(svg, 0, 0, PAGE.w, PAGE.h, { fill: '#fff' });
    const g = S.group(svg, { transform: `translate(${PAGE.mx},${PAGE.mt})` });
    pages.push({ svg, g, y: 0 });
    return pages[pages.length - 1];
  }
  const SIGNATURE = { text: 'MuSheefacT' }; // replaced by config.render.signature at boot (MstApi.boot)
  function placeBlocks(blocks) {
    const pages = [];
    let page = newPage(pages);
    const maxY = PAGE.h - PAGE.mt - PAGE.mb, placed = [];
    blocks.forEach((b, i) => {
      if ((b.pageBreak || page.y + b.h > maxY) && page.y > 0) page = newPage(pages); // pageBreak: 排版方案 「從這裡換頁」
      const g = S.group(page.g, { transform: `translate(0,${page.y})` });
      b.draw(g, pages.length - 1, page.y);
      placed.push({ page: pages.length - 1, y: PAGE.mt + page.y, h: b.h, g }); // page px: 純享 左右兩欄 cuts the score between blocks
      page.y += b.h;
    });
    pages.forEach((p, i) => {
      const fy = PAGE.h - Math.min(18, PAGE.mb - 12); // footer baseline: 18px from the bottom, lower with a small margin
      if (pages.length > 1) S.text(p.svg, PAGE.w / 2, fy, `${i + 1} / ${pages.length}`, { size: 10, anchor: 'middle', fill: '#666' });
      if (SIGNATURE.text) S.text(p.svg, PAGE.w - PAGE.mx, fy, SIGNATURE.text, { size: 8.5, anchor: 'end', fill: '#888' });
    });
    const out = pages.map(p => p.svg);
    out.blocks = placed;
    out.used = pages.length - 1 + pages[pages.length - 1].y / maxY; // pages used, the last one counted by how full it is
    return out;
  }

  function headerBlock(song, dc, view) {
    const m = song.meta;
    const title = m.title || '';
    const hasSub = !!(m.subtitle || m.scripture);
    const creditLines = [];
    const hasLabel = v => /^(譯?詞|作詞|作曲|曲|詞曲|詞\/曲|編曲)\s*[:：]/.test(v);
    if (m.lyricist && m.composer && m.lyricist === m.composer) creditLines.push(hasLabel(m.lyricist) ? m.lyricist : '詞/曲：' + m.lyricist);
    else { if (m.lyricist) creditLines.push(hasLabel(m.lyricist) ? m.lyricist : '詞：' + m.lyricist); if (m.composer) creditLines.push(hasLabel(m.composer) ? m.composer : '曲：' + m.composer); }
    if (m.arranger) creditLines.push('編曲：' + m.arranger);
    if (m.source) creditLines.push(m.source);
    // right-aligned credits never run past the left column: lines wider than 60% of the page wrap
    const maxW = CONTENT_W * 0.6;
    const credits = [].concat(...creditLines.map(l => wrapToWidth(l, maxW, 12)));
    // left column: key line (+ tempo / mood) (+ 簡譜 Capo note) — the block is as tall as the longer column
    const leftLines = 1 + (m.tempo || m.mood ? 1 : 0) + (view === 'jianpu' && dc.capo ? 1 : 0);
    const h = 30 + (hasSub ? 18 : 0) + Math.max(2, credits.length, leftLines) * 15 + SPACE.headerPad;
    return {
      h,
      draw(g) {
        S.text(g, CONTENT_W / 2, 24, title, { size: 24, weight: 'bold', family: S.FONT_SERIF, anchor: 'middle' });
        let y = 24;
        if (hasSub) {
          y += 18;
          const sub = [m.subtitle, m.scripture ? '[' + m.scripture + ']' : ''].filter(Boolean).join('   ');
          S.text(g, CONTENT_W / 2, y, sub, { size: 12, anchor: 'middle', fill: '#333', family: S.FONT_SERIF });
        }
        // left: key / time / tempo
        let ly = y + 18;
        const keyName = T.prettyChordName(dc.toKey.name);
        if (view === 'jianpu') {
          const soundName = T.prettyChordName(dc.soundKey.name);
          const k = dc.jianpuDo === 'fixedC' ? `1=C（固定調）‧ 調性 ${soundName}`
            : dc.jianpuDo === 'fixedOrig' && dc.jpRef ? `1=${T.prettyChordName(dc.fromKey.relMajor.tonic)}（原調${dc.fromKey.mode === 'minor' ? ' ' + T.prettyChordName(dc.fromKey.name) : ''}）‧ 現在演奏 ${soundName}`
            : dc.toKey.mode === 'minor' ? `1=${T.prettyChordName(dc.toKey.relMajor.tonic)}（${keyName}）` : `1=${keyName}`;
          // transposed without a capo: say where from (with a capo the Capo line below says it)
          const jpMove = !dc.capo && keyMove(dc) ? `   原調 ${keyMove(dc)}` : '';
          S.text(g, 0, ly, `${k}${dc.jpRef ? '　' : '   '}${song.time.num}/${song.time.den}${jpMove}`, { size: 13, weight: 'bold', family: S.FONT_SERIF });
        } else if (!dc.raise && dc.capo) {
          S.text(g, 0, ly, `Key: ${keyName}   Play: ${T.prettyChordName(dc.shapeKey.name)}   Capo: ${dc.capo}` + (dc.semis && dc.fromKey ? `   原調 ${T.prettyChordName(dc.fromKey.name)}` : ''), { size: 12, family: S.FONT_SERIF });
        } else {
          // Key: 原調 → 實際調 (what you hear); with a capo the chords on the score are the shapes of 譜面調
          const mv = keyMove(dc);
          S.text(g, 0, ly, `Key: ${mv || T.prettyChordName(dc.soundKey.name)}` + (dc.capo ? `   Capo ${dc.capo}（按 ${keyName} 指型）` : ''), { size: 12, family: S.FONT_SERIF, weight: mv ? 'bold' : 'normal' });
        }
        if (m.tempo || m.mood) {
          ly += 15;
          S.text(g, 0, ly, (m.tempo ? `♩ = ${m.tempo}   ` : '') + (m.mood || ''), { size: 12, weight: m.mood ? 'bold' : 'normal' });
        }
        const jpMv = keyMove(dc) ? `（原調 ${keyMove(dc)}）` : '';
        if (view === 'jianpu' && dc.capo && dc.jpRef && dc.raise) { ly += 15; S.text(g, 0, ly, `Capo ${dc.capo}：按 ${keyName} 指型，實際音高 ${T.prettyChordName(dc.soundKey.name)} 調${jpMv}（數字為實際音高）`, { size: 12 }); }
        else if (view === 'jianpu' && dc.capo) { ly += 15; S.text(g, 0, ly, dc.raise ? `Capo ${dc.capo}：按 ${keyName} 指型，實際音高 1=${T.prettyChordName(dc.soundKey.mode === 'minor' ? dc.soundKey.relMajor.tonic : dc.soundKey.tonic)}${jpMv}` : `Capo ${dc.capo}：按 1=${T.prettyChordName(dc.shapeKey.mode === 'minor' ? dc.shapeKey.relMajor.tonic : dc.shapeKey.tonic)} 的指型（和弦已換算）`, { size: 12 }); }
        // right: credits
        let ry = y + 18;
        credits.forEach(l => { S.text(g, CONTENT_W, ry, l, { size: 12, anchor: 'end' }); ry += 15; });
      },
    };
  }
  /** 'D → E' when what you hear (譜面調 + capo) is not the song's own key, else '' */
  function keyMove(dc) {
    if (!dc.fromKey || !dc.soundKey || dc.soundKey.name === dc.fromKey.name) return '';
    return `${T.prettyChordName(dc.fromKey.name)} → ${T.prettyChordName(dc.soundKey.name)}`;
  }
  /** greedy wrap: break at spaces when possible, otherwise between characters (CJK) */
  function wrapToWidth(text, maxW, size) {
    if (S.measure(text, size) <= maxW) return [text];
    const out = []; let line = '';
    const tokens = text.match(/\S+\s*|\s+/g) || [text];
    const push = () => { if (line.trim()) out.push(line.trimEnd()); line = ''; };
    for (const tok of tokens) {
      if (S.measure(line + tok, size) <= maxW) { line += tok; continue; }
      if (line) push();
      if (S.measure(tok, size) <= maxW) { line = tok; continue; }
      for (const ch of tok) { if (S.measure(line + ch, size) > maxW && line) push(); line += ch; }
    }
    push();
    return out.length ? out : [text];
  }
  function footerBlock(song) {
    const c = song.meta.copyright;
    if (!c) return null;
    return { h: 28, draw(g) { S.text(g, CONTENT_W / 2, 20, c, { size: 10, anchor: 'middle', fill: '#444', italic: true }); } };
  }
  function textBlock(line) {
    return { h: 22, draw(g) { S.text(g, 0, 15, line.text, { size: 12, italic: true, fill: '#333' }); } };
  }
  /** `>> Chorus x2` → a compact "→ Chorus ×2" line */
  function refBlock(line) {
    const txt = '→ ' + line.section + (line.repeat > 1 ? ' ×' + line.repeat : '');
    return { h: 26, draw(g, pageIdx, pageY) {
      const w = S.measure(txt, 13, S.FONT_SERIF, 'bold') + 14;
      S.rect(g, 0, 4, w, 19, { stroke: '#8a2a1a', width: 0.9, fill: '#fff8f3', rx: 9 });
      S.text(g, 7, 18, txt, { size: 13, weight: 'bold', italic: true, family: S.FONT_SERIF, fill: '#8a2a1a' });
      line._pos = { page: pageIdx, x: PAGE.mx, y: pageY + PAGE.mt + 18 };
    } };
  }
  /** wt: translation lines, italic under the system's lyrics */
  function translationBlock(line) {
    const ts = line.translations || [];
    if (!ts.length) return null;
    return { h: 6 + ts.length * 17, draw(g) { ts.forEach((t, i) => S.text(g, 0, 13 + i * 17, t.text, { size: 12.5, italic: true, fill: '#444', family: S.FONT_SERIF })); } };
  }
  /** section label with its v2 attributes (key / tempo / capo / swing); showKey: also name the key without an @key of its
   *  own (a section back in the song's key, joined to an @key section's row) */
  function sectionTitle(sec, dc, showKey) {
    if (!sec.name && !showKey && !(sec.attrs && Object.keys(sec.attrs).length)) return '';
    let t = sec.name ? (sec.repeat > 1 ? `${sec.name} ×${sec.repeat}` : sec.name) : '';
    const bits = [];
    if ((sec.key || showKey) && dc) bits.push('Key ' + T.prettyChordName(dc.toKey.name));
    if (sec.tempo) bits.push('♩=' + sec.tempo);
    if (sec.capo) bits.push('Capo ' + sec.capo);
    if (sec.swing != null && Math.abs(sec.swing - 0.5) > 0.01) bits.push('swing');
    if (bits.length) t += (t ? '  ' : '') + '(' + bits.join(' ') + ')';
    return t;
  }

  /* ------------------------------------------------------------------ */
  /* pre-pass: ties / slurs across notes                                  */
  function prepass(song) {
    const notes = [];
    for (const sec of song.sections) for (const line of sec.lines) if (line.type === 'melody') for (const m of line.measures) for (const n of m.notes) { n._line = line; n._measure = m; notes.push(n); }
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      n._next = null;
      for (let j = i + 1; j < notes.length; j++) { if (notes[j].kind === 'note' || notes[j].kind === 'slash') { n._next = notes[j]; break; } if (notes[j].kind === 'rest') { if (n.tie) break; } }
      if (n.slurStart) {
        for (let j = i + 1; j < notes.length; j++) { if (notes[j].slurEnd) { n._slurEnd = notes[j]; break; } }
      }
    }
    return notes;
  }

  /* ------------------------------------------------------------------ */
  /* STAFF (VexFlow)                                                      */
  const STAFF = { chordY: 22, staveY: 46, lyricY: 117, verseGap: 16, bottom: 8, labelRow: 16 };

  function vfDurations(ticks) {
    const table = [[192, 'w', 0], [144, 'h', 1], [96, 'h', 0], [72, 'q', 1], [48, 'q', 0], [36, '8', 1], [24, '8', 0], [18, '16', 1], [12, '16', 0], [9, '32', 1], [6, '32', 0], [3, '64', 0]];
    const out = [];
    let rem = Math.round(ticks);
    let guard = 0;
    while (rem > 0 && guard++ < 8) {
      let hit = table.find(t => t[0] <= rem);
      if (!hit) break;
      out.push({ dur: hit[1], dots: hit[2] });
      rem -= hit[0];
    }
    if (!out.length) out.push({ dur: '16', dots: 0 });
    return out;
  }

  // VexFlow text metrics overestimate CJK widths; reserve lyric room with a placeholder string of known width instead
  let _iWidth = null;
  function lyricPlaceholder(VF, widthPx) {
    if (_iWidth === null) { try { _iWidth = VF.TextFormatter.create({ family: 'Arial', size: 14 }).getWidthForTextInPx('i') || 3.9; } catch (e) { _iWidth = 3.9; } }
    const n = Math.max(1, Math.round(widthPx / _iWidth));
    return 'i'.repeat(n);
  }

  function staffSystemBlock(song, line, measures, ctx) {
    const { dc, opts, isSongStart, sectionName, state } = ctx;
    const VF = global.Vex.Flow;
    const k = opts.staffScale || 0.85;            // engraving scale: VexFlow units × k = page px
    const dcOf = ctx.dcOf || (() => dc);          // the measure's own section context (key)
    const nVerses = rowVerses(measures, line);
    const midLabels = new Map((ctx.sectionLabels || []).map(l => [l.m, { name: l.name, src: l.src, note: sectionStartNote(line, [l.m]) }])); // 縮成一頁
    const labelRow = sectionName || midLabels.size ? STAFF.labelRow : 0;
    // 和弦名＋按法圖: a band for the diagrams above the chord names (clear of the section-label box, 19px high, also when the
    // label row is squeezed to 14px)
    const diagRow0 = diagramRowExtra(measures, dc, song, opts, null, dcOf);
    const diagRow = diagRow0 && labelRow ? diagRow0 + Math.max(0, 20 - labelRow) : diagRow0;
    const top = labelRow + diagRow;                          // the system (chords, staff, lyrics) starts below label row + diagram band
    const sub = { measures };
    const extras = measures.map((m, i) => staffHeadPx(measures, i, dcOf, isSongStart, k));
    applyV2Needs(line, measures);
    const ovf = lyricOverflow(line, measures);          // lyrics beyond the last note: room after the last barline
    const availW = CONTENT_W - (ovf ? ovf.w : 0);
    let mw = measureWidths(sub, availW, 'staff', extras);
    const v2 = line.v2 && line.v2.measures && line.v2.measures.length ? line.v2 : null;
    const LYRIC_PX = lyricPxFor(k);
    const vGap = Math.max(STAFF.verseGap, LYRIC_PX + 2); // lyric rows: never closer than the lyric size + 2px (縮成一頁 spacing)

    /** build staves + voices (VexFlow units); draws when vctx is given. staveYpx is in page px. */
    function build(staveYpx, vctx) {
      const yv = staveYpx / k;
      let x = 0; // page px
      const allVf = [], noteVf = new Map(), v2Vf = new Map();
      let minY = Infinity, maxY = -Infinity;
      measures.forEach((m, mi) => {
        const w = mw.widths[mi];
        const toKey = dcOf(m).toKey, keyName = vfKeyName(toKey);
        const stave = new VF.Stave(x / k, yv, w / k, { space_above_staff_ln: 0, space_below_staff_ln: 0, left_bar: mi === 0, right_bar: true });
        if (mi === 0) {
          stave.addClef('treble');
          stave.addKeySignature(keyName);
          if (isSongStart) stave.addTimeSignature(`${song.time.num}/${song.time.den}`);
        }
        if (mi > 0 && keyChangeSigns(dcOf(measures[mi - 1]).toKey, toKey)) stave.addKeySignature(keyName, vfKeyName(dcOf(measures[mi - 1]).toKey)); // an @key section begins here
        if (m.timeChange && !(mi === 0 && isSongStart)) stave.addTimeSignature(`${m.time.num}/${m.time.den}`);
        const BT = VF.Barline.type;
        if (m.barStart === '|:' || m.barStart === ':|:') stave.setBegBarType(BT.REPEAT_BEGIN);
        else if (mi === 0) stave.setBegBarType(BT.SINGLE);
        else stave.setBegBarType(BT.NONE);
        const be = m.barEnd;
        stave.setEndBarType(be === ':|' ? BT.REPEAT_END : be === ':|:' ? BT.REPEAT_BOTH : be === '||' ? BT.DOUBLE : be === '|]' ? BT.END : BT.SINGLE);
        if (vctx) stave.setContext(vctx).draw();
        const makeNotes = (notes, isV2, dir) => {
          const vfNotes = [], beamItems = [];
          let pos = 0;
          const tupletGroups = new Map();
          notes.forEach(n => {
            const parts = vfDurations(n.ticks);
            const list = [];
            parts.forEach((p, pi) => {
              let sn;
              if (n.kind === 'rest') {
                sn = new VF.StaveNote({ keys: ['b/4'], duration: p.dur + 'r' });
                if (isV2) sn.setStyle({ fillStyle: 'rgba(0,0,0,0)', strokeStyle: 'rgba(0,0,0,0)' }); // v2 rests are silent placeholders
              } else if (n.kind === 'slash' || n.kind === 'x') sn = new VF.StaveNote({ keys: ['b/4'], duration: p.dur, type: 's', stem_direction: 1 });
              else {
                const keys = noteVfKeys(n, toKey);
                sn = dir ? new VF.StaveNote({ keys, duration: p.dur, stem_direction: dir }) : new VF.StaveNote({ keys, duration: p.dur, auto_stem: true });
                if (pi === 0) addStaffOrnaments(VF, sn, n, toKey);
                if (isV2) sn.setStyle({ fillStyle: '#555', strokeStyle: '#555' });
              }
              if (p.dots) VF.Dot.buildAndAttach([sn], { all: true });
              if (pi === 0 && opts.showLyrics !== false && n.lyric) {
                let lw = 0;
                n.lyric.forEach(l => { if (l && l.text) lw = Math.max(lw, S.measure(l.text, LYRIC_PX, S.FONT_SANS) + 3); });
                if (lw) {
                  // invisible annotation reserving the lyric's width (in VexFlow units); the text itself is drawn by the overlay
                  const an = new VF.Annotation(lyricPlaceholder(VF, lw / k)).setVerticalJustification(VF.Annotation.VerticalJustify.BOTTOM).setFont('Arial', 14, 'normal');
                  an.setStyle({ fillStyle: 'rgba(0,0,0,0)', strokeStyle: 'rgba(0,0,0,0)' });
                  sn.addModifier(an, 0);
                }
              }
              sn._mst = n;
              const dt = TICKS_OF[p.dur] * (p.dots ? 1.5 : 1) * (n.tuplet ? n.tuplet.den / n.tuplet.num : 1);
              beamItems.push({ sn, n, start: pos, dur: dt, last: pi === parts.length - 1, beamable: n.kind !== 'rest' && TICKS_OF[p.dur] < 48 });
              pos += dt;
              list.push(sn); vfNotes.push(sn);
            });
            (isV2 ? v2Vf : noteVf).set(n, list);
            if (n.tuplet) { const kk = n.tuplet.id; if (!tupletGroups.has(kk)) tupletGroups.set(kk, { info: n.tuplet, notes: [] }); tupletGroups.get(kk).notes.push(...list); }
          });
          const tsig = m.time || song.time;
          if (!vfNotes.length) {
            // empty measure (`| |`, `|: |`, only grace notes): VexFlow cannot format an empty voice → a centred whole-measure rest
            const wr = new VF.StaveNote({ keys: ['b/4'], duration: 'wr', align_center: true });
            if (isV2) wr.setStyle({ fillStyle: 'rgba(0,0,0,0)', strokeStyle: 'rgba(0,0,0,0)' });
            vfNotes.push(wr);
          }
          const voice = new VF.Voice({ num_beats: tsig.num, beat_value: tsig.den }).setMode(VF.Voice.Mode.SOFT);
          voice.addTickables(vfNotes);
          const tuplets = [];
          tupletGroups.forEach(tg => tuplets.push(new VF.Tuplet(tg.notes, { num_notes: tg.info.num, notes_occupied: tg.info.den })));
          VF.Accidental.applyAccidentals([voice], keyName);
          const full = (tsig.num * 192) / tsig.den;
          const offset = pos < full - 0.5 && kIdx === 0 && isSongStart && line.measures.indexOf(m) === 0 ? full - pos : 0; // a pickup measure ends on the barline
          const beams = beamGroups(beamItems, tsig, offset).map(g => new VF.Beam(g, !dir));
          return { voice, vfNotes, beams, tuplets };
        };
        const kIdx = line.measures.indexOf(m);
        const hasSecond = !!(v2 && v2.measures[kIdx] && v2.measures[kIdx].notes.length);
        // with a second (upper) voice, the melody takes stems down and the second voice stems up
        const main = makeNotes(m.notes, false, hasSecond ? -1 : 0);
        const voices = [main.voice];
        let second = null;
        if (hasSecond) { second = makeNotes(v2.measures[kIdx].notes, true, 1); voices.push(second.voice); }
        const fmt = new VF.Formatter();
        fmt.joinVoices([main.voice]);
        if (second) fmt.joinVoices([second.voice]);
        const justifyWidth = stave.getNoteEndX() - stave.getNoteStartX() - VF.Stave.defaultPadding;
        fmt.format(voices, justifyWidth, { align_rests: false, context: vctx || undefined, stave });
        // vertical extent (bounding boxes include stems; beams extend stems during postFormat) and overflow check
        let lastRight = 0;
        voices.forEach(v => v.getTickables().forEach(sn => {
          try { const bb = sn.getBoundingBox(); if (bb) { minY = Math.min(minY, bb.getY() * k); maxY = Math.max(maxY, (bb.getY() + bb.getH()) * k); } } catch (e) { }
          const ax = sn.getAbsoluteX();
          let r = ax + 13;
          const mn = sn._mst;
          if (mn && mn.lyric) mn.lyric.forEach(l => { if (l && l.text) r = Math.max(r, ax + 5.5 + (S.measure(l.text, LYRIC_PX, S.FONT_SANS) / 2 + 2) / k); });
          lastRight = Math.max(lastRight, r);
        }));
        m._overflow = Math.max(0, (lastRight - (stave.getX() + stave.getWidth())) * k - 3);
        // internal collisions: a measure compressed below the engraver's own minimum (notes / accidentals / tuplets) needs the room too
        // (the engraver's minimum is conservative — lyric placeholders carry padding — so only a compression beyond ~45% counts)
        let minW = 0; try { minW = fmt.getMinTotalWidth(); if (minW > justifyWidth * 1.45) m._overflow = Math.max(m._overflow, (minW / 1.25 - justifyWidth) * k); } catch (e) { }
        // consecutive note heads must not overlap: min head-to-head distance ≈ 10 units
        let worst = 0; { let prev = null; main.voice.getTickables().forEach(sn => { const ax = sn.getAbsoluteX(); if (prev != null && ax - prev < 10) worst = Math.max(worst, 10 - (ax - prev)); prev = ax; }); if (worst > 0.5) m._overflow = Math.max(m._overflow, worst * main.voice.getTickables().length * 0.5 * k); }
        if (global.MST_DEBUG) (global.MST_DEBUG.probe = global.MST_DEBUG.probe || []).push({ text: (line.text || '').slice(0, 30), mi, w: Math.round(stave.getWidth()), jw: Math.round(justifyWidth), minW: Math.round(minW), lastRight: Math.round(lastRight), right: Math.round(stave.getX() + stave.getWidth()), worst: +worst.toFixed(1), overflow: +m._overflow.toFixed(1) });
        if (vctx) {
          main.voice.draw(vctx, stave);
          main.beams.forEach(b => b.setContext(vctx).draw());
          main.tuplets.forEach(t => t.setContext(vctx).draw());
          if (second) { second.voice.draw(vctx, stave); second.beams.forEach(b => b.setContext(vctx).draw()); second.tuplets.forEach(t => t.setContext(vctx).draw()); }
        }
        m._stave = stave; m._x = x; m._w = w;
        allVf.push(...main.vfNotes);
        x += w;
      });
      if (minY === Infinity) { minY = staveYpx; maxY = staveYpx + 40 * k; }
      return { allVf, noteVf, v2Vf, minY, maxY };
    }

    // pass 1: measure, to keep chords above the highest note and lyrics below the lowest;
    // if the engraver overflowed some measure, give it the room it needs and measure again
    let probe = build(STAFF.staveY, null);
    let needsSplit = false;
    let hardPrev = null;
    for (let attempt = 0; attempt < 3 && measures.some(m => m._overflow > 0.5); attempt++) {
      // keep the room already granted to other measures, add what the engraver still needs
      const hard = measures.map((m, i) => Math.max(hardPrev ? hardPrev[i] : 0, m._overflow > 0.5 ? mw.widths[i] + m._overflow + 6 : 0));
      const hardSum = hard.reduce((a, h, i) => a + Math.max(h, mw.widths[i] * 0.9), 0);
      if (hardSum > availW + 1 && measures.length > 1) { needsSplit = true; break; }
      mw = measureWidths(sub, availW, 'staff', extras, hard);
      hardPrev = hard;
      probe = build(STAFF.staveY, null);
    }
    if (!needsSplit && measures.length > 1 && measures.some(m => m._overflow > 2)) needsSplit = true;
    const padTop = Math.max(0, Math.ceil(STAFF.chordY + 8 - probe.minY));
    const staveY = STAFF.staveY + padTop;
    const patRow = opts.pattern ? PAT.h : 0;
    const lyricY = Math.max(STAFF.lyricY + padTop - Math.round(40 * (1 - k)) - SPACE.lyricFloor, Math.ceil(probe.maxY + padTop + SPACE.lyricGap)) + patRow;
    const h = top + lyricY + (nVerses - 1) * vGap + STAFF.bottom;

    return {
      h,
      needsSplit,
      draw(g0, pageIdx, pageY) {
        const startNote = sectionName ? sectionStartNote(line, measures) : null;
        // section labels left to right on the label row: never on top of each other, never past the right edge
        let labelRight = -1e9;
        const putLabel = (x, name, src) => {
          const w = S.measure(name, 12, S.FONT_SANS, 'bold') + 10;
          x = Math.max(0, Math.min(Math.max(x, labelRight + 6), CONTENT_W - w));
          labelRight = x + sectionLabelBox(g0, x, 13, name, src);
        };
        if (sectionName && !startNote) putLabel(0, sectionName, ctx.sectionSrc);
        const g = top ? S.group(g0, { transform: `translate(0,${top})` }) : g0;
        const holder = document.createElement('div');
        const renderer = new VF.Renderer(holder, VF.Renderer.Backends.SVG);
        renderer.resize((CONTENT_W + 10) / k, (h + 40) / k);
        const vctx = renderer.getContext();
        vctx.setFont('Arial', 10);
        const { allVf, noteVf, v2Vf } = build(staveY, vctx);
        // ties & slurs
        const ties = [];
        // VexFlow draws a tie only across the gap between the two noteheads: on tightly spaced notes that is ~4px and
        // invisible (readers and OCR then see two separate notes). Start/end the arc inside the noteheads instead.
        const TIE_REACH = dc.tieReach;
        const addTie = (a, b) => {
          if (!a && !b) return;
          const t = new VF.StaveTie({ first_note: a, last_note: b, first_indices: [0], last_indices: [0] });
          if (a) t.render_options.first_x_shift = -TIE_REACH;
          if (b) t.render_options.last_x_shift = TIE_REACH;
          ties.push(t);
        };
        if (state.pendingTie && allVf.length) { addTie(undefined, allVf[0]); state.pendingTie = false; }
        if (state.pendingSlur && allVf.length) {
          const endNote = state.pendingSlur;
          const list = noteVf.get(endNote);
          const curve = new VF.Curve(undefined, list ? list[0] : allVf[0], { cps: [{ x: 0, y: 10 }, { x: 0, y: 10 }] });
          curve.setContext(vctx).draw();
          if (list) state.pendingSlur = null;
        }
        const tieVoice = (map) => map.forEach((list, n) => {
          for (let i = 0; i + 1 < list.length; i++) if (n.kind === 'note') addTie(list[i], list[i + 1]);
          if (n.tie && n.kind === 'note') {
            const nx = n._next;
            if (nx && map.has(nx)) addTie(list[list.length - 1], map.get(nx)[0]);
            else if (map === noteVf) { addTie(list[list.length - 1], undefined); state.pendingTie = true; }
          }
          if (n.slurStart && n._slurEnd) {
            const endList = map.get(n._slurEnd);
            const c = new VF.Curve(list[0], endList ? endList[endList.length - 1] : undefined, { cps: [{ x: 0, y: 10 }, { x: 0, y: 10 }] });
            c.setContext(vctx).draw();
            if (!endList && map === noteVf) state.pendingSlur = n._slurEnd;
          }
        });
        tieVoice(noteVf); tieVoice(v2Vf);
        ties.forEach(t => t.setContext(vctx).draw());
        // move VexFlow output into our group (scaled)
        const vsvg = holder.querySelector('svg');
        const vg = S.group(g, { class: 'vf', transform: `scale(${k})` });
        ['stroke', 'stroke-width', 'fill', 'stroke-dasharray', 'font-family', 'font-size', 'font-weight', 'font-style'].forEach(a => { const v = vsvg.getAttribute(a); if (v) vg.setAttribute(a, v); });
        Array.from(vsvg.childNodes).forEach(c => vg.appendChild(c));
        // overlay: chords, lyrics, directions, voltas (page px)
        const over = S.group(g, { class: 'overlay' });
        let lastChordRight = -1e9;
        const dirOcc = []; // chord labels and directions above this system: [{x0, x1, row}]
        const diagItems = [];
        const noteX = (sn) => sn.getAbsoluteX() * k;
        const xOfTick = (m, tick) => {
          const notes = m.notes;
          for (let i = 0; i < notes.length; i++) {
            const n = notes[i];
            const list = noteVf.get(n);
            const x0 = noteX(list[0]);
            if (tick < n.tick + n.ticks || i === notes.length - 1) {
              if (tick <= n.tick) return x0;
              const x1 = i + 1 < notes.length ? noteX(noteVf.get(notes[i + 1])[0]) : m._x + m._w - 8;
              if (list.length > 1) {
                let acc = n.tick;
                const d = vfDurations(n.ticks);
                for (let j = 0; j < list.length; j++) {
                  const tk = ticksOf(d[j]);
                  if (tick < acc + tk) {
                    const xa = noteX(list[j]);
                    const xb = j + 1 < list.length ? noteX(list[j + 1]) : x1;
                    return xa + (tick - acc) / tk * (xb - xa);
                  }
                  acc += tk;
                }
              }
              return x0 + (tick - n.tick) / n.ticks * (x1 - x0);
            }
          }
          return m._x + m._w - 8;
        };
        measures.forEach((m, mi) => {
          const ml = midLabels.get(m), mdc = dcOf(m), mVerses = measureVerses(m, line);
          if (ml && !ml.note) putLabel(m._x + 2, ml.name, ml.src); // a section that starts on this barline (縮成一頁)
          m.chords.forEach(ch => {
            const label = mdc.label(ch.parsed);
            const cw = S.measure(label, 14, S.FONT_CHORD, 'bold');
            let cx = ch.atEnd ? m._x + m._w - cw - 6 : xOfTick(m, ch.tick) - 2;
            if (cx < lastChordRight + 5) cx = lastChordRight + 5;
            if (cx + cw > CONTENT_W + 2) cx = Math.max(lastChordRight + 3, CONTENT_W + 2 - cw);
            ch._x = cx;
            ch._pos = { page: pageIdx, x: cx + PAGE.mx, y: pageY + PAGE.mt + top + STAFF.chordY };
            lastChordRight = cx + chordText(over, cx, STAFF.chordY, label, { halo: true });
            dirOcc.push({ x0: cx, x1: lastChordRight, row: 0 });
            if (diagRow) diagItems.push(diagramItem(cx, ch, mdc, song, opts));
          });
          drawDirections(over, placeDirections(m.directions, m._x, m._x + m._w, t => xOfTick(m, t), dirOcc, (d, ds) => ds.size, 'staff'), STAFF.chordY, 13);
          m.directions.forEach(d => {
            const ds = dirStyle(d, 'staff');
            if (d.kind === 'breath') { S.text(over, xOfTick(m, d.tick) - 4, staveY + 6 * k, ds.text, { size: ds.size, weight: 'bold', family: S.FONT_SERIF }); return; }
            if (ds.dyn) { S.text(over, xOfTick(m, d.tick), staveY + 40 * k + 13, ds.text, { size: ds.size, weight: 'bold', italic: true, family: S.FONT_SERIF }); return; }
          });
          if (m.volta) {
            const y = staveY - 14;
            const x0 = m._x + (mi === 0 ? m._stave.getNoteStartX() * k - m._x - 10 : 2), x1 = m._x + m._w - 2;
            if (!m.voltaCont) S.line(over, x0, y, x0, y + 10); S.line(over, m.voltaCont && mi > 0 ? m._x : x0, y, x1, y);
            if (m.barEnd === ':|' || m.barEnd === '||' || m.barEnd === '|]') S.line(over, x1, y, x1, y + 10);
            if (!m.voltaCont) S.text(over, x0 + 4, y + 9, m.volta, { size: 10, weight: 'bold' });
          }
          if (patRow) drawPatternRow(over, [m], lyricY - patRow - 2, opts.pattern, (mm, t) => xOfTick(mm, t) + 5.5 * k, song);
          m._box = { page: pageIdx, x0: m._x + PAGE.mx + (mi === 0 ? 0 : 0), x1: m._x + m._w + PAGE.mx, top: pageY + PAGE.mt + top + 2, bottom: pageY + PAGE.mt + h - 2, view: 'staff' }; // below the diagram band: the margin marks (✓) keep their place above the chord names
          m.notes.forEach(n => {
            const list = noteVf.get(n);
            const nx = noteX(list[0]) + 5.5 * k;
            n._pos = { page: pageIdx, x: nx + PAGE.mx, y: pageY + PAGE.mt + top + staveY + 20 * k, sysTop: pageY + PAGE.mt, sysH: h, staveTop: pageY + PAGE.mt + top + staveY, staveH: 40 * k, headY: pageY + PAGE.mt + top + (list[0].getYs ? list[0].getYs()[0] * k : staveY + 20 * k), w: Math.max(14, (n._slot ? n._slot.total : 20) * (mw.scale || 1)) };
            if (n === startNote) putLabel(nx - 8, sectionName, ctx.sectionSrc);
            if (ml && n === ml.note) putLabel(nx - 8, ml.name, ml.src);   // … or on its first worded note after a pickup
            n._lyricPos = [];
            if (opts.showLyrics !== false && n.kind === 'note') for (let vi = 0; vi < mVerses; vi++) {
              const l = n.lyric && n.lyric[vi];
              const y = lyricY + vi * vGap;
              n._lyricPos[vi] = { page: pageIdx, x: nx + PAGE.mx, y: pageY + PAGE.mt + top + y, size: LYRIC_PX };
              if (!l) continue;
              if (l.text) S.text(over, nx, y, l.text, { size: LYRIC_PX, anchor: 'middle' });
              else if (l.ext) S.line(over, nx - 6, y - 4, nx + 6, y - 4, { width: 0.8 });
            }
          });
          // second-voice lyrics (grey) on the lyric row
          const kIdx = line.measures.indexOf(m);
          if (v2 && v2.measures[kIdx]) v2.measures[kIdx].notes.forEach(n => {
            const list = v2Vf.get(n); if (!list) return;
            const nx = noteX(list[0]) + 5.5 * k;
            n._pos = { page: pageIdx, x: nx + PAGE.mx, y: pageY + PAGE.mt + top + staveY + 20 * k, sysTop: pageY + PAGE.mt, sysH: h };
            if (opts.showLyrics !== false && n.lyric && n.lyric[0] && n.lyric[0].text) S.text(over, nx, lyricY, n.lyric[0].text, { size: 13, anchor: 'middle', fill: '#555' });
          });
        });
        if (diagRow) drawDiagramBand(over, diagItems, measures, opts, 8); // 和弦名＋按法圖: first occurrence of each chord in this row, never two diagrams on top of each other
        if (ovf && opts.showLyrics !== false) drawLyricOverflow(over, mw.widths.reduce((a, b) => a + b, 0), vi => lyricY + vi * vGap, ovf, line);
        // ottava (8va / 8vb) brackets, one run per line: the file keeps sounding pitch, the staff shows it an octave in and marks it
        {
          let run = null;
          const flushRun = () => { if (!run) return; const up = run.ott > 0; const y = up ? staveY - 10 : staveY + 40 * k + 14; const x0 = run.x0 - 6, x1 = run.x1 + 9; S.text(over, x0, y, up ? '8va' : '8vb', { size: 10, italic: true, weight: 'bold' }); S.line(over, x0 + 22, y - 3, x1, y - 3, { width: 0.8, dash: '4,3' }); S.line(over, x1, y - 3, x1, y - 3 + (up ? 5 : -5), { width: 0.8 }); run = null; };
          measures.forEach(m => m.notes.forEach(n => {
            const list = noteVf.get(n); if (!list) return;
            const nx = noteX(list[0]);
            if (n.ottava) { if (run && run.ott === n.ottava) run.x1 = nx; else { flushRun(); run = { ott: n.ottava, x0: nx, x1: nx }; } }
            else flushRun();
          }));
          flushRun();
        }
      },
    };
  }
  /** VexFlow keys of a note (stacked notes → chord), written an octave in under an 8va/8vb line */
  function noteVfKeys(n, key) {
    const sh = n.ottava || 0;
    const ps = [{ degree: n.degree, acc: n.acc, oct: n.oct }].concat(n.stacked || []);
    return ps.map(p => T.degreeToPitch(key, p.degree, p.acc, (p.oct || 0) - sh)).sort((a, b) => a.midi - b.midi).map(p => p.vfKey);
  }
  const ARTIC_VF = { staccato: 'a.', accent: 'a>', fermata: 'a@a' };
  /** articulations (! * ^) and grace notes ({g …}) on a VexFlow note */
  function addStaffOrnaments(VF, sn, n, key) {
    (n.artic || []).forEach(a => {
      if (!ARTIC_VF[a] || !VF.Articulation) return;
      try { const ar = new VF.Articulation(ARTIC_VF[a]); if (ar.setPosition && VF.Modifier && VF.Modifier.Position) ar.setPosition(VF.Modifier.Position.ABOVE); sn.addModifier(ar, 0); } catch (e) { }
    });
    if (n.grace && n.grace.length && VF.GraceNote && VF.GraceNoteGroup) {
      try {
        const gs = n.grace.map(g => new VF.GraceNote({ keys: noteVfKeys(g, key), duration: (g.underscores || 1) >= 2 ? '16' : '8', slash: n.grace.length === 1 }));
        const grp = new VF.GraceNoteGroup(gs, true);
        if (gs.length > 1 && grp.beamNotes) grp.beamNotes();
        sn.addModifier(grp, 0);
      } catch (e) { }
    }
  }
  /** direction text and style: dynamics bold italic serif, <=80> as ♩=80, breath mark */
  function dirStyle(d, view) {
    if (d.kind === 'tempo') return { text: '♩=' + d.bpm, italic: false, weight: 'bold', size: 11.5 };
    if (d.kind === 'breath') return { text: view === 'jianpu' ? '∨' : '’', italic: false, weight: 'bold', size: 15 };
    if (d.kind === 'dynamic') return { text: d.text, italic: true, weight: 'bold', size: 13, dyn: true };
    return { text: d.text, italic: true, weight: 'bold', size: 12 };
  }
  /* structure directions above the chord row. D.S./D.C./Fine (and their "al …" forms) end a measure: right-aligned to its
     closing barline wherever they were written in the measure. Segno / Coda / To Coda are drawn as the real 𝄋 / ⊕ signs
     (SVG paths, no music font needed) at their tick. Every direction gets a row (0 = chord row, 1, 2 = above it) where its
     box overlaps no chord label and no other direction of the same system. */
  const END_DIR_RE = /^(Fine|D\.[SC]\.(\s*al\s*(Fine|Coda))?)$/i;
  function dirSign(d) {
    if (/^segno$/i.test(d.text)) return 'segno';
    if (/^coda$/i.test(d.text)) return 'coda';
    if (/^to\s*coda$/i.test(d.text)) return 'tocoda';
    return null;
  }
  /** label + glyph of a direction: Segno → sign only; Coda → ⊕ Coda; To Coda → To Coda ⊕ */
  function dirParts(d, ds) {
    const sign = dirSign(d);
    const SW = 13; // sign box width
    if (sign === 'segno') return { sign, text: '', signW: SW, signFirst: true };
    if (sign === 'coda') return { sign, text: ds.text, signW: SW, signFirst: true };
    if (sign === 'tocoda') return { sign, text: ds.text, signW: SW, signFirst: false };
    return { sign: null, text: ds.text, signW: 0 };
  }
  function dirAtEnd(d) { return !!d.atEnd || (d.kind === 'structure' && END_DIR_RE.test(d.text.trim())); }
  /** place the drawn (non-breath, non-dynamic) directions of one measure.
   *  mL/mR = measure x range, xOf(tick) → x, occupied = [{x0, x1, row}] of this system (chords are row 0; gets the new
   *  boxes pushed), size(d) = font size. Returns [{d, x0, x1, row, parts}] — pure, testable. */
  function placeDirections(dirs, mL, mR, xOf, occupied, sizeOf, view) {
    const out = [];
    const list = dirs.filter(d => d.kind !== 'breath' && d.kind !== 'dynamic');
    // start-anchored first (left to right), end-anchored last so they take the barline corner
    const order = list.filter(d => !dirAtEnd(d)).sort((a, b) => a.tick - b.tick).concat(list.filter(dirAtEnd));
    order.forEach(d => {
      const ds = dirStyle(d, view);
      const parts = dirParts(d, ds);
      const size = sizeOf(d, ds);
      const w = (parts.text ? S.measure(parts.text, size, S.FONT_SERIF, 'bold') * 1.05 : 0) + parts.signW + (parts.text && parts.signW ? 3 : 0);
      let x0;
      if (dirAtEnd(d)) x0 = mR - 4 - w;
      else x0 = Math.max(mL + 4, Math.min(xOf(d.tick) - (parts.signFirst && parts.sign ? parts.signW / 2 : 0), mR - 4 - w));
      x0 = Math.max(mL + 2, x0);
      const x1 = x0 + w;
      let row = 0;
      while (row < 3 && occupied.some(o => o.row === row && o.x0 < x1 + 2 && o.x1 > x0 - 2)) row++;
      if (row === 3) row = 2;
      occupied.push({ x0, x1, row, d });
      out.push({ d, x0, x1, row, parts, size, ds });
    });
    return out;
  }
  /** draw a 𝄋 segno / ⊕ coda sign; (cx, cy) = centre */
  function drawSign(g, kind, cx, cy) {
    if (kind === 'segno') {
      S.path(g, `M${cx + 3.6},${cy - 4.6} C${cx + 2.6},${cy - 6.6} ${cx - 3.8},${cy - 6.2} ${cx - 3.2},${cy - 2.6} C${cx - 2.6},${cy + 0.2} ${cx + 3.6},${cy - 0.8} ${cx + 3.4},${cy + 2.8} C${cx + 3.2},${cy + 6.2} ${cx - 2.8},${cy + 6.6} ${cx - 3.8},${cy + 4.4}`, { width: 1.7, cap: 'round' });
      S.line(g, cx - 4.6, cy + 5.6, cx + 4.6, cy - 5.6, { width: 1 });
      S.circle(g, cx - 3.9, cy + 1.2, 1.05); S.circle(g, cx + 3.9, cy - 1.2, 1.05);
    } else {
      S.el('ellipse', { cx, cy, rx: 3.6, ry: 4.6, fill: 'none', stroke: '#111', 'stroke-width': 1.5 }, g);
      S.line(g, cx - 6.2, cy, cx + 6.2, cy, { width: 1 });
      S.line(g, cx, cy - 6.6, cx, cy + 6.6, { width: 1 });
    }
  }
  /** draw placed directions; y0 = chord row baseline, step = px per row */
  function drawDirections(g, placed, y0, step) {
    placed.forEach(p => {
      const y = y0 - p.row * step;
      const { parts } = p;
      let x = p.x0;
      const sign = () => { drawSign(g, parts.sign === 'tocoda' ? 'coda' : parts.sign, x + parts.signW / 2, y - 4.5); x += parts.signW + 3; };
      if (parts.sign && parts.signFirst) sign();
      if (parts.text) { const t = S.text(g, x, y, parts.text, { size: p.size, weight: p.ds.weight, italic: p.ds.italic, family: S.FONT_SERIF }); t.setAttribute('class', 'dir'); x += S.measure(parts.text, p.size, S.FONT_SERIF, 'bold') * 1.05 + 3; }
      if (parts.sign && !parts.signFirst) sign();
    });
  }
  function ticksOf(d) { const base = { w: 192, h: 96, q: 48, '8': 24, '16': 12, '32': 6, '64': 3 }[d.dur]; return d.dots ? base * 1.5 : base; }

  /* ------------------------------------------------------------------ */
  /* pattern row: strum arrows / arpeggio letters under the notes          */
  const PAT = { h: 19 };
  const STRUM_SYM = { D: '↓', U: '↑', B: 'B', b: 'b', X: '×', '-': '·' };
  function patternSlotTicks(pattern, tsig) { return (tsig.den === 8 ? Q / 2 : Q) / (pattern.spb || 2); }
  /** give every note enough horizontal room for the pattern slots it spans (jianpu) */
  function applyPatternNeeds(measures, pattern, song, perSlot) {
    measures.forEach(m => {
      const tsig = m.time || song.time;
      m.notes.forEach(n => { n._patNeed = 0; });
      if (!pattern) return;
      const st = patternSlotTicks(pattern, tsig);
      m.notes.forEach(n => {
        let c = 0; for (let t = Math.ceil(n.tick / st) * st; t < n.tick + n.ticks - 0.5; t += st) c++;
        n._patNeed = c >= 1 ? c * perSlot + 2 : 0;
      });
    });
  }
  /** draw one line's pattern row. xOf(m, tick) → x in block px. y = text baseline. */
  function drawPatternRow(g, measures, y, pattern, xOf, song) {
    if (!pattern || !pattern.tokens || !pattern.tokens.length) return;
    const isArp = pattern.kind === 'arp';
    measures.forEach(m => {
      const tsig = m.time || song.time;
      const mTicks = Math.max(m.ticks || 0, tsig.num * (Q * 4 / tsig.den));
      const st = patternSlotTicks(pattern, tsig);
      const nSlots = Math.max(1, Math.round(mTicks / st));
      const size = pattern.spb >= 4 ? 9 : 10.5;
      const slots = [];
      for (let i = 0; i < nSlots; i++) {
        const tok = pattern.tokens[i % pattern.tokens.length];
        const tick = i * st;
        const x = xOf(m, tick);
        slots.push({ tick, x, tok });
        const sym = isArp ? tok : (STRUM_SYM[tok] || tok);
        const accent = pattern.acc && pattern.acc.includes(i % pattern.tokens.length);
        S.text(g, x, y, sym, { size: isArp ? size : size + 1, anchor: 'middle', weight: accent ? 'bold' : 'normal', fill: tok === '-' ? '#999' : (isArp ? '#1a4f8a' : '#8a2a1a'), family: isArp ? S.FONT_CHORD : S.FONT_SANS });
      }
      // link marks: slots that belong to one melody note (a held note = several picks / strums)
      m.notes.forEach(n => {
        if (n.kind === 'rest' || n.implicit) return;
        const inside = slots.filter(sl => sl.tick >= n.tick && sl.tick < n.tick + n.ticks - 0.5);
        if (inside.length < 2) return;
        const xa = inside[0].x - 4, xb = inside[inside.length - 1].x + 4, yy = y + 3;
        S.path(g, `M${xa},${yy - 3} L${xa},${yy} L${xb},${yy} L${xb},${yy - 3}`, { width: 0.8, stroke: '#1a4f8a' });
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* JIANPU                                                               */
  const JP = { chordY: 16, baseY: 48, lyricY: 76, verseGap: 18, bottom: 10, digitSize: 19 };
  const DIGIT_FONT = "'Times New Roman', 'Noto Serif TC', 'Noto Serif CJK TC', serif";

  function jianpuSystemBlock(song, line, measures, ctx) {
    const { dc, opts, sectionName, state } = ctx;
    const dcOf = ctx.dcOf || (() => dc);          // the measure's own section context (key)
    const nVerses = rowVerses(measures, line);
    const patRow = opts.pattern ? PAT.h : 0;
    const extraVoices = Math.max(0, voiceList(line).length - 1);
    const lyricY0 = JP.lyricY - SPACE.jpLyricUp + patRow + extraVoices * 13;
    const h = lyricY0 + (nVerses - 1) * JP.verseGap + JP.bottom;
    const sub = { measures };
    // a section label sits in the chord row before the measure's notes; 縮成一頁 also puts later sections' labels there
    const midLabels = new Map((ctx.sectionLabels || []).map(l => [l.m, l.name]));
    const midSrc = new Map((ctx.sectionLabels || []).map(l => [l.m, l.src]));
    const extras = measures.map((m, i) => (i === 0 && sectionName ? S.measure(sectionName, 12, S.FONT_SANS, 'bold') + 20 : midLabels.has(m) ? S.measure(midLabels.get(m), 12, S.FONT_SANS, 'bold') + 20 : 0));
    const v2 = line.v2 && line.v2.measures && line.v2.measures.length ? line.v2 : null;
    applyV2Needs(line, measures);
    applyPatternNeeds(measures, opts.pattern, song, 14);
    const ovf = lyricOverflow(line, measures);
    const mw = measureWidths(sub, CONTENT_W - (ovf ? ovf.w : 0), 'jianpu', extras);
    // every measure's inner width (minus the 8 + 6 px drawn around the notes) holds its notes' minimum widths → no overlap
    const fitsInner = measures.every((m, mi) => mw.widths[mi] - 14 - (extras[mi] || 0) >= m.notes.reduce((a, n) => a + n._slot.min, 0) - 0.5);
    // a direction drawn above the chord row (at the measure end, or where a chord is) reaches ~8px above the system: keep
    // that room so it never runs into the lyrics of the system above
    // (placeDirections may lift a direction a row whenever it shares the measure with a chord, a label or another direction)
    const raised = measures.some((m, mi) => { const n = m.directions.filter(d => d.kind !== 'breath' && d.kind !== 'dynamic').length; return n > 0 && (m.chords.length || n > 1 || midLabels.has(m) || (mi === 0 && sectionName)); });
    // 和弦名＋按法圖: a band for the guitar diagrams above the chord row, added before drawing (it also holds the raised
    // directions, so no extra head then); everything below — and every page position — moves down by it
    const diagBand = diagramRowExtra(measures, dc, song, opts, JP.chordY - 14, dcOf);
    const head = diagBand || (raised ? 8 : 0);
    return {
      h: h + head,
      fitsInner,
      draw(g0, pageIdx, pageY0) {
        const g = head ? S.group(g0, { transform: `translate(0,${head})` }) : g0, pageY = pageY0 + head;
        const diagItems = [];
        const base = JP.baseY;
        let x = 0;
        const dirOcc = []; // chord labels, section labels and directions above this system: [{x0, x1, row}]
        if (sectionName) { const w = sectionLabelBox(g, 0, JP.chordY, sectionName, ctx.sectionSrc); dirOcc.push({ x0: 0, x1: w, row: 0 }); }
        const notePos = new Map();
        let lastChordRight = -1e9;
        measures.forEach((m, mi) => {
          const w = mw.widths[mi];
          const x0 = x, x1 = x + w;
          const mdc = dcOf(m), mVerses = measureVerses(m, line);
          const extraL = extras[mi] || 0;
          // barline at start
          drawBar(g, x0, base, (mi === 0 && m.barStart === '|') ? null : m.barStart, true);
          if (midLabels.has(m)) dirOcc.push({ x0: x0 + 4, x1: x0 + 4 + sectionLabelBox(g, x0 + 4, JP.chordY, midLabels.get(m), midSrc.get(m)), row: 0 });
          if (m.timeChange) S.text(g, x0 + 4 + extraL, base - 1, `${m.time.num}/${m.time.den}`, { size: 11, weight: 'bold', family: DIGIT_FONT });
          // layout notes inside
          const innerL = x0 + 8 + extraL, innerR = x1 - 6;
          m._jL = innerL; m._jR = innerR;
          const slotsTotal = m.notes.reduce((a, n) => a + n._slot.total, 0) || 1;
          const scale = (innerR - innerL) / slotsTotal;
          const alloc = jianpuAlloc(m.notes, innerR - innerL);  // null = proportional (as always); else no note below its minimum
          let cx = innerL;
          m.notes.forEach((n, ni) => {
            const total = alloc ? alloc[ni] : n._slot.total * scale;
            const headW = alloc ? Math.min(total, Math.max(n._slot.head * total / n._slot.total, n._slot.min - (n.ext || 0) * 8)) : Math.min(total, n._slot.head * scale);
            const center = cx + headW / 2;
            n._jx = center;
            n._jExt = [];
            n._jEnd = cx + total;
            if (n.ext) {
              const extW = (total - headW) / n.ext;
              let ex = cx + headW;
              for (let e = 0; e < n.ext; e++) { n._jExt.push(ex + extW / 2); ex += extW; }
            }
            notePos.set(n, center);
            cx += total;
            n._pos = { page: pageIdx, x: center + PAGE.mx, y: pageY + PAGE.mt + base - 7, sysTop: pageY + PAGE.mt, sysH: h, headY: pageY + PAGE.mt + base - 7, w: Math.max(14, headW) };
            drawJianpuNote(g, n, center, base, mdc);
          });
          m._box = { page: pageIdx, x0: x0 + PAGE.mx, x1: x1 + PAGE.mx, top: pageY + PAGE.mt + 2, bottom: pageY + PAGE.mt + h - 2, view: 'jianpu' };
          // beat underlines
          drawUnderlines(g, m, base);
          // chords
          m.chords.forEach(ch => {
            const label = mdc.label(ch.parsed);
            let cx2;
            if (ch.atEnd) cx2 = x1 - S.measure(label, 13, S.FONT_CHORD, 'bold') - 4;
            else cx2 = jxOfTick(m, ch.tick) - 5;
            if (cx2 < lastChordRight + 5) cx2 = lastChordRight + 5;
            const cw = S.measure(label, 13, S.FONT_CHORD, 'bold');
            if (cx2 + cw > CONTENT_W + 2) cx2 = Math.max(lastChordRight + 3, CONTENT_W + 2 - cw);
            ch._pos = { page: pageIdx, x: cx2 + PAGE.mx, y: pageY + PAGE.mt + JP.chordY };
            lastChordRight = cx2 + chordText(g, cx2, JP.chordY, label, { size: 13, halo: true });
            dirOcc.push({ x0: cx2, x1: lastChordRight, row: 0 });
            if (diagBand) diagItems.push(diagramItem(cx2, ch, mdc, song, opts));
          });
          drawDirections(g, placeDirections(m.directions, x0, x1, t => jxOfTick(m, t), dirOcc, (d, ds) => ds.size, 'jianpu'), JP.chordY, 12);
          m.directions.forEach(d => {
            const ds = dirStyle(d, 'jianpu');
            if (d.kind === 'breath') S.text(g, jxOfTick(m, d.tick) - 6, base - 18, ds.text, { size: 12, weight: 'bold' });
          });
          if (m.volta) {
            const y = base - 26;
            if (!m.voltaCont) S.line(g, x0 + 2, y, x0 + 2, y + 9); S.line(g, m.voltaCont ? x0 : x0 + 2, y, x1 - 2, y);
            if (m.barEnd === ':|' || m.barEnd === '||') S.line(g, x1 - 2, y, x1 - 2, y + 9);
            if (!m.voltaCont) S.text(g, x0 + 6, y + 8, m.volta, { size: 10, weight: 'bold' });
          }
          if (patRow) drawPatternRow(g, [m], lyricY0 - patRow - 1, opts.pattern, jxOfTick, song);
          // lyrics
          if (opts.showLyrics !== false) m.notes.forEach(n => {
            n._lyricPos = [];
            if (n.kind !== 'note') return;
            for (let vi = 0; vi < mVerses; vi++) {
              const l = n.lyric && n.lyric[vi];
              const y = lyricY0 + vi * JP.verseGap;
              n._lyricPos[vi] = { page: pageIdx, x: n._jx + PAGE.mx, y: pageY + PAGE.mt + y, size: 14 };
              if (l && l.text) S.text(g, n._jx, y, l.text, { size: 14, anchor: 'middle' });
            }
          });
          drawBar(g, x1, base, m.barEnd || '|', false);
          x = x1;
        });
        if (diagBand) drawDiagramBand(g, diagItems, measures, opts, JP.chordY - 14);
        // ties / slurs (arcs above)
        const arcs = [];
        if (state.pendingTie && measures[0].notes.length) { const n = measures[0].notes[0]; arcs.push([n._jx - 14, n._jx, base, true]); state.pendingTie = false; }
        if (state.pendingSlur) { const n = state.pendingSlur; if (notePos.has(n)) { arcs.push([n._jx - 16, n._jx, base]); state.pendingSlur = null; } }
        measures.forEach(m => m.notes.forEach(n => {
          if (n.tie && n.kind === 'note') {
            const nx = n._next;
            const from = n._jExt.length ? n._jExt[n._jExt.length - 1] : n._jx;
            if (nx && notePos.has(nx)) arcs.push([from, nx._jx, base]);
            else { arcs.push([from, from + 14, base, true]); state.pendingTie = true; }
          }
          if (n.slurStart && n._slurEnd) {
            const e = n._slurEnd;
            if (notePos.has(e)) arcs.push([n._jx, e._jExt && e._jExt.length ? e._jExt[e._jExt.length - 1] : e._jx, base]);
            else { arcs.push([n._jx, CONTENT_W, base, true]); state.pendingSlur = e; }
          }
        }));
        arcs.forEach(([ax, bx, by]) => {
          const y = by - 20;
          const mid = (ax + bx) / 2;
          S.path(g, `M${ax + 3},${y} Q${mid},${y - 7} ${bx - 3},${y}`, { width: 1.1 });
        });
        // v2 (echo voice) as small row above lyrics? drawn below main digits
        voiceList(line).forEach((vk, vi) => drawV2(g, line, measures, base, dc, mw, extras, lyricY0, line.voices ? line.voices[vk] : line.v2, vi));
        if (ovf && opts.showLyrics !== false) drawLyricOverflow(g, x, vi => lyricY0 + vi * JP.verseGap, ovf, line);
      },
    };
  }

  /** jianpu note widths in a measure: proportional to the natural slots (as always) unless that leaves a note below its
   *  minimum (lyric width) — then each note gets its minimum plus a share of the rest (→ widths, or null = proportional) */
  function jianpuAlloc(notes, inner) {
    const tot = notes.reduce((a, n) => a + n._slot.total, 0);
    if (!tot) return null;
    const sc = inner / tot;
    if (notes.every(n => n._slot.total * sc >= n._slot.min - 0.01)) return null;
    const minSum = notes.reduce((a, n) => a + n._slot.min, 0);
    const flexSum = notes.reduce((a, n) => a + Math.max(0, n._slot.total - n._slot.min), 0) || 1;
    const room = inner - minSum;
    if (room <= 0) return notes.map(n => n._slot.min * inner / minSum);
    return notes.map(n => n._slot.min + Math.max(0, n._slot.total - n._slot.min) * room / flexSum);
  }
  function jxOfTick(m, tick) {
    const notes = m.notes;
    if (!notes.length) return m._jL || 0;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const isLast = i === notes.length - 1;
      if (tick < n.tick + n.ticks || isLast) {
        if (tick <= n.tick) return n._jx;
        // sub-slots: [head @ n.tick, dash0 @ n.tick+head, dash1 @ +Q, ..., end @ n.tick+n.ticks]
        const pts = [{ t: n.tick, x: n._jx }];
        (n._jExt || []).forEach((ex, k) => pts.push({ t: n.tick + n.head + k * Q, x: ex }));
        const endX = !isLast ? notes[i + 1]._jx : (n._jEnd !== undefined ? n._jEnd : (m._jR || n._jx + 20));
        pts.push({ t: n.tick + n.ticks, x: endX });
        for (let k = 0; k + 1 < pts.length; k++) {
          if (tick < pts[k + 1].t) { const f = (tick - pts[k].t) / (pts[k + 1].t - pts[k].t); return pts[k].x + f * (pts[k + 1].x - pts[k].x); }
        }
        return endX;
      }
    }
    return m._jR || 0;
  }

  function drawBar(g, x, base, type, isStart) {
    if (!type) return;
    const top = base - 15, bot = base + 4;
    const dots = (dx) => { S.circle(g, x + dx, base - 9, 1.6); S.circle(g, x + dx, base - 3, 1.6); };
    switch (type) {
      case '|': S.line(g, x, top, x, bot, { width: 1 }); break;
      case '||': S.line(g, x - 2, top, x - 2, bot, { width: 1 }); S.line(g, x + 1, top, x + 1, bot, { width: 2.2 }); break;
      case '|]': S.line(g, x - 2, top, x - 2, bot, { width: 1 }); S.line(g, x + 1, top, x + 1, bot, { width: 2.2 }); break;
      case '|:': S.line(g, x - 1, top, x - 1, bot, { width: 2.2 }); S.line(g, x + 2, top, x + 2, bot, { width: 1 }); dots(6); break;
      case ':|': S.line(g, x + 1, top, x + 1, bot, { width: 2.2 }); S.line(g, x - 2, top, x - 2, bot, { width: 1 }); dots(-6); break;
      case ':|:': S.line(g, x, top, x, bot, { width: 2.2 }); S.line(g, x - 3, top, x - 3, bot, { width: 1 }); S.line(g, x + 3, top, x + 3, bot, { width: 1 }); dots(-7); dots(7); break;
      default: S.line(g, x, top, x, bot, { width: 1 });
    }
  }

  function drawJianpuNote(g, n, cx, base, dc) {
    const size = JP.digitSize;
    let topY = base - 17;
    if (n.kind === 'slash') { S.text(g, cx, base, '／', { size: size - 2, anchor: 'middle', family: DIGIT_FONT, weight: 'bold' }); }
    else if (n.kind === 'x') { S.text(g, cx, base, '×', { size: size - 2, anchor: 'middle', family: DIGIT_FONT, weight: 'bold' }); }
    else if (n.kind === 'note' && n.stacked && n.stacked.length) {
      // stacked notes: digits stacked upwards, lowest pitch on the line
      const all = [{ degree: n.degree, acc: n.acc, oct: n.oct }].concat(n.stacked)
        .map(p => ({ p, midi: T.degreeToPitch(dc.soundKey, p.degree, p.acc, p.oct).midi })).sort((a, b) => a.midi - b.midi);
      all.forEach((it, i) => {
        const pd = dc.jpNote(Object.assign({ kind: 'note' }, it.p));
        const y = base - i * 13;
        S.text(g, cx, y, String(pd.degree), { size: i ? size - 5 : size, anchor: 'middle', family: DIGIT_FONT, weight: 'bold' });
        if (pd.acc) S.text(g, cx - 7, y - 8, pd.acc === '#' ? '♯' : '♭', { size: 9, anchor: 'middle' });
        if (pd.oct > 0) for (let k = 0; k < pd.oct; k++) S.circle(g, cx + 6.5, y - 12 - k * 3.6, 1.3);
        if (pd.oct < 0 && i > 0) for (let k = 0; k < -pd.oct; k++) S.circle(g, cx + 6.5, y + 1 + k * 3.6, 1.3);
        if (pd.oct < 0 && i === 0) { const lines = n.underscores || 0; for (let k = 0; k < -pd.oct; k++) S.circle(g, cx, base + 6 + lines * 3.4 + k * 4.5, 1.7); }
      });
      if (n.dots) S.circle(g, cx + 8.5, base - 4, 1.5);
      topY = base - (all.length - 1) * 13 - 17;
    }
    else {
      const d = dc.jpNote(n);
      const digit = n.kind === 'rest' ? '0' : String(d.degree);
      S.text(g, cx, base, digit, { size, anchor: 'middle', family: DIGIT_FONT, weight: 'bold' });
      if (d.acc) S.text(g, cx - 7, base - 9, d.acc === '#' ? '♯' : '♭', { size: 10, anchor: 'middle' });
      // octave dots
      const lines = n.underscores || 0;
      if (n.kind === 'note' && d.oct > 0) for (let i = 0; i < d.oct; i++) S.circle(g, cx, base - 17 - i * 4.5, 1.7);
      if (n.kind === 'note' && d.oct < 0) for (let i = 0; i < -d.oct; i++) S.circle(g, cx, base + 6 + lines * 3.4 + i * 4.5, 1.7);
      if (n.dots) S.circle(g, cx + 8.5, base - 4, 1.5);
      if (n.kind === 'note' && d.oct > 0) topY -= d.oct * 4.5;
    }
    // grace notes: small digits up-left of the note, underlined (they take no time)
    if (n.grace && n.grace.length) {
      const gw = 7;
      n.grace.forEach((gr, i) => {
        const gd = dc.jpNote(Object.assign({ kind: 'note' }, gr));
        const gx = cx - 10 - (n.grace.length - 1 - i) * gw;
        S.text(g, gx, base - 10, String(gd.degree), { size: 10, anchor: 'middle', family: DIGIT_FONT, weight: 'bold' });
        if (gd.oct > 0) S.circle(g, gx, base - 19, 1);
        if (gd.oct < 0) S.circle(g, gx, base - 6, 1);
        for (let u = 0; u < Math.max(1, gr.underscores || 1); u++) S.line(g, gx - 3, base - 7.5 + u * 2.2, gx + 3, base - 7.5 + u * 2.2, { width: 0.8 });
      });
    }
    // articulations above the digit: ▾ staccato, > accent, 𝄐 fermata
    (n.artic || []).forEach((a, i) => {
      const y = topY - 2 - i * 9;
      if (a === 'staccato') S.path(g, `M${cx - 2.2},${y - 5} L${cx + 2.2},${y - 5} L${cx},${y} Z`, { fill: '#111', width: 0.5 });
      else if (a === 'accent') S.text(g, cx, y, '>', { size: 11, anchor: 'middle', weight: 'bold' });
      else if (a === 'fermata') S.text(g, cx, y + 1, '𝄐', { size: 15, anchor: 'middle' });
    });
    // extension dashes
    (n._jExt || []).forEach(ex => S.line(g, ex - 5.5, base - 5.5, ex + 5.5, base - 5.5, { width: 1.6 }));
  }

  function drawUnderlines(g, m, base) {
    // group consecutive underlined notes within the same beat
    const notes = m.notes;
    let i = 0;
    while (i < notes.length) {
      const n = notes[i];
      if (!(n.underscores >= 1)) { i++; continue; }
      const beat = Math.floor(n.tick / Q);
      let j = i;
      while (j + 1 < notes.length && notes[j + 1].underscores >= 1 && Math.floor(notes[j + 1].tick / Q) === beat && !(notes[j].ext)) j++;
      const grp = notes.slice(i, j + 1);
      const xa = grp[0]._jx - 6, xb = grp[grp.length - 1]._jx + 6;
      S.line(g, xa, base + 3.2, xb, base + 3.2, { width: 1.2 });
      // second & third lines for sub-groups
      for (let lvl = 2; lvl <= 3; lvl++) {
        let k = 0;
        while (k < grp.length) {
          if (grp[k].underscores >= lvl) {
            let l = k;
            while (l + 1 < grp.length && grp[l + 1].underscores >= lvl) l++;
            S.line(g, grp[k]._jx - 6, base + 3.2 + (lvl - 1) * 3.4, grp[l]._jx + 6, base + 3.2 + (lvl - 1) * 3.4, { width: 1.2 });
            k = l + 1;
          } else k++;
        }
      }
      i = j + 1;
    }
  }

  /** voices with measures (v2…v9), in order */
  function voiceList(line) {
    const vs = line.voices ? Object.keys(line.voices).sort() : (line.v2 ? ['v2'] : []);
    return vs.filter(k => { const v = line.voices ? line.voices[k] : line.v2; return v && v.measures && v.measures.length; });
  }
  function drawV2(g, line, measures, base, dc, mw, extras, lyricY, voice, vIdx) {
    // second (third…) voice: small digits under the main row, aligned by tick; v2 lyrics go on the lyric row
    const v2 = voice || line.v2;
    vIdx = vIdx || 0;
    const y = base + 17 + vIdx * 13;
    measures.forEach(m => {
      const k = line.measures.indexOf(m);
      const vm = v2.measures[k];
      if (!vm) return;
      vm.notes.forEach(n => {
        const x = jxOfTick(m, n.tick);
        n._jx = x; n._jExt = [];
        if (n.kind === 'rest') return; // v2 rests are silent placeholders
        const d = dc.jpNote(n);
        const digit = String(d.degree);
        S.text(g, x, y, digit, { size: 12, anchor: 'middle', family: DIGIT_FONT, weight: 'bold', fill: '#555' });
        if (d.acc) S.text(g, x - 6, y - 7, d.acc === '#' ? '♯' : '♭', { size: 8, anchor: 'middle', fill: '#555' });
        if (d.oct > 0) for (let i = 0; i < d.oct; i++) S.circle(g, x, y - 11 - i * 3.5, 1.3, { fill: '#555' });
        if (d.oct < 0) for (let i = 0; i < -d.oct; i++) S.circle(g, x, y + 4 + (n.underscores || 0) * 2.6 + i * 3.5, 1.3, { fill: '#555' });
        for (let u = 1; u <= (n.underscores || 0); u++) S.line(g, x - 4, y + 2 + (u - 1) * 2.6, x + 4, y + 2 + (u - 1) * 2.6, { width: 1, stroke: '#555' });
        for (let e = 0; e < (n.ext || 0); e++) { const ex = jxOfTick(m, n.tick + n.head + e * Q); n._jExt.push(ex); S.line(g, ex - 4, y - 4, ex + 4, y - 4, { width: 1.2, stroke: '#555' }); }
        if (!vIdx && n.lyric && n.lyric[0] && n.lyric[0].text) S.text(g, x, lyricY || JP.lyricY, n.lyric[0].text, { size: 13, anchor: 'middle', fill: '#555' });
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* CHORD CHART (chords over lyrics)                                     */
  const CH = { lyricSize: 15, chordSize: 13, diagramW: 40 };

  /** Build chord/lyric segments from a melody line */
  function melodyToSegments(line, dc) {
    const NB = ' ';
    const segs = [];
    let cur = { chord: null, text: '' };
    const flush = () => { if (cur.chord !== null || cur.text) segs.push(cur); };
    const lineHasLyric = line.measures.some(m => m.notes.some(n => n.lyric && n.lyric[0] && n.lyric[0].text));
    if (!lineHasLyric) {
      // instrumental line: | Bm7 | G | D | A |
      line.measures.forEach((m, mi) => {
        segs.push({ chord: null, text: (m.barStart === '|:' ? '|:' : '|') + NB });
        m.chords.forEach((c, ci) => { segs.push({ chord: null, inline: dc.label(c.parsed), raw: dc.labelRaw(c.parsed), text: '', ch: c }); segs.push({ chord: null, text: NB + (ci < m.chords.length - 1 ? NB : '') }); });
        if (!m.chords.length) segs.push({ chord: null, text: NB + NB + NB + NB });
        if (mi === line.measures.length - 1) segs.push({ chord: null, text: m.barEnd === ':|' ? ':|' : (m.barEnd === '||' ? '||' : '|') });
      });
      return segs;
    }
    line.measures.forEach((m, mi) => {
      const chords = m.chords.slice().sort((a, b) => a.tick - b.tick);
      let ci = 0;
      m.notes.forEach(n => {
        while (ci < chords.length && chords[ci].tick <= n.tick) {
          flush(); cur = { chord: dc.label(chords[ci].parsed), raw: dc.labelRaw(chords[ci].parsed), text: '', ch: chords[ci] }; ci++;
        }
        const l = n.lyric && n.lyric[0];
        if (l && l.text) {
          const latin = /^[A-Za-z0-9'’,.!?\-_]+$/.test(l.text);
          if (latin && cur.text && !/\s$/.test(cur.text) && !/-$/.test(cur.text)) cur.text += ' ';
          cur.text += l.text;
          if (latin && !/-$/.test(l.text)) cur.text += ' ';
        }
      });
      while (ci < chords.length) { flush(); cur = { chord: dc.label(chords[ci].parsed), raw: dc.labelRaw(chords[ci].parsed), text: NB, ch: chords[ci] }; ci++; }
      if (mi < line.measures.length - 1 && cur.text && !/\s$/.test(cur.text)) cur.text += ' ';
    });
    flush();
    return segs.map(s => ({ chord: s.chord, raw: s.raw, inline: s.inline, ch: s.ch, text: s.text.replace(/ +$/, (m) => m.length > 1 ? ' ' : m) }));
  }

  function chordLineBlock(segs, dc, opts, song, isFirstInSection, sectionName, sectionSrc) {
    const hid = seg => !!(opts.hiddenChords && opts.hiddenChords.size && opts.hiddenChords.has(seg.raw || rawFromLabel(seg.inline || seg.chord || '')));
    // every chord of the line switched off in the 和弦圖 panel: the line is laid out as plain names (no empty diagram row)
    const diagrams = !!opts.diagrams && segs.some(sg => (sg.inline || (sg.chord !== null && sg.chord !== undefined)) && !hid(sg));
    const digits = !opts.diagrams && !!opts.digits;
    const hasAbove = segs.some(sg => sg.chord !== null && sg.chord !== undefined);
    const inlineOnly = !hasAbove && segs.some(sg => sg.inline);
    const chordRowH = diagrams ? ((hasAbove || inlineOnly) ? 74 : 0) : (hasAbove ? (digits ? 30 : 18) : 0);
    const h = (sectionName ? 24 : 0) + chordRowH + 24;
    return {
      h,
      draw(g, pageIdx, pageY) {
        let y = 0;
        if (sectionName) { S.text(sectionSrc != null ? S.group(g, { class: 'sec-label', 'data-sec-ln': sectionSrc }) : g, 0, 15, sectionName, { size: 13, weight: 'bold', family: S.FONT_SERIF, fill: '#111' }); y = 24; }
        const lyricY = y + chordRowH + 16;
        let x = 0;
        let lastChordRight = -100;
        const mark = (seg, px) => { const pos = { page: pageIdx, x: px + PAGE.mx, y: pageY + PAGE.mt + y, sysTop: pageY + PAGE.mt, sysH: h }; if (seg.ch) seg.ch._pos = pos; if (seg.src) seg.src._pos = pos; };
        segs.forEach(seg => {
          if (seg.inline) {
            mark(seg, x);
            let adv = chordText(g, x, lyricY, seg.inline, { size: CH.chordSize + 1, fill: '#8a2a1a' });
            if (diagrams && !hid(seg)) {
              const v = C.voicing(seg.raw || rawFromLabel(seg.inline), song.meta.chords);
              const dx = Math.max(x - 10, lastChordRight + 2);
              const dims = C.drawDiagram(g, dx, y, seg.inline, v, CH.diagramW, { fingers: !!opts.fingers, nameColor: '#8a2a1a' });
              lastChordRight = dx + dims.width;
              adv = Math.max(adv, lastChordRight - x - 6);
            }
            x += adv; return;
          }
          const text = seg.text || '';
          const w = S.measure(text, CH.lyricSize, S.FONT_SANS);
          if (seg.chord !== null && seg.chord !== undefined) {
            const label = seg.chord;
            const anchorX = x; // chord starts at the first character of its text
            const isPlaceholder = !text.trim();
            mark(seg, anchorX);
            if (diagrams && hid(seg)) {
              // switched off: the name only, on the row the other chords' diagram names sit on
              const cx = Math.max(anchorX, lastChordRight + 6);
              lastChordRight = cx + chordText(g, cx, y + 10, label, { size: CH.chordSize, fill: '#8a2a1a' });
            } else if (diagrams) {
              const v = C.voicing(seg.raw || rawFromLabel(label), song.meta.chords);
              let dx = Math.max(anchorX - 4, lastChordRight + 2);
              const dims = C.drawDiagram(g, dx, y, label, v, CH.diagramW, { fingers: !!opts.fingers, nameColor: '#8a2a1a' });
              lastChordRight = dx + dims.width;
            } else {
              let cx = Math.max(anchorX, lastChordRight + 6);
              let cw = chordText(g, cx, y + 13, label, { size: CH.chordSize, fill: '#8a2a1a' });
              if (digits) { const fs = fretsString(C.voicing(seg.raw || rawFromLabel(label), song.meta.chords)); if (fs) { S.text(g, cx, y + 26, fs, { size: 10.5, fill: '#555', family: S.FONT_MONO || 'monospace' }); cw = Math.max(cw, S.measure(fs, 10.5, S.FONT_MONO || 'monospace')); } }
              lastChordRight = cx + cw;
            }
            if (isPlaceholder) { S.line(g, x + 2, lyricY + 2, x + 16, lyricY + 2, { width: 1 }); x += 20; return; }
            if (diagrams && text) { const cw1 = S.measure(Array.from(text)[0], CH.lyricSize, S.FONT_SANS); S.line(g, x, lyricY + 3, x + cw1, lyricY + 3, { width: 1 }); }
          }
          if (text) S.text(g, x, lyricY, text, { size: CH.lyricSize });
          x += w;
        });
      },
    };
  }
  function rawFromLabel(label, dc) { return label.replace(/♯/g, '#').replace(/♭/g, 'b'); }

  function chordSummaryBlock(song, dc, opts) {
    // unique chords in order of appearance
    const names = [];
    const seen = new Set();
    const add = (p) => { const raw = dc.labelRaw(p); const lab = dc.label(p); if (!seen.has(raw)) { seen.add(raw); if (!diagramHidden(p, dc, opts)) names.push({ raw, lab }); } };
    for (const sec of song.sections) for (const line of sec.lines) {
      if (line.type === 'melody') line.measures.forEach(m => m.chords.forEach(c => add(c.parsed)));
      else if (line.type === 'chordlyric') line.segments.forEach(s => { if (s.chord) add(T.parseChord(s.chord)); });
    }
    if (!names.length) return null;
    const perRow = Math.floor(CONTENT_W / 56);
    const rows = Math.ceil(names.length / perRow);
    const diag = opts.diagrams !== false;
    const h = 22 + (diag ? rows * 74 : (opts.digits ? 36 : 22)) + 10;
    return {
      h,
      draw(g) {
        S.text(g, 0, 14, '本曲和弦', { size: 13, weight: 'bold' });
        if (diag) {
          names.forEach((n, i) => {
            const v = C.voicing(n.raw, song.meta.chords);
            C.drawDiagram(g, (i % perRow) * 56, 22 + Math.floor(i / perRow) * 74, n.lab, v, CH.diagramW, { fingers: !!opts.fingers, nameColor: '#8a2a1a' });
          });
        } else {
          let x = 0;
          names.forEach(n => {
            let w = chordText(g, x, 36, n.lab, { size: 13, fill: '#8a2a1a' });
            if (opts.digits) { const fs = fretsString(C.voicing(n.raw, song.meta.chords)); if (fs) { S.text(g, x, 50, fs, { size: 10.5, fill: '#555', family: S.FONT_MONO || 'monospace' }); w = Math.max(w, S.measure(fs, 10.5, S.FONT_MONO || 'monospace')); } }
            x += w + 16;
          });
        }
      },
    };
  }

  /* chord chart: the song's strum / arpeggio pattern, with a TAB per chord for arpeggios */
  function fretsString(v) { return v && v.frets ? v.frets.map(f => (f < 0 ? 'x' : String(f))).join('') : ''; }
  function pluckMap(frets) {
    const Ti = frets.findIndex(f => f >= 0);
    let t = -1; for (let i = Ti + 1; i < 6; i++) if (frets[i] >= 0) { t = i; break; }
    if (Ti === 0 && frets[2] >= 0) t = 2;
    return { T: Ti, t, '1': 3, '2': 4, '3': 5 };
  }
  function patternBlock(song, dc, opts) {
    const pat = opts.pattern; if (!pat) return null;
    const isArp = pat.kind === 'arp';
    const tsig = song.time;
    const beats = tsig.num, spb = pat.spb || 2;
    const slotW = 20, rowH = 44;
    const names = [];
    const seen = new Set();
    const add = (p) => { const raw = dc.labelRaw(p); const lab = dc.label(p); if (!seen.has(raw)) { seen.add(raw); names.push({ raw, lab }); } };
    if (isArp) for (const sec of song.sections) for (const line of sec.lines) {
      if (line.type === 'melody') line.measures.forEach(m => m.chords.forEach(c => add(c.parsed)));
      else if (line.type === 'chordlyric') line.segments.forEach(sg => { if (sg.chord) add(T.parseChord(sg.chord)); });
    }
    const nSlots = pat.tokens.length;
    const tabW = 34 + nSlots * 13 + 10;
    const perRow = Math.max(1, Math.floor((CONTENT_W + 8) / tabW));
    const tabRows = isArp ? Math.ceil(names.length / perRow) : 0;
    const tabRowH = 66;
    const h = rowH + tabRows * tabRowH + (isArp && names.length ? 10 : 0);
    return {
      h,
      draw(g) {
        const title = (isArp ? '分散指法：' : '刷法：') + (pat.name || pat.tokens.join(''));
        S.text(g, 0, 14, title, { size: 13, weight: 'bold' });
        const x0 = Math.max(110, S.measure(title, 13, S.FONT_SANS, 'bold') + 18);
        // beat counts
        for (let i = 0; i < nSlots; i++) {
          const beat = Math.floor(i / spb) + 1, sub = i % spb;
          const lab = sub === 0 ? String(beat) : (spb === 2 ? '&' : spb === 4 ? ['', 'e', '&', 'a'][sub] : spb === 3 ? ['', '&', 'a'][sub] : '·');
          S.text(g, x0 + i * slotW + slotW / 2, 10, lab, { size: 9.5, anchor: 'middle', fill: '#777' });
          const tok = pat.tokens[i];
          const accent = pat.acc && pat.acc.includes(i);
          S.text(g, x0 + i * slotW + slotW / 2, 30, isArp ? tok : (STRUM_SYM[tok] || tok), { size: isArp ? 13 : 15, anchor: 'middle', weight: accent ? 'bold' : 'normal', fill: tok === '-' ? '#999' : (isArp ? '#1a4f8a' : '#8a2a1a'), family: isArp ? S.FONT_CHORD : S.FONT_SANS });
        }
        if (!isArp) S.text(g, x0 + nSlots * slotW + 12, 30, 'D=下刷 U=上刷 B=根音 b=第二低音 ×=切音', { size: 10, fill: '#777' });
        else S.text(g, x0 + nSlots * slotW + 12, 30, 'T=拇指彈根音 t=第二低音 1 2 3=食中無名指撥第 3 2 1 弦', { size: 10, fill: '#777' });
        if (!isArp) return;
        // per-chord TAB
        names.forEach((n, i) => {
          const v = C.voicing(n.raw, song.meta.chords);
          const bx = (i % perRow) * tabW, by = rowH + Math.floor(i / perRow) * tabRowH;
          chordText(g, bx, by + 12, n.lab, { size: 12, fill: '#8a2a1a' });
          const lx = bx + 30, ly = by + 16, lineGap = 7;
          for (let r = 0; r < 6; r++) S.line(g, lx, ly + r * lineGap, lx + nSlots * 13 + 4, ly + r * lineGap, { width: 0.6, stroke: '#888' });
          S.text(g, lx - 4, ly + 2 * lineGap + 4, 'T', { size: 7.5, anchor: 'end', fill: '#999' }); S.text(g, lx - 4, ly + 3 * lineGap + 4, 'A', { size: 7.5, anchor: 'end', fill: '#999' }); S.text(g, lx - 4, ly + 4 * lineGap + 4, 'B', { size: 7.5, anchor: 'end', fill: '#999' });
          if (!v) return;
          const map = pluckMap(v.frets);
          pat.tokens.forEach((tok, si) => {
            const strings = tok === 'P' ? [map.T, map['3']] : (map[tok] !== undefined ? [map[tok]] : []);
            strings.forEach(sIdx => {
              if (sIdx === undefined || sIdx < 0 || v.frets[sIdx] < 0) return;
              const row = 5 - sIdx; // top line = 1st string
              const cx = lx + 8 + si * 13, cy = ly + row * lineGap;
              S.rect(g, cx - 4.5, cy - 4, 9, 8, { fill: '#fff' });
              S.text(g, cx, cy + 3, String(v.frets[sIdx]), { size: 8.5, anchor: 'middle', weight: (tok === 'T' || tok === 't') ? 'bold' : 'normal', family: S.FONT_CHORD });
            });
          });
        });
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /* main                                                                 */
  const SCALES = [0.85, 0.78, 0.72, 0.65];
  /** 縮成一頁 tries the 密度 menu's levels, roomy → tight (the app passes them as opts.densities) */
  const ONEPAGE_LEVELS = [0.95, 0.85, 0.72, 0.65];
  /** fit search: measure(level) → {pages (count), used (pages, the last by how full), …} for each level in order (least
   *  change first). The first level that reaches `target` pages (default 1); none does → the fewest pages and, among
   *  equals, the least room used (the layout closest to the target: the owner asked for 「硬縮成一張」; a roomier 2-page
   *  layout would look like nothing happened). Every level is overlap-free by construction (rows are cut with the fit
   *  test), so tighter only buys room. Pure: levels can be numbers or objects.
   *  → {level, k (= level), r (measure's result), one, tried: [{…level, pages, used}], i (index in tried)} */
  function fitSearch(levels, measure, target) {
    target = target || 1;
    const tried = [];
    let best = null;
    for (let i = 0; i < levels.length; i++) {
      const lv = levels[i], r = measure(lv);
      tried.push(Object.assign({}, typeof lv === 'object' ? lv : { k: lv }, { pages: r.pages, used: Math.round(r.used * 100) / 100 }));
      if (!best || r.pages < best.r.pages || (r.pages === best.r.pages && r.pages > target && r.used < best.r.used - 0.005)) best = { level: lv, k: lv, r, i };
      if (r.pages <= target) break;
    }
    return Object.assign(best, { one: best.r.pages <= target, tried });
  }
  /** the levels 縮成一頁 tries, least visual change first: at each engraving density (roomy → tight; one fixed level when
   *  the 密度 menu is not 自動, none for jianpu) first the normal vertical spacing, then the tighter spacing levels, and
   *  only then the next density → [{k, s (index into SPACING_LEVELS)}] */
  function layoutLevels(song, opts) {
    const vexView = isVexView(song, opts.view || 'staff');
    const fixed = vexView && opts.staffScale && opts.staffScale !== 'auto' ? +opts.staffScale : null;
    const ks = !vexView ? [0.85] : fixed ? [fixed] : (opts.densities && opts.densities.length ? opts.densities.map(Number) : ONEPAGE_LEVELS);
    const out = [];
    ks.forEach(k => SPACING_LEVELS.forEach((sp, s) => out.push({ k, s })));
    return out;
  }
  /** fitLayout(song, {pages: 1, view, densities, staffScale, …render opts}) → the 縮成一頁 layout: {density (engraving
   *  scale; null for views without one), spacing (vertical spacing, see SPACING_DEFAULT), spacingLevel, rows: [{ln (.mst
   *  row of the line), mi (its first measure), n (measures)}] (the systems of the melody runs), pages, used, one (reached
   *  the target), tried, breaks, longest}. A stored layout preset can re-run it, or draw a stored result directly:
   *  render(song, {perLine: 'onepage', layout: {density, spacing}}). The search is fitSearch (pure); measuring renders
   *  off-screen (needs the DOM / VexFlow like render). */
  function fitLayout(song, opts) {
    opts = Object.assign({}, opts || {}, { perLine: 'onepage' });
    const vexView = isVexView(song, opts.view || 'staff');
    const cuts = new Map();   // one row-cut cache per density (the cut depends on the density only)
    const pick = fitSearch(layoutLevels(song, opts), lv => {
      if (!cuts.has(lv.k)) cuts.set(lv.k, new Map());
      curStaffK = lv.k;
      const res = renderOnce(song, Object.assign({}, opts, { staffScale: lv.k, spacing: SPACING_LEVELS[lv.s], _cuts: cuts.get(lv.k) }));
      return { pages: res.pages.length, used: res.pages.used, res };
    }, opts.pages || 1);
    const res = pick.r.res;
    return Object.assign({}, res.stats.onePage, {
      density: vexView ? pick.level.k : null, spacing: Object.assign({}, SPACING_DEFAULT, SPACING_LEVELS[pick.level.s]), spacingLevel: pick.level.s,
      rows: res.stats.rows, pages: res.pages.length, used: Math.round(res.pages.used * 100) / 100, one: pick.one, last: pick.i === pick.tried.length - 1,
      tried: pick.tried.map(t => ({ k: vexView ? t.k : null, s: t.s, pages: t.pages, used: t.used })), _res: res });
  }
  function renderOnePage(song, opts, vexView) {
    const fixed = vexView && opts.staffScale && opts.staffScale !== 'auto' ? +opts.staffScale : null;
    const lay = fitLayout(song, opts);
    // the notes keep the positions of the last render (playback / selection / edit clicks): draw the chosen one last
    let res;
    if (lay.last) res = lay._res;
    else { curStaffK = vexView ? lay.density : 0.85; res = renderOnce(song, Object.assign({}, opts, { staffScale: curStaffK, spacing: lay.spacing })); }
    const pages = res.pages;
    pages.onePage = Object.assign({}, res.stats.onePage, { k: lay.density, density: lay.density, spacing: lay.spacing, spacingLevel: lay.spacingLevel, rows: res.stats.rows,
      auto: vexView && !fixed, one: pages.length <= (opts.pages || 1), pages: pages.length, used: Math.round(pages.used * 100) / 100, tried: lay.tried });
    return pages;
  }
  /** 排版方案 (a layout preset, MST-SPEC §14.3) → pages; the text is never touched. opts.layout = {density ('auto' | a
   *  number), fit: {pages} | null, breaks: [global measure numbers that start a row], page_breaks: [planned row indices that
   *  start a page], spacing: {knob: px}}. Breaks past the song's end are dropped (a preset made for older content still
   *  renders). Rows are cut exactly at the breaks in the 縮成一頁 flow (joinFlow: across lines and, in staff / jianpu,
   *  across section headers — the label is drawn above the measure the section starts at); lines that cannot join start
   *  their own row (fixed breaks). No breaks → rows by width (fill). Density: a number = that engraving scale; 'auto' = the
   *  roomiest scale at which every row fits. fit {pages: N}: search density × vertical spacing like 縮成一頁 (a fixed
   *  density only squeezes the spacing; the stored spacing is not used). A row that does not fit is cut again so nothing
   *  overlaps, and reported: pages.layout.forced = [{r, g, n, need, avail, over: [{g, px}]}].
   *  pages.layout = {density, spacing, spacingLevel, rows, forced, pages, used, one, fit, tried, dropped, count, breaks, longest} */
  function renderPreset(song, opts, vexView) {
    const MI = measureIndexOf(song);
    const LY = global.MstLayouts;
    const cl = LY ? LY.clampToSong(opts.layout, MI.count) : { layout: Object.assign({ breaks: [], page_breaks: [], spacing: {}, density: 'auto', fit: null }, opts.layout), dropped: 0 };
    const lay = Object.assign({}, cl.layout, { _preset: true });
    const spacing = clampSpacing(lay.spacing);
    const base = Object.assign({}, opts, { layout: lay, perLine: null });
    const numK = typeof lay.density === 'number' && lay.density > 0 ? lay.density : null;
    let res, k = 0.85, sp = spacing, spLevel = null, tried = [];
    const once = (kk, spc, extra) => { curStaffK = vexView ? kk : 0.85; return renderOnce(song, Object.assign({}, base, { staffScale: curStaffK, spacing: spc }, extra || {})); };
    if (lay.fit) {
      const ks = !vexView ? [0.85] : numK ? [numK] : (opts.densities && opts.densities.length ? opts.densities.map(Number) : ONEPAGE_LEVELS);
      const levels = [];
      ks.forEach(kk => SPACING_LEVELS.forEach((x, si) => levels.push({ k: kk, s: si })));
      const cuts = new Map();
      // a level whose rows do not fit (forced splits) ranks after every level that keeps the breaks
      const pick = fitSearch(levels, lv => {
        if (!cuts.has(lv.k)) cuts.set(lv.k, new Map());
        const r = once(lv.k, SPACING_LEVELS[lv.s], lay.breaks.length ? null : { _cuts: cuts.get(lv.k) });
        const pen = r.stats.forced.length ? 1000 : 0;
        return { pages: r.pages.length + pen, used: r.pages.used + pen, res: r };
      }, lay.fit.pages);
      k = pick.level.k; spLevel = pick.level.s; sp = Object.assign({}, SPACING_DEFAULT, SPACING_LEVELS[spLevel]);
      tried = pick.tried.map(t => ({ k: vexView ? t.k : null, s: t.s, pages: t.pages >= 1000 ? t.pages - 1000 : t.pages, used: t.used >= 1000 ? Math.round((t.used - 1000) * 100) / 100 : t.used, forced: t.pages >= 1000 }));
      res = pick.i === pick.tried.length - 1 ? pick.r.res : once(k, SPACING_LEVELS[spLevel]); // draw the chosen one last (positions)
    } else if (vexView && !numK) {
      for (const kk of SCALES) { k = kk; res = once(kk, spacing); if (!res.stats.forced.length) break; }
    } else { k = vexView ? numK : 0.85; res = once(k, spacing); }
    const pages = res.pages;
    pages.k = vexView ? k : 0.85;
    pages.layout = Object.assign({}, res.stats.onePage, {
      density: vexView ? k : null, spacing: Object.assign({}, SPACING_DEFAULT, sp), spacingLevel: spLevel, rows: res.stats.rows, forced: res.stats.forced,
      pages: pages.length, used: Math.round(pages.used * 100) / 100, one: lay.fit ? pages.length <= lay.fit.pages : null, fit: lay.fit, tried,
      dropped: cl.dropped, count: MI.count, auto: vexView && !numK });
    return pages;
  }
  /** the song's measure numbers (static/js/layouts.js measureIndex; a local copy when that file is not loaded) */
  function measureIndexOf(song) {
    if (global.MstLayouts) return global.MstLayouts.measureIndex(song);
    const num = new Map(); let n = 0;
    for (const s of song.sections) for (const l of s.lines) if (l.type === 'melody') (l.measures || []).forEach(m => num.set(m, ++n));
    return { count: n, num, of: m => num.get(m) || 0 };
  }
  /** auto density: the largest engraving scale at which at most a quarter of the file's lines had to be split */
  function render(song, opts) {
    opts = opts || {};
    const view = opts.view || 'staff';
    const vexView = isVexView(song, view);
    if (opts.layout || opts.perLine === 'onepage') {
      if (vexView && !(global.Vex && global.Vex.Flow)) throw new Error('VexFlow 未載入（五線譜類視圖無法顯示；請檢查網路或執行 scripts/fetch_vendor.py）');
      return opts.layout ? renderPreset(song, opts, vexView) : renderOnePage(song, opts, vexView);
    }
    if (!vexView) { curStaffK = 0.85; return renderOnce(song, Object.assign({}, opts, { staffScale: 0.85 })).pages; } // density is a staff setting
    if (!(global.Vex && global.Vex.Flow)) throw new Error('VexFlow 未載入（五線譜類視圖無法顯示；請檢查網路或執行 scripts/fetch_vendor.py）');
    if (opts.staffScale && opts.staffScale !== 'auto') { curStaffK = +opts.staffScale; return renderOnce(song, Object.assign({}, opts, { staffScale: curStaffK })).pages; }
    let best = null;
    for (const k of SCALES) {
      curStaffK = k;
      const r = renderOnce(song, Object.assign({}, opts, { staffScale: k }));
      best = r;
      if (!r.stats.lines || r.stats.splits / r.stats.lines <= 0.25) break;
    }
    return best.pages;
  }
  /** vertical spacing (縮成一頁 squeezes it before going to a denser engraving). Default = the layout as always; every
   *  level keeps sane minimums: page margins top ≥ 24px / bottom ≥ 26px (≈ 6.4 / 6.9 mm; the page number / signature
   *  move to 14px from the bottom), the staff lyric row's floor at most 8px higher (it stays ≥ 11px under the lowest
   *  note), jianpu lyrics at most 2px higher (clear of low-octave dots under two underlines), lyric rows
   *  ≥ 14px (staff, and never closer than the lyric size + 2px) / 16px (jianpu) apart, the section-label row ≥ 14px
   *  (label box 18px high, chords start below it), ≥ 11px between the lowest note and the lyrics, ≥ 2px between
   *  sections, ≥ 2px under the header. The space under each system (staffBottom / jpBottom) is NOT squeezed: directions
   *  and chord superscripts of the next system reach a few px above its top and would touch the lyrics above. */
  const SPACING_DEFAULT = { marginTop: 44, marginBottom: 44, sectionGap: 8, staffBottom: 8, jpBottom: 10, staffVerse: 16, jpVerse: 18, labelRow: 16, headerPad: 12, lyricGap: 14, lyricFloor: 0, jpLyricUp: 0, diagramGap: 6, chordBandGap: 8 };
  const SPACING_LEVELS = [
    {},
    { marginTop: 36, marginBottom: 36, sectionGap: 4, headerPad: 6, chordBandGap: 6 },
    { marginTop: 30, marginBottom: 30, sectionGap: 2, staffVerse: 14, jpVerse: 16, labelRow: 14, headerPad: 2, lyricGap: 11, diagramGap: 4, chordBandGap: 4 },
    { marginTop: 24, marginBottom: 26, sectionGap: 2, staffVerse: 14, jpVerse: 16, labelRow: 14, headerPad: 2, lyricGap: 11, lyricFloor: 8, jpLyricUp: 2, diagramGap: 2, chordBandGap: 2 },
  ];
  /** the range a stored preset's spacing may use (MST-SPEC §14.3 spacing keys = these knob names, px on the 794 × 1123 A4
   *  page); lower bounds = the tightest level's minimums, values outside are clamped, unknown keys ignored */
  const SPACING_MIN = { marginTop: 24, marginBottom: 26, sectionGap: 2, staffBottom: 8, jpBottom: 10, staffVerse: 14, jpVerse: 16, labelRow: 14, headerPad: 2, lyricGap: 11, lyricFloor: 0, jpLyricUp: 0, diagramGap: 2, chordBandGap: 2 };
  const SPACING_MAX = { marginTop: 120, marginBottom: 120, sectionGap: 60, staffBottom: 40, jpBottom: 40, staffVerse: 40, jpVerse: 40, labelRow: 40, headerPad: 60, lyricGap: 40, lyricFloor: 8, jpLyricUp: 2, diagramGap: 30, chordBandGap: 30 };
  function clampSpacing(sp) {
    const out = {};
    Object.keys(sp || {}).forEach(key => { if (key in SPACING_DEFAULT && Number.isFinite(+sp[key])) out[key] = Math.max(SPACING_MIN[key], Math.min(SPACING_MAX[key], +sp[key])); });
    return out;
  }
  const SPACE = Object.assign({}, SPACING_DEFAULT);
  /** run fn with spacing sp applied to the shared constants (page margins, STAFF / JP rows), restored afterwards; every
   *  block is built and drawn inside renderOnce, so positions (_pos, _box) are consistent with what is drawn */
  function withSpacing(sp, fn) {
    const v = Object.assign({}, SPACING_DEFAULT, sp || {});
    const saved = { mt: PAGE.mt, mb: PAGE.mb, sv: STAFF.verseGap, sb: STAFF.bottom, sl: STAFF.labelRow, jv: JP.verseGap, jb: JP.bottom, space: Object.assign({}, SPACE) };
    PAGE.mt = v.marginTop; PAGE.mb = v.marginBottom; STAFF.verseGap = v.staffVerse; STAFF.bottom = v.staffBottom; STAFF.labelRow = v.labelRow; JP.verseGap = v.jpVerse; JP.bottom = v.jpBottom;
    Object.assign(SPACE, v);
    try { return fn(); } finally {
      PAGE.mt = saved.mt; PAGE.mb = saved.mb; STAFF.verseGap = saved.sv; STAFF.bottom = saved.sb; STAFF.labelRow = saved.sl; JP.verseGap = saved.jv; JP.bottom = saved.jb;
      Object.assign(SPACE, saved.space);
    }
  }
  function renderOnce(song, opts) {
    return opts.spacing ? withSpacing(opts.spacing, () => renderOnce0(song, opts)) : renderOnce0(song, opts);
  }
  function renderOnce0(song, opts) {
    const view = opts.view || 'staff';
    // splitSrc: .mst rows of the melody lines drawn on more than one system; plan: per melody line (照原稿) whether the width
    // model (splitLine) split it — what lineFits predicts — and whether the engraver had to split it afterwards (needsSplit)
    const stats = { lines: 0, splits: 0, splitSrc: [], plan: [], rows: [] };
    const dc = displayCtx(song, opts), dc0 = dc;
    prepass(song);
    for (const sec of song.sections) for (const line of sec.lines) if (line.type === 'melody') line.measures.forEach(m => { m._srcLine = line; });
    // precompute chord labels for width estimation
    for (const sec of song.sections) for (const line of sec.lines) if (line.type === 'melody') line.measures.forEach(m => m.chords.forEach(c => { c._label = dc.label(c.parsed); }));
    const blocks = [headerBlock(song, dc, view)];
    { const cb = chordBandBlock(song, dc, opts, view); if (cb) blocks.push(cb); }   // 本首和弦圖: first page, under the title block
    if (view === 'chords' || view === 'arp' || view === 'tab') {
      const cs = chordSummaryBlock(song, dc, opts);
      if (cs) blocks.push(cs);
      const pb = patternBlock(song, dc, opts);
      if (pb) blocks.push(pb);
      blocks.push({ h: 6, draw() {} });
    }
    const state = { pendingTie: false, pendingSlur: null, carry: null, prevTop: null };
    let isSongStart = true;
    const STAFF_VIEWS = { staff: 1, piano: 1, pianofull: 1, bass: 1 };
    // 排版方案 (opts.layout, normalized by renderPreset): rows cut exactly at its breaks, in the same flow as 縮成一頁
    const preset = opts.layout && opts.layout._preset ? opts.layout : null;
    const perLine = !preset && opts.perLine && opts.perLine !== 'source' ? opts.perLine : null;
    const onePage = perLine === 'onepage';
    const flowMode = onePage || !!preset;
    // 縮成一頁 / 排版方案: one flow across sections (staff / jianpu draw a section's label above the measure it starts at)
    const flow = flowMode ? joinFlow(song, view === 'staff' || view === 'jianpu') : null;
    const MI = measureIndexOf(song);
    const breakSet = preset && preset.breaks.length ? new Set(preset.breaks) : null;
    const pageSet = preset ? new Set(preset.page_breaks) : null;
    let planR = 0; // planned rows (排版方案 page_breaks count these; a row the engraver had to split stays one planned row)
    stats.forced = [];
    const groupList = flow ? flow.groups : song.sections.map(sec => ({ sec, first: true, lines: perLine ? joinSectionLines(sec.lines) : sec.lines }));
    const secDcs = new Map();                      // section → its display context (@key sections have their own key)
    const secDc = s => { if (!s || !s.key) return dc; if (!secDcs.has(s)) secDcs.set(s, displayCtx(song, opts, s)); return secDcs.get(s); };
    groupList.forEach((grp, gIdx) => {
      const sec = grp.sec;
      if (flowMode && !grp.lines.length) return; // every line of it continued the run above (label drawn mid-system)
      if (gIdx > 0 && (!flowMode || grp.first)) blocks.push({ h: SPACE.sectionGap, draw() {} }); // gap between sections
      const blocks0 = blocks.length;
      let first = grp.first;
      const sdc = secDc(sec); // @key section
      const secName = sectionTitle(sec, sdc);
      grp.lines.forEach(line => {
        const dc = sdc;
        if (line.type === 'text') { blocks.push(textBlock(line)); return; }
        if (line.type === 'raw') return; // drum: / uke: are kept in the file but not drawn
        if (line.type === 'ref') {
          if (first && secName) blocks.push({ h: 22, draw(g) { sectionLabelBox(g, 0, 16, secName, sec.src); } });
          blocks.push(refBlock(line)); first = false; return;
        }
        if (line.type === 'chordlyric') {
          const segs = line.segments.map(s => { const pc = s.chord ? Object.assign(T.parseChord(s.chord), s.optional ? { optional: true } : {}) : null; return { chord: pc ? dc.label(pc) : null, raw: pc ? dc.labelRaw(pc) : null, text: s.text, src: s }; });
          if (VIEWS[view] && VIEWS[view].chordLine) { const ctx = { dc, opts, isSongStart, sectionName: first ? secName : '', sectionSrc: sec.src, state }; const blk = VIEWS[view].chordLine(song, segs, ctx); blocks.push(blk); isSongStart = false; }
          else blocks.push(chordLineBlock(segs, dc, opts, song, first, first ? secName : '', sec.src));
          const tb = translationBlock(line); if (tb) blocks.push(tb);
          first = false; return;
        }
        // melody-less holder (tab:/rh:/lh:/bass: in a section without melody)
        if (line.standalone || !line.measures.length) {
          const impl = VIEWS[view === 'arp' ? 'tab' : view];
          if (impl && impl.standalone) { const blk = impl.standalone(song, line, { dc, opts, isSongStart, sectionName: first ? secName : '', sectionSrc: sec.src, state }); if (blk) { blocks.push(blk); first = false; isSongStart = false; } }
          return;
        }
        // melody
        if ((view === 'chords' && (opts.chartStyle === 'flow' || !VIEWS.chart)) || (view === 'arp' && !VIEWS.arp)) {
          blocks.push(chordLineBlock(melodyToSegments(line, dc), dc, opts, song, first, first ? secName : '', sec.src));
          const tb = translationBlock(line); if (tb) blocks.push(tb);
          first = false; return;
        }
        let sysView = view === 'chords' ? 'chart' : view;
        if (view === 'arp' && line.tab && VIEWS.tab) sysView = 'tab';          // explicit TAB wins over the auto pattern
        else if (view === 'tab' && !line.tab && VIEWS.arp) sysView = 'arp';    // lines without tab: fall back to auto arpeggio
        const firstExtra = STAFF_VIEWS[view] ? Math.round((62 + (isSongStart ? 24 : 0) + Math.abs(T.KEY_SIG_SHARPS[dc.toKey.relMajor.tonic] || 0) * 9) * (opts.staffScale || 0.85)) : 0;
        const nPer = perLine && perLine !== 'fill' && !onePage ? Math.max(1, +perLine) : 0;
        // 縮成一頁: labels by measure (this line's own at its first measure, later sections where they begin) and rows cut by
        // width with the renderer's fit test (fitLine: same widths, same 72% threshold → no overlap), clef + key on every row
        const labelAt = new Map(), srcAt = new Map(), secAt = [];
        // line / section strum: / arp: overrides (v2 §7.4) when the app asks for the file's own pattern
        const lp = (view === 'chords' || view === 'arp') && opts.linePattern ? opts.linePattern(line, sec) : null;
        const lopts = lp ? Object.assign({}, opts, { pattern: lp }) : opts;
        const makeBlock = (measures, ctx) => (VIEWS[sysView] ? VIEWS[sysView].system(song, line, measures, ctx) : (view === 'staff' ? staffSystemBlock(song, line, measures, ctx) : jianpuSystemBlock(song, line, measures, ctx)));
        const secOf = new Map(), dcOf = m => secDc(secOf.get(m) || sec); // a joined run: which section each measure is in
        const labelCtx = (measures, ctx) => { if (flowMode) { ctx.dc = dcOf(measures[0]); ctx.dcOf = dcOf; ctx.sectionName = labelAt.get(measures[0]) || ''; ctx.sectionSrc = srcAt.get(measures[0]); ctx.sectionLabels = measures.slice(1).filter(m => labelAt.has(m)).map(m => ({ m, name: labelAt.get(m), src: srcAt.get(m) })); } return ctx; };
        let groups, metas;
        if (flowMode) {
          if (first && secName) { labelAt.set(line.measures[0], secName); srcAt.set(line.measures[0], sec.src); }
          const starts = line._sectionStarts || [];
          line.measures.forEach((m, mi) => { const st = starts.filter(s => s.mi <= mi).pop(); secAt.push(st ? st.sec : sec); secOf.set(m, secAt[mi]); });
          starts.forEach(s => { const back = !s.sec.key && s.mi > 0 && dcOf(line.measures[s.mi - 1]).toKey.name !== dc0.toKey.name, nm = sectionTitle(s.sec, secDc(s.sec), back); if (nm) { labelAt.set(line.measures[s.mi], nm); srcAt.set(line.measures[s.mi], s.sec.src); } });
          const kind = STAFF_VIEWS[view] ? 'staff' : 'jianpu';
          const labelW = nm => S.measure(nm, 12, S.FONT_SANS, 'bold') + 20;
          const lastM = line.measures[line.measures.length - 1];
          const noExtra = (line.lyrics || []).map(v => Object.assign({}, v, { extra: [] }));
          // … and then the block itself: a row the width model accepts but the engraver would split (VexFlow views,
          // needsSplit: notes / lyrics really overflow) or whose jianpu measures cannot hold their notes' minimum widths
          // (fitsInner) is not a row — otherwise rows packed to the model's limit get halved or overlap
          const memo = new Map(), why = new Map();
          const fits = (a, b) => {
            const key = a + ':' + b;
            if (memo.has(key)) return memo.get(key);
            const ms = line.measures.slice(a, b);
            const ex = ms.map((m, i) => kind === 'staff' ? staffHeadPx(ms, i, dcOf, isSongStart && a === 0, opts.staffScale || 0.85) : (labelAt.has(m) ? labelW(labelAt.get(m)) : 0));
            const sub = Object.assign({}, line, { measures: ms, lyrics: ms[ms.length - 1] === lastM ? line.lyrics : noExtra });
            const fl = fitLine(sub, CONTENT_W, kind, ex);
            let ok = fl.ok, over = [];
            if (ok && ms.length > 1) {
              const probe = makeBlock(ms, labelCtx(ms, { dc, opts: lopts, isSongStart: isSongStart && a === 0, state: { pendingTie: false, pendingSlur: null } }));
              ok = !probe.needsSplit && probe.fitsInner !== false;
              if (!ok) over = ms.map(m => ({ g: MI.of(m), px: Math.round(m._overflow || 0) })).filter(o => o.px > 0);
            }
            memo.set(key, ok);
            if (!ok) why.set(key, { need: fl.need, avail: Math.floor(fl.avail), model: !fl.ok, over });
            return ok;
          };
          if (breakSet) {
            // 排版方案: rows start exactly at the preset's breaks (and at this line's own start: a fixed break). A row that
            // does not fit (fits: the width model and the engraver) is cut again by width so nothing overlaps; it is
            // reported in stats.forced (the 排版 tools refuse / offer a denser density with these numbers)
            const starts = [0];
            line.measures.forEach((m, i) => { if (i > 0 && breakSet.has(MI.of(m))) starts.push(i); });
            metas = [];
            starts.forEach((a, k) => {
              const b = k + 1 < starts.length ? starts[k + 1] : line.measures.length, r = planR++;
              if (b - a <= 1 || fits(a, b)) { metas.push({ a, b, r, sub: false, fixed: k === 0 }); return; }
              const w = why.get(a + ':' + b) || {};
              stats.forced.push({ r, g: MI.of(line.measures[a]), n: b - a, need: w.need, avail: w.avail, model: !!w.model, over: w.over || [] });
              cutRows(b - a, (x, y) => fits(a + x, a + y)).forEach(([x, y], j) => metas.push({ a: a + x, b: a + y, r, sub: j > 0, fixed: k === 0 && j === 0 }));
            });
          } else {
            // the cut depends on the density, not on the vertical spacing: fitLayout passes one cache per density
            const cut = opts._cuts && opts._cuts.has(line.src) ? opts._cuts.get(line.src) : cutRows(line.measures.length, fits);
            if (opts._cuts) opts._cuts.set(line.src, cut);
            metas = cut.map(([a, b], k) => ({ a, b, r: planR++, sub: false, fixed: k === 0 }));
          }
          groups = metas.map(c => line.measures.slice(c.a, c.b));
        } else {
          groups = nPer ? chunkEven(line.measures, nPer)
            : splitLine(line, CONTENT_W, STAFF_VIEWS[view] ? 'staff' : (view === 'jianpu' ? 'jianpu' : 'jianpu'), firstExtra);
          metas = groups.map((g, k) => ({ r: planR++, sub: false, fixed: k === 0 }));
        }
        if (line.measures.length > 1) { stats.lines++; if (groups.length > 1) { stats.splits++; if (!perLine && !preset) stats.splitSrc.push(line.src); } }
        const planRow = perLine || preset ? null : { src: line.src, n: line.measures.length, split: groups.length > 1, engraver: false };
        if (planRow) stats.plan.push(planRow);
        let gi = 0;
        const secStartAt = m => flowMode && m !== line.measures[0] && (line._sectionStarts || []).some(s => line.measures[s.mi] === m);
        const emit = (measures, depth, meta, pieceSub) => {
          const ctx = labelCtx(measures, { dc, opts: lopts, isSongStart, sectionName: first && gi === 0 ? secName : '', sectionSrc: sec.src, state });
          const blk = makeBlock(measures, ctx);
          if (flowMode) blk._sec = secAt[line.measures.indexOf(measures[0])] || sec;
          if (blk.needsSplit && measures.length > 1 && depth < 3) {
            if (planRow && !planRow.engraver) { planRow.engraver = true; planRow.over = measures.map(m => ({ mi: line.measures.indexOf(m), px: Math.round(m._overflow || 0) })).filter(o => o.px > 0); }
            if (depth === 0 && groups.length === 1) { stats.splits++; if (!perLine && !preset) stats.splitSrc.push(line.src); }
            if (preset && depth === 0 && !pieceSub && !stats.forced.some(f => f.r === meta.r)) stats.forced.push({ r: meta.r, g: MI.of(measures[0]), n: measures.length, over: measures.map(m => ({ g: MI.of(m), px: Math.round(m._overflow || 0) })).filter(o => o.px > 0) });
            const half = Math.ceil(measures.length / 2);
            emit(measures.slice(0, half), depth + 1, meta, pieceSub); emit(measures.slice(half), depth + 1, meta, true);
            return;
          }
          // 排版方案 / 縮成一頁: a row that begins a later section of a joined run gets the gap a section starts with; page breaks
          if (preset && !pieceSub && pageSet.has(meta.r) && meta.r > 0) blk.pageBreak = true;
          else if (secStartAt(measures[0]) && !pieceSub) blocks.push({ h: SPACE.sectionGap, draw() {}, _sec: blk._sec });
          blocks.push(blk);
          const m0 = measures[0], src = m0._srcLine || line;
          const row = { ln: src.src, mi: src.measures.indexOf(m0), n: measures.length, g: MI.of(m0), r: meta.r, sub: !!pieceSub, fixed: !!meta.fixed && !pieceSub };
          if (row.fixed && flow && flow.why.get(line.src)) row.why = flow.why.get(line.src); // chordlyric / text / ref / staves / rows / key / section / wt / overflow
          Object.defineProperty(row, 'ms', { value: measures, enumerable: false }); // the measures (their _box: margin buttons, clicks)
          stats.rows.push(row);
          isSongStart = false;
          gi++;
        };
        groups.forEach((ms, k) => emit(ms, 0, metas[k], metas[k].sub));
        const tb = translationBlock(line); if (tb) blocks.push(tb);
        first = false;
      });
      for (let i = blocks0; i < blocks.length; i++) if (!blocks[i]._sec) blocks[i]._sec = sec;
    });
    blocks.push({ h: SPACE.sectionGap, draw() {} });
    const f = footerBlock(song);
    if (f) blocks.push(f);
    const pages = placeBlocks(blocks);
    pages.k = opts.staffScale;
    pages.splitSrc = stats.splitSrc;
    pages.plan = stats.plan;
    pages.rows = stats.rows;
    if (flowMode) {
      // how much of a page each section takes (rows of a joined run count for the section their first measure is in)
      const bySec = new Map();
      blocks.forEach(b => { if (b._sec) bySec.set(b._sec, (bySec.get(b._sec) || 0) + b.h); });
      let longest = null;
      bySec.forEach((h, s) => { if (!longest || h > longest.h) longest = { name: s.name || '（開頭）', h, frac: h / (PAGE.h - PAGE.mt - PAGE.mb) }; });
      stats.onePage = { breaks: flow.breaks, longest };
    }
    return { pages, stats };
  }

  /** would this melody line fit on one system without the renderer splitting it (照原稿)? Same inputs as renderOnce →
   *  splitLine: the view's width model ('staff' for the staff-type views, otherwise the jianpu model), the engraving scale
   *  the page renders with (opts.staffScale: a number — for 'auto' pass the scale the current render chose, pages.k), chord
   *  labels as renderOnce estimates them, clef + key signature of the section (+ time signature on the first system).
   *  Views that never split a melody line (flow chord chart) always fit.
   *  → {ok, scale (natural fit factor), squeeze (0 = even the minimum widths overflow), min, view, k, need (px the line
   *     needs at least), avail (px it gets), widest: {mi, w} (widest measure at its minimum), word: {text, w} (widest syllable)} */
  function lineFits(song, line, opts) {
    opts = opts || {};
    const view = opts.view || 'staff';
    const STAFF_VIEWS = { staff: 1, piano: 1, pianofull: 1, bass: 1 };
    const k = isVexView(song, view) && +opts.staffScale > 0 ? +opts.staffScale : 0.85;
    const base = { ok: true, scale: 1, squeeze: 1, min: FIT_MIN, view, k, need: 0, avail: CONTENT_W, widest: null, word: null };
    if (!line || line.type !== 'melody' || line.measures.length <= 1) return base;
    if ((view === 'chords' && (opts.chartStyle === 'flow' || !VIEWS.chart)) || (view === 'arp' && !VIEWS.arp)) return base;
    const kind = STAFF_VIEWS[view] ? 'staff' : 'jianpu';
    const sec = song.sections.find(s => s.lines.includes(line)) || null;
    const dc = displayCtx(song, opts);                             // renderOnce labels chords with the song's context …
    const sdc = sec && sec.key ? displayCtx(song, opts, sec) : dc;  // … and draws the section's key signature
    line.measures.forEach(m => m.chords.forEach(c => { c._label = dc.label(c.parsed); }));
    const firstExtra = STAFF_VIEWS[view] ? Math.round((62 + (firstSystemLine(song, view) === line ? 24 : 0) + Math.abs(T.KEY_SIG_SHARPS[sdc.toKey.relMajor.tonic] || 0) * 9) * k) : 0;
    const saved = curStaffK;
    curStaffK = kind === 'staff' ? k : 0.85;
    try {
      const f = fitLine(line, CONTENT_W, kind, firstExtra);
      const mw = f.mw;
      let widest = null, word = null;
      mw.mins.forEach((w, mi) => { if (!widest || w > widest.w) widest = { mi, w: Math.round(w) }; });
      line.measures.forEach((m, mi) => m.notes.forEach(n => (n.lyric || []).forEach(l => { if (l && l.text && n._slot) { const w = n._slot.min; if (!word || w > word.w) word = { text: l.text, w: Math.round(w), mi }; } })));
      return { ok: f.ok, scale: mw.scale, squeeze: mw.squeeze, min: FIT_MIN, view, k, need: f.need, avail: Math.floor(f.avail), widest, word };
    } finally { curStaffK = saved; }
  }
  function isVexView(song, view) { return view === 'staff' || view === 'piano' || view === 'pianofull' || (view === 'bass' && song.instrument !== 'bass'); }
  /** the line renderOnce draws as the song's first system (isSongStart → time signature): the first melody line with
   *  measures, or a chord-lyric / melody-less line when this view draws those as systems (text, >> and raw lines don't count) */
  function firstSystemLine(song, view) {
    const impl = VIEWS[view] || null;
    for (const s of song.sections) for (const l of s.lines) {
      if (l.type === 'chordlyric') { if (impl && impl.chordLine) return l; continue; }
      if (l.type !== 'melody') continue;
      if (l.standalone || !l.measures.length) { if (impl && impl.standalone) return l; continue; }
      return l;
    }
    return null;
  }

  const VIEWS = {};
  function registerView(name, impl) { VIEWS[name] = impl; }
  const measureTicks = (t) => t.num * (Q * 4 / t.den);
  global.MstRender = { render, fitLayout, diagramChords, PAGE, displayCtx, melodyToSegments, registerView, SIGNATURE, VIEWS, _: { collectBandChords, planChordBand, chordBandBlock, bandChipW, BAND, altDiagramW, diagramDirRoom, drawDiagramBand, diagramItem, jianpuSystemBlock, JP, planDiagrams, diagramRowH, diagramSize, diagramRowExtra, chordDiagramVoicing, chordText, sectionLabelBox, sectionStartNote, beamGroups, chunkEven, joinSectionLines, joinFlow, cutRows, fitSearch, layoutLevels, ONEPAGE_LEVELS, SPACING_DEFAULT, SPACING_LEVELS, SPACING_MIN, SPACING_MAX, clampSpacing, measureIndexOf, SCALES, withSpacing, measureWidths, applyV2Needs, vfDurations, ticksOf, measureTicks, CONTENT_W, PAGE, STAFF, splitLine, lineFits, fitLine, lyricOverflow, firstSystemLine, placeBlocks, headerBlock, footerBlock, textBlock, jxOfTick, noteVfKeys, addStaffOrnaments, dirStyle, placeDirections, drawDirections, dirAtEnd, dirSign, slotWidth, lyricPxFor, drawBar, prepass, voiceList } };
})(typeof window !== 'undefined' ? window : globalThis);
