/* Mustisheet reader: image → .mst via the page's Claude capability (sample) */
(function (global) {
  'use strict';

  let _sample = null, _probed = false;
  async function getSample() {
    if (_probed) return _sample;
    _probed = true;
    try {
      if (global.claude && typeof global.claude.use === 'function') {
        _sample = await Promise.race([global.claude.use('sample'), new Promise(r => setTimeout(() => r(null), 12000))]);
      }
    } catch (e) { _sample = null; }
    return _sample;
  }
  async function available() {
    const s = await getSample();
    if (!s) return false;
    try { const lim = await s.limits(); return lim && lim.images !== false; } catch (e) { return true; }
  }

  function loadImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = (e) => { URL.revokeObjectURL(url); rej(new Error('無法讀取圖片')); };
      img.src = url;
    });
  }
  function toCanvas(img, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  function canvasBlob(c, type, q) { return new Promise(res => c.toBlob(res, type || 'image/png', q)); }

  /** find horizontal strips (systems) by ink projection */
  function findStrips(c) {
    const ctx = c.getContext('2d');
    const { width: w, height: h } = c;
    const data = ctx.getImageData(0, 0, w, h).data;
    const ink = new Array(h).fill(0);
    for (let y = 0; y < h; y++) {
      let cnt = 0;
      const row = y * w * 4;
      for (let x = 0; x < w; x += 2) { const i = row + x * 4; const lum = (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11); if (lum < 150) cnt++; }
      ink[y] = cnt;
    }
    const thr = Math.max(2, w * 0.002);
    const gapMin = Math.max(14, Math.round(h * 0.012));
    const segs = [];
    let y = 0;
    while (y < h) {
      while (y < h && ink[y] <= thr) y++;
      if (y >= h) break;
      const start = y;
      let blank = 0, end = y;
      while (y < h) {
        if (ink[y] > thr) { blank = 0; end = y; } else { blank++; if (blank >= gapMin) break; }
        y++;
      }
      segs.push([start, end]);
    }
    // merge tiny segments into the previous one (lyrics / chord rows separated by a gap)
    const merged = [];
    for (const s of segs) {
      const hgt = s[1] - s[0];
      if (merged.length && (hgt < 40 || (s[0] - merged[merged.length - 1][1]) < gapMin * 1.6 && hgt < 70)) merged[merged.length - 1][1] = s[1];
      else merged.push(s.slice());
    }
    return merged.filter(s => s[1] - s[0] >= 20);
  }
  function cropStrip(c, y0, y1, margin) {
    const m = margin || 8;
    const a = Math.max(0, y0 - m), b = Math.min(c.height, y1 + m);
    const out = document.createElement('canvas');
    out.width = c.width; out.height = b - a;
    out.getContext('2d').drawImage(c, 0, a, c.width, b - a, 0, 0, c.width, b - a);
    return out;
  }

  function extractMst(text) {
    const m = /```(?:mst|mustisheet|text)?\s*\n([\s\S]*?)```/i.exec(text);
    const body = m ? m[1].trim() : text.replace(/^[\s\S]*?(?=^(title|key|time|\[)[^\n]*$)/m, '').trim();
    return sanitize(body) + '\n';
  }
  /** make model output safe for the parser: stray prose on a melody line becomes a trailing `# ?` comment */
  function sanitize(body) {
    return body.split('\n').map(line => {
      const t = line.trim();
      if (!t || /^#/.test(t) || /^(w\d*|v2w)\s*:/.test(t) || !t.includes('|')) return line;
      // strip bracketed parts, then look for CJK / prose outside tokens
      const bare = t.replace(/\[[^\]]*\]|<[^>]*>/g, m => ' '.repeat(m.length));
      const cm = /(^|\s)#(\s|\?|$)/.exec(bare);
      const scan = cm ? bare.slice(0, cm.index) : bare;
      const bad = /[　-鿿豈-﫿＀-￯]|[A-Za-z]{3,}/.exec(scan);
      if (!bad) return line;
      const cut = bad.index;
      const head = t.slice(0, cut).replace(/\s+$/, '');
      const tail = t.slice(cut).replace(/^\s*#\s*\??\s*/, '').trim();
      return head + '   # ? ' + tail;
    }).join('\n');
  }

  const RULES = `你是樂譜辨識引擎。請把圖片中的樂譜轉成 Mustisheet（.mst）純文字格式。只輸出 \`\`\`mst 圍欄內的內容，不要任何說明。

辨識要點（照順序做）：
1. 先判斷圖是哪一種譜：五線譜 lead sheet／簡譜／吉他和弦譜（只有和弦與歌詞）。有多少資訊就寫多少層：和弦+歌詞一定寫；看得到旋律才寫旋律行；看不到的不要編。
2. 五線譜：先數每一行有幾個小節，再逐小節讀；每小節的拍數必須等於拍號（弱起的第一小節例外）。音高由譜號、調號換算成**首調級數**（key: 的大調主音 = 1 = do，例如 key: E 時 E=1、B=5；key: G 時 G=1、D=5），高八度加 '，低八度加 ,。8va／8vb 線：音符寫實際發聲音高，並用 <8va> 或 <8vb> … <loco> 包起來。
3. 簡譜：數字照原譜**一字不改地抄**（1 2 3 4 5 6 7 = do re mi fa sol la ti，5 就寫 5），絕對不要換算成別的調或改寫成音名；「1=X」的 X 寫進 key:（1=E → key: E）。底線一條=八分、兩條=十六分；數字上方一點=高八度（寫 '），兩點=高兩個八度（''），下方的點=低八度（,）；- 是延長一拍；數字後的點是附點（二分附點 = 3 拍，寫成 X - -）。弧線：同音高相連=延音線 ~，不同音高=圓滑線 ( )，要看清楚弧線從哪個數字開始到哪個數字結束。
4. 和弦寫在它正上方（或正下方）那個音的前面；小節開頭沒和弦就不寫（表示延續）。吉他和弦譜用 [和弦]夾在歌詞裡 的寫法。
5. 歌詞一個字對一個音，w: 緊接在旋律行後；先看每個字正下方是哪個數字再對齊，原譜沒印字的音用 _ 占位；同一行有兩段歌詞就寫兩行 w:；英文一個音節一個音，音節用 - 連（Ho-ly）。被延音線 ~ 連到的音、圓滑線 ( ) 內第二個以後的音、休止符 0 都不佔歌詞。
6. 結構照原譜：段落框→[段名]；小節線要分清楚：細＋粗（沒有點）＝終止線 |]，兩條細線＝ ||，有兩個點的才是反覆 |: 或 :|（終止線常被誤看成反覆，請放大確認有沒有點）；房 <1.> <2.>；<Fine> <D.S.> <D.S. al Coda> <To Coda> <Coda> <Segno> <To Chorus>；中途換拍號 <2/4>。原譜的每一行 = 文字的一行，不要自己換行。
7. 沒有調號可看（例如只有和弦的吉他譜）時，用和弦推調：最常出現、段落結尾落點的大三和弦通常是主和弦；小調歌寫成 Xm（級數仍以關係大調記）。
8. 看不清楚或不確定的地方，照最可能的寫，並在該行最後加「 # ? 原因」註解；不要省略小節。`;

  function basePrompt(spec) {
    return RULES + '\n\n以下是 Mustisheet 格式規格：\n\n' + spec + '\n';
  }

  /**
   * Read images into .mst text.
   * opts: {mode:'whole'|'strips', onProgress(msg, frac), signal, spec, hint}
   */
  async function readImages(files, opts) {
    opts = opts || {};
    const sample = await getSample();
    if (!sample) throw new Error('此頁面無法呼叫 Claude 讀圖（請在 claude.ai 內開啟此 artifact，或把圖片貼到聊天讓 Claude 轉成 .mst）。');
    const spec = opts.spec || '';
    const prog = opts.onProgress || (() => {});
    const hint = opts.hint ? `\n使用者補充：${opts.hint}\n` : '';
    // model choice: default Opus 5.5 (user preference); 'auto' lets the platform pick the complex tier
    const mo = { modelTier: 'complex', cache: false };
    if (opts.model && opts.model !== 'auto') { mo.model = opts.model; mo.effort = opts.effort || 'medium'; }
    let applied = null;
    const noteApplied = (r) => { if (r && r.modelApplied && !applied) { applied = r.modelApplied; if (opts.onModel) opts.onModel(applied); } return r; };
    const outParts = [];
    const total = files.length;
    for (let fi = 0; fi < files.length; fi++) {
      const file = files[fi];
      prog(`讀取圖片 ${fi + 1}/${total}…`, fi / total);
      const img = await loadImage(file);
      const canvas = toCanvas(img, 1800);
      const pageNote = total > 1 ? `這是同一首歌的第 ${fi + 1} 張（共 ${total} 張）圖片${fi > 0 ? '，接續前面的內容，不要重複 header（title/key 等）' : ''}。` : '';
      if (opts.mode === 'strips') {
        const strips = findStrips(canvas);
        prog(`第 ${fi + 1} 張：切成 ${strips.length} 行，先讀標題與結構…`, fi / total);
        // pass 1: header + structure
        const small = toCanvas(img, 1100);
        const r1 = noteApplied(await sample([{ role: 'user', content: basePrompt(spec) + hint + pageNote + '\n第一步：只輸出 header（title/subtitle/key/time/tempo/mood/composer/lyricist/copyright…能看到的都寫），以及這張圖從上到下的段落名稱清單（每行一個，用 `# 段落: 名稱` 的註解格式）。不要輸出旋律。' }], { images: [await canvasBlob(small, 'image/png')], ...mo, signal: opts.signal }));
        const header = extractMst(r1.text || '');
        if (fi === 0) outParts.push(header.replace(/^#\s*段落:.*$/gm, '').trim() + '\n');
        const sectionList = (header.match(/^#\s*段落:\s*(.+)$/gm) || []).map(s => s.replace(/^#\s*段落:\s*/, '').trim());
        const keyLine = (header.match(/^key:.*$/m) || [''])[0];
        const timeLine = (header.match(/^time:.*$/m) || [''])[0];
        let prev = '';
        for (let si = 0; si < strips.length; si++) {
          if (opts.signal && opts.signal.aborted) throw new Error('已取消');
          prog(`第 ${fi + 1} 張：讀第 ${si + 1}/${strips.length} 行…`, (fi + (si + 1) / strips.length) / total);
          const sc = cropStrip(canvas, strips[si][0], strips[si][1], 10);
          const ctxText = `已知：${keyLine} ${timeLine}。段落清單：${sectionList.join('、') || '（未知）'}。` +
            (prev ? `上一行輸出是：\n${prev}\n` : '') +
            `\n現在給你的是整張譜的第 ${si + 1} 行（共 ${strips.length} 行）。只輸出這一行對應的 .mst 內容：若這一行是新段落的開頭，先寫 [段名]；然後是這一行的旋律行（含和弦、小節線）和 w: 歌詞行；若是純和弦歌詞行就輸出和弦歌詞行。不要重複 header。`;
          const r = noteApplied(await sample([{ role: 'user', content: basePrompt(spec) + hint + ctxText }], { images: [await canvasBlob(sc, 'image/png')], ...mo, signal: opts.signal }));
          const part = extractMst(r.text || '').replace(/^(title|subtitle|key|time|tempo|mood|composer|lyricist|arranger|copyright|source|scripture|capo)\s*:.*$/gm, '').trim();
          if (part) { outParts.push(part + '\n'); prev = part; }
        }
      } else {
        prog(`第 ${fi + 1} 張：送給 Claude 辨識中（整張）…`, (fi + 0.3) / total);
        const r = noteApplied(await sample([{ role: 'user', content: basePrompt(spec) + hint + pageNote + '\n請輸出整張圖的完整 .mst。' }], { images: [await canvasBlob(canvas, 'image/png')], ...mo, signal: opts.signal, onText: opts.onText }));
        let part = extractMst(r.text || '');
        if (fi > 0) part = part.replace(/^(title|subtitle|key|time|tempo|mood|composer|lyricist|arranger|copyright|source|scripture|capo)\s*:.*$/gm, '').trim() + '\n';
        outParts.push(part);
      }
    }
    prog('完成', 1);
    return outParts.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  global.MstReader = { available, readImages, findStrips, toCanvas, loadImage, extractMst, sanitize };
})(typeof window !== 'undefined' ? window : globalThis);
