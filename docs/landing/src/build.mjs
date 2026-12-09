import fs from 'node:fs';
import { staff, jianpu, chordsheet } from './svg.mjs';
const A = (id) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="d-head" d="M0 0L10 5L0 10z"/></marker>`;

/* ---------- hero ---------- */
function hero() {
  let s = `<svg class="mock" viewBox="0 0 640 462" role="img" aria-label="示意圖：左上是一張樂譜照片，箭頭指向右上的 .mst 文字，再往下指向排好的五線譜，五線譜上有播放游標"><defs>
<linearGradient id="ph" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d8d2c6"/><stop offset="1" stop-color="#a69e90"/></linearGradient>
<linearGradient id="pp" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbf8f1"/><stop offset="1" stop-color="#e9e4d8"/></linearGradient>
<marker id="ma" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path class="m-ahead" d="M0 0L10 5L0 10z"/></marker></defs>`;
  // photo of a score
  s += `<g transform="rotate(-5 120 150)"><rect class="card-shadow" x="35" y="39" width="180" height="236" rx="9"/><rect x="30" y="30" width="180" height="236" rx="9" fill="url(#ph)"/>`;
  s += `<path d="M44 46L198 41L203 251L40 255Z" fill="url(#pp)"/><rect x="92" y="56" width="58" height="7" rx="2" fill="#4d4841"/><rect x="104" y="67" width="34" height="4" rx="2" fill="#8a8479"/>`;
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  [86, 144, 202].forEach(y => {
    for (let i = 0; i < 5; i++) s += `<line x1="52" y1="${y + i * 4}" x2="192" y2="${y + i * 4 - 1}" stroke="#8b857a" stroke-width=".8"/>`;
    s += `<line x1="52" y1="${y}" x2="52" y2="${y + 16}" stroke="#6b665d" stroke-width="1"/><line x1="192" y1="${y - 1}" x2="192" y2="${y + 15}" stroke="#6b665d" stroke-width="1"/>`;
    for (let x = 66; x < 188; x += 13 + Math.round(rnd() * 5)) {
      const ny = y + 2 + Math.round(rnd() * 7) * 2;
      s += `<ellipse cx="${x}" cy="${ny}" rx="2.6" ry="1.9" fill="#3b3732" transform="rotate(-20 ${x} ${ny})"/><line x1="${x + 2.4}" y1="${ny}" x2="${x + 2.4}" y2="${ny - 11}" stroke="#3b3732" stroke-width=".8"/>`;
    }
    for (let x = 64; x < 186; x += 13) s += `<rect x="${x}" y="${y + 24}" width="8" height="5" rx="1" fill="#7d776c" opacity=".8"/>`;
  });
  s += `<rect x="30" y="30" width="180" height="236" rx="9" fill="none" stroke="rgba(0,0,0,.12)"/></g>`;
  s += `<path class="m-arrow" d="M214 128H244" marker-end="url(#ma)"/>`;
  // .mst card
  s += `<rect class="card-shadow" x="255" y="33" width="364" height="212" rx="14"/><rect class="code-bg" x="250" y="28" width="364" height="212" rx="14" stroke="rgba(255,255,255,.1)"/>`;
  s += [0, 1, 2].map(i => `<circle cx="${268 + i * 14}" cy="45" r="4" fill="rgba(255,255,255,.18)"/>`).join('') + `<text class="ct" x="318" y="49"><tspan class="d">範例.mst</tspan></text><line x1="250" y1="60" x2="614" y2="60" stroke="rgba(255,255,255,.08)"/>`;
  const L = [
    '<tspan class="k">title:</tspan> 範例', '<tspan class="k">key:</tspan> D', '<tspan class="k">time:</tspan> 4/4', '',
    '<tspan class="s">[Verse]</tspan>',
    '| <tspan class="c">[D]</tspan> 1 1_ 2_ 3 - | <tspan class="c">[A/C#]</tspan> 2_ 1_ 7,_ 6,_ 5, - |',
    '<tspan class="w">w: 我 們 一 起 唱 這 首 歌 吧</tspan>'];
  L.forEach((t, i) => { if (t) s += `<text class="ct" x="266" y="${86 + i * 21}" xml:space="preserve">${t}</text>`; });
  s += `<path class="m-arrow" d="M432 246V266" marker-end="url(#ma)"/>`;
  // rendered sheet
  s += `<rect class="card-shadow" x="29" y="277" width="592" height="180" rx="14"/><rect class="card-bg" x="24" y="272" width="592" height="180" rx="14"/>`;
  let cx = 40;
  ['五線譜', '簡譜', '吉他譜', '吉他分散譜'].forEach((t, i) => { const w = t.length * 12 + 22; s += `<rect class="chip${i ? '' : ' on'}" x="${cx}" y="284" width="${w}" height="22" rx="11"/><text class="chip-t${i ? '' : ' on'}" x="${cx + w / 2}" y="299" text-anchor="middle">${t}</text>`; cx += w + 6; });
  s += `<text class="m-lab" x="600" y="299" text-anchor="end">key D・4/4</text>`;
  const st = staff(44, 344, 556);
  s += st.svg;
  const a = st.heads[0].cx, b = st.heads[st.heads.length - 1].cx;
  s += `<g class="playhead" style="--run:${Math.round(b - a)}px"><rect class="ph-band" x="${a - 9}" y="318" width="18" height="114" rx="6"/><line class="ph-line" x1="${a}" y1="320" x2="${a}" y2="430"/></g>`;
  return s + '</svg>';
}

/* ---------- flow ---------- */
function flow() {
  const box = (x, y, w, h, t, sub, cls = 'd-box', mono = false) => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/><text class="d-t${mono ? ' d-m' : ''}" x="${x + w / 2}" y="${y + h / 2 - 4}" text-anchor="middle">${t}</text><text class="d-s" x="${x + w / 2}" y="${y + h / 2 + 15}" text-anchor="middle">${sub}</text>`;
  let s = `<svg class="dia wide" viewBox="0 0 1100 352" role="img" aria-label="流程圖：譜的照片進入讀圖佇列（依檔名分組、AI 辨識、檢查拍數與歌詞），產生 .mst 純文字；接著驗證（驗證清單、原稿對照、人工檢查通過），再使用（五種譜型、練習播放、匯出）。驗證時改的是同一份文字。"><defs>${A('fa')}</defs>`;
  s += box(16, 72, 140, 72, '譜的照片', 'PNG、JPG，多首多頁');
  s += `<rect class="d-group" x="184" y="24" width="280" height="290" rx="16"/><text class="d-lab" x="204" y="52">讀圖佇列（在背景跑）</text>`;
  s += box(204, 72, 240, 58, '依檔名分組', '歌名 1/2、_p1、第N頁 → 一首一卡');
  s += box(204, 150, 240, 58, 'AI 辨識', '一首一個工作，預設同時 2 首');
  s += box(204, 228, 240, 58, '檢查拍數與歌詞', '有錯請模型自動修一次');
  s += `<path class="d-arrow" d="M324 130V148" marker-end="url(#fa)"/><path class="d-arrow" d="M324 208V226" marker-end="url(#fa)"/>`;
  s += `<path class="d-arrow" d="M156 108H182" marker-end="url(#fa)"/>`;
  s += `<rect class="d-key" x="494" y="112" width="126" height="112" rx="12"/><text class="d-t d-m" x="557" y="152" text-anchor="middle" style="font-size:20px">.mst</text><text class="d-s" x="557" y="178" text-anchor="middle">純文字</text><text class="d-s" x="557" y="198" text-anchor="middle">一首一個檔</text>`;
  s += `<path class="d-arrow" d="M464 168H492" marker-end="url(#fa)"/>`;
  s += `<rect class="d-group cool" x="650" y="24" width="210" height="290" rx="16"/><text class="d-lab" x="668" y="52">驗證（你來確認）</text>`;
  s += box(666, 72, 178, 58, '驗證清單', '# ?、拍數不合的小節');
  s += box(666, 150, 178, 58, '原稿對照', '拖曳、放大、縮放');
  s += box(666, 228, 178, 58, '人工檢查通過', '存進本機曲庫');
  s += `<path class="d-arrow" d="M755 130V148" marker-end="url(#fa)"/><path class="d-arrow" d="M755 208V226" marker-end="url(#fa)"/>`;
  s += `<path class="d-arrow" d="M620 168H648" marker-end="url(#fa)"/>`;
  s += `<path class="d-arrow back" d="M666 101H640V196H622" marker-end="url(#fa)"/><text class="d-al" x="557" y="250" text-anchor="middle">驗證時改的</text><text class="d-al" x="557" y="266" text-anchor="middle">也是這份文字</text>`;
  s += `<rect class="d-group" x="890" y="24" width="194" height="290" rx="16"/><text class="d-lab" x="908" y="52">使用</text>`;
  s += box(906, 72, 162, 58, '五種譜型', '移調、Capo、每行小節');
  s += box(906, 150, 162, 58, '練習播放', '伴奏、循環、和弦替代');
  s += box(906, 228, 162, 58, '匯出', 'PNG PDF HTML WAV MIDI');
  s += `<path class="d-arrow" d="M860 168H888" marker-end="url(#fa)"/>`;
  return s + '</svg>';
}

