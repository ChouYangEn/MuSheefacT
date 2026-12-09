// SVG builders for the landing page: a tiny engraver for the two-bar example (staff, jianpu, chords over lyrics)
// Example: key D, 4/4. | [D] 1 1_ 2_ 3 - | [A/C#] 2_ 1_ 7,_ 6,_ 5, - |  w: 我 們 一 起 唱 這 首 歌 吧
const f = n => Math.round(n * 10) / 10;
// idx = diatonic steps above E4 (bottom line); dur in beats; beam group id
export const BARS = [
  { chord: 'D', notes: [
    { j: '1', idx: -1, beat: 0, dur: 1, w: '我' },
    { j: '1', idx: -1, beat: 1, dur: .5, g: 'a', w: '們' },
    { j: '2', idx: 0, beat: 1.5, dur: .5, g: 'a', w: '一' },
    { j: '3', idx: 1, beat: 2, dur: 2, w: '起' },
  ] },
  { chord: 'A/C♯', notes: [
    { j: '2', idx: 0, beat: 0, dur: .5, g: 'b', w: '唱' },
    { j: '1', idx: -1, beat: .5, dur: .5, g: 'b', w: '這' },
    { j: '7', low: 1, idx: -2, beat: 1, dur: .5, g: 'b', w: '首' },
    { j: '6', low: 1, idx: -3, beat: 1.5, dur: .5, g: 'b', w: '歌' },
    { j: '5', low: 1, idx: -4, beat: 2, dur: 2, w: '吧' },
  ] },
];

/* five-line staff. x0,y0 = top-left of the top line; width = total width. cls prefix for colours. */
export function staff(x0, y0, width, o = {}) {
  const sp = 10, bottom = y0 + 40, yOf = i => bottom - i * 5;
  const lyrics = o.lyrics !== false, chords = o.chords !== false;
  let s = '';
  for (let i = 0; i < 5; i++) s += `<line class="st-l" x1="${x0}" y1="${y0 + i * sp}" x2="${x0 + width}" y2="${y0 + i * sp}"/>`;
  // clef (Noto Music), key signature (F#5, C#5), time signature
  s += `<text class="st-clef" x="${x0 + 2}" y="${y0 + 31}">&#x1D11E;</text>`;
  s += sharp(x0 + 40, yOf(8)) + sharp(x0 + 50, yOf(5));
  s += `<text class="st-time" x="${x0 + 70}" y="${y0 + 19}" text-anchor="middle">4</text><text class="st-time" x="${x0 + 70}" y="${y0 + 39}" text-anchor="middle">4</text>`;
  const m0 = x0 + 88, mw = (x0 + width - m0) / 2;
  const heads = [];
  BARS.forEach((bar, bi) => {
    const ms = m0 + bi * mw, inner = mw - 34;
    bar.notes.forEach((n, ni) => {
      const cx = ms + 18 + n.beat * inner / 4, cy = yOf(n.idx);
      heads.push({ ...n, cx, cy, bi, ni });
    });
    s += `<line class="st-bar" x1="${f(ms + mw)}" y1="${y0}" x2="${f(ms + mw)}" y2="${bottom}"/>`;
  });
  // final bar thicker
  s += `<line class="st-bar end" x1="${f(m0 + 2 * mw - 3)}" y1="${y0}" x2="${f(m0 + 2 * mw - 3)}" y2="${bottom}"/>`;
  // beams: stems of a group end on the line through first/last default stem tops
  const groups = {};
  heads.forEach(h => { if (h.g) (groups[h.g] = groups[h.g] || []).push(h); });
  const stemTop = h => h.cy - 33;
  const beamY = {};
  for (const [g, hs] of Object.entries(groups)) {
    const a = hs[0], b = hs[hs.length - 1];
    const ya = stemTop(a), yb = stemTop(b), xa = a.cx + 5.3, xb = b.cx + 5.3;
    hs.forEach(h => { beamY[h.bi + '-' + h.ni] = ya + (yb - ya) * ((h.cx + 5.3 - xa) / ((xb - xa) || 1)); });
    s += `<path class="st-beam" d="M${f(xa - .7)} ${f(ya)}L${f(xb + .7)} ${f(yb)}L${f(xb + .7)} ${f(yb + 4.6)}L${f(xa - .7)} ${f(ya + 4.6)}Z"/>`;
  }
  heads.forEach(h => {
    // ledger lines below the staff
    for (let L = -2; L >= h.idx; L -= 2) s += `<line class="st-l led" x1="${f(h.cx - 10)}" y1="${yOf(L)}" x2="${f(h.cx + 10)}" y2="${yOf(L)}"/>`;
    const open = h.dur >= 2;
    s += `<ellipse class="st-head${open ? ' open' : ''}" cx="${f(h.cx)}" cy="${f(h.cy)}" rx="${open ? 5.4 : 5.8}" ry="${open ? 3.9 : 4.2}" transform="rotate(-20 ${f(h.cx)} ${f(h.cy)})"/>`;
    const top = h.g ? beamY[h.bi + '-' + h.ni] : stemTop(h);
    s += `<line class="st-stem" x1="${f(h.cx + 5.3)}" y1="${f(h.cy - 1)}" x2="${f(h.cx + 5.3)}" y2="${f(top)}"/>`;
    if (chords && h.ni === 0) s += `<text class="st-chord" x="${f(h.cx - 5)}" y="${y0 - 14}">${BARS[h.bi].chord}</text>`;
    if (lyrics) s += `<text class="st-w" x="${f(h.cx)}" y="${bottom + 40}" text-anchor="middle">${h.w}</text>`;
  });
  return { svg: s, heads };
}
function sharp(x, y) {
  return `<g class="st-sharp"><line x1="${x - 1.8}" y1="${y - 8}" x2="${x - 1.8}" y2="${y + 9}"/><line x1="${x + 1.8}" y1="${y - 9}" x2="${x + 1.8}" y2="${y + 8}"/><line class="w" x1="${x - 4}" y1="${y - 1.5}" x2="${x + 4}" y2="${y - 3.5}"/><line class="w" x1="${x - 4}" y1="${y + 3.5}" x2="${x + 4}" y2="${y + 1.5}"/></g>`;
}