/* ---------- explainer ---------- */
function explain() {
  let s = `<svg class="dia mid" viewBox="0 0 600 404" role="img" aria-label="同一段 .mst 的三種排法：上面是五線譜（D 大調、4/4，和弦 D 與 A/C♯，歌詞我們一起唱這首歌吧），中間是簡譜，下面是和弦寫在歌詞上方的吉他和弦譜">`;
  s += `<text class="d-lab" x="16" y="18">五線譜</text>`;
  s += staff(20, 62, 564).svg;
  s += `<line x1="16" y1="148" x2="584" y2="148" stroke="var(--line)"/>`;
  s += `<text class="d-lab" x="16" y="174">簡譜</text>`;
  s += jianpu(20, 256, 564, { key: true });
  s += `<line x1="16" y1="306" x2="584" y2="306" stroke="var(--line)"/>`;
  s += `<text class="d-lab" x="16" y="332">吉他和弦譜（流水）</text>`;
  s += chordsheet(36, 388, { gap: 30 });
  return s + '</svg>';
}

let html = fs.readFileSync(new URL('./index.src.html', import.meta.url), 'utf8');
html = html.replace('{{HERO}}', hero()).replace('{{FLOW}}', flow()).replace('{{EXPLAIN}}', explain());
fs.writeFileSync(new URL('../index.html', import.meta.url), html) // docs/landing/index.html;
console.log('built', html.length);