/* jianpu: baseline y; x0..x0+width */
export function jianpu(x0, y, width, o = {}) {
  let s = o.key === false ? '' : `<text class="jp-key" x="${x0}" y="${y - 52}">1=D　4/4</text>`;
  const m0 = x0 + 8, mw = (width - 8) / 2;
  BARS.forEach((bar, bi) => {
    const ms = m0 + bi * mw, inner = mw - 30, X = b => ms + 16 + b * inner / 4;
    const byBeat = {};
    bar.notes.forEach(n => {
      const x = X(n.beat);
      s += `<text class="jp-n" x="${f(x)}" y="${y}" text-anchor="middle">${n.j}</text>`;
      const under = n.dur < 1;
      if (n.low) s += `<circle class="jp-dot" cx="${f(x)}" cy="${y + (under ? 13 : 8)}" r="1.9"/>`;
      if (o.lyrics !== false) s += `<text class="st-w" x="${f(x)}" y="${y + 32}" text-anchor="middle">${n.w}</text>`;
      if (under) (byBeat[Math.floor(n.beat)] = byBeat[Math.floor(n.beat)] || []).push(x);
      for (let k = 1; k < n.dur; k++) s += `<line class="jp-dash" x1="${f(X(n.beat + k) - 7)}" y1="${y - 7}" x2="${f(X(n.beat + k) + 7)}" y2="${y - 7}"/>`;
    });
    Object.values(byBeat).forEach(xs => { s += `<line class="jp-u" x1="${f(xs[0] - 7)}" y1="${y + 5}" x2="${f(xs[xs.length - 1] + 7)}" y2="${y + 5}"/>`; });
    s += `<line class="jp-bar" x1="${f(ms + mw)}" y1="${y - 20}" x2="${f(ms + mw)}" y2="${y + 4}"/>`;
    if (o.chords !== false) s += `<text class="st-chord" x="${f(X(0) - 5)}" y="${y - 30}">${bar.chord}</text>`;
  });
  return s;
}

/* guitar chord sheet, flow style: chord name above the syllable it lands on */
export function chordsheet(x0, y, o = {}) {
  const chars = BARS.flatMap((b, bi) => b.notes.map((n, ni) => ({ w: n.w, c: ni === 0 ? b.chord : '' })));
  let s = '', x = x0;
  chars.forEach((c, i) => {
    if (c.c) s += `<text class="cs-c" x="${x}" y="${y - 24}">${c.c}</text>`;
    s += `<text class="cs-w" x="${x}" y="${y}">${c.w}</text>`;
    x += (o.gap || 22) + (i === 3 ? (o.gap || 22) : 0);
  });
  return s;
}
