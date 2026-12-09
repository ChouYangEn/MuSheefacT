# 前端實作筆記（static/ · tests/js/）

> 前端代理（Opus-B）交接用；之後併入 `docs/HANDOVER.md`。範圍：`static/**`、`tests/js/**`、`scripts/fetch_vendor.py`、本檔。
> 原則：從 `reference/artifact-src/` 移植（版面、CSS、互動照舊），資料全部來自 `data/*.json`，設定來自 config，MST v2 依 `docs/MST-SPEC.md`。

## 1. 怎麼跑

| 方式 | 指令 | 網址 | 說明 |
|---|---|---|---|
| Flask（正式） | `run.bat` 或 `python app.py` | `http://127.0.0.1:5002/` | `/api/*` 全部可用：讀圖、伺服器曲庫、`/api/spec`… |
| 靜態（不需 Python 套件） | 在**專案根目錄** `python -m http.server 8765` | `http://127.0.0.1:8765/static/index.html` | 自動退回讀 `/data/*.json`、`/config.default.json`、`/data/examples/`、`/docs/MST-SPEC.md`；曲庫改存 localStorage；讀圖停用（對話框會說明） |
| 單檔離線 | 匯出 → MuSheefacT HTML | `file:///…/xxx.musheefact.html` | CSS / JS / VexFlow / 資料表 / config / 規格全部內嵌 |

VexFlow：預設 CDN（`config.vendor.vexflow.cdn`），失敗時試 `vendor.vexflow.local`；離線請 `python scripts/fetch_vendor.py`（見 `static/vendor/README.md`）。VexFlow 載不到時，五線譜／簡易和弦五線譜／鋼琴分譜／低音（譜表）按鈕自動停用，其餘視圖照常。

測試：`node tests/js/run.js`（不需 npm 套件；exit 0 = 全過）。

## 2. 檔案與模組（一個檔一個 global）

| 檔 | global | 內容 |
|---|---|---|
| `js/api.js` | `MstApi` | `boot()`（config → VexFlow → 資料表 → 各模組 `load()`）、`config()`、`data(name)`、`parse(text)`、`ocr(files, opts, onProgress)`、`library.{list,get,save,remove,source}`、`spec()`、`examples()`、`example(item)`、`providers()`、`hasBackend()` |
| `js/theory.js` | `MstTheory` | 調／級數／和弦；表格由 `load(theory.json)` 填入 |
| `js/parser.js` | `MstParser` | MST v1/v2 → Song（§9；欄位名對齊 `mst/parser.py`） |
| `js/serializer.js` | `MstSerializer` | Song → .mst（round-trip）、`upgradeText()`（加 `mst: 2`） |
| `js/chords.js` | `MstChords` | 指法庫／E-A 型生成／和弦圖；`load(chords.json)`；`voicing(name, custom, instrument)` |
| `js/patterns.js` | `MstPatterns` | 刷法／分散清單 `load(patterns.json)` + 切片演算法 |
| `js/subst.js` | `MstSubst` | 替代／過渡／進行；`load(subst_rules.json, progressions.json)` |
| `js/svgutil.js` | `MstSvg` | SVG 工具、字寬量測、SVG→canvas；`setFonts(config.render.fonts)` |
| `js/render.js` | `MstRender` | A4 分頁、五線譜、簡譜、流水和弦譜、視圖註冊表；`SIGNATURE.text` = `config.render.signature` |
| `js/piano.js` | `MstPiano` | `piano`（自動和弦塊或明寫 `rh:`/`lh:`）、`pianofull`（主旋律＋`lh:`）、低音譜表 |
| `js/chart.js` | `MstChart` | 吉他節拍格譜、分散 TAB（`arp` 有 `tab:` 時改畫明寫 TAB） |
| `js/tab.js` | `MstTab` | `tab` 視圖（明寫 TAB，弦數取自 `tuning`）、`bass` 視圖（低音譜表或 `instrument: bass` 時 4 弦 TAB） |
| `js/audio.js` / `practice.js` / `export-audio.js` | `MstAudio` / `MstPractice` / `MstAudioExport` | Karplus-Strong 吉他、鋼琴音色、節拍器；時間軸；WAV |
| `js/edit.js` | `MstEdit` | 譜上點選編輯、驗證模式（未改邏輯） |
| `js/app.js` | `MstApp` | UI 殼：模式、視圖、匯入匯出、曲庫、設定、練習列 |

載入順序見 `index.html`（`api.js`、`app.js` 最後）。任何模組在 `MstApi.boot()` 完成前不渲染（`renderNow` 有 `booted` 守門）。

## 3. 資料與設定的形狀（前端期待）

### 3.1 `/api/config`（退回 `config.default.json`）
用到的鍵：`server.{host,port}`、`render.{default_view, fonts.{sans,serif}, signature, footer?}`、`vendor.vexflow.{mode,cdn,local}`、`vendor.jspdf.{mode,cdn,local}`（可選）、`practice.{default_bpm,count_in}`、`ai.provider`、`ai.model.{ocr,compose,fast}`、`ai.ocr.mode`、`ai.vision` 或 `ai.supports_images`（false 時停用讀圖）、`version`（可選，顯示在頁尾）。
前端只讀，不寫；單檔匯出時會把 `ai` 以外的 config 內嵌。

### 3.2 `/api/data/<name>`（退回 `/data/<name>.json`）
`theory`：`chord_intervals, quality_aliases, key_sig_sharps, sharp_names, flat_names, flat_keys, transpose_key_names.{major,minor}`
`chords`：`voicings{name:{frets,fingers?,base?}}, shapes.{E,A}, root_fret.{E,A}, tuning, string_midi`；可選 `instruments.<name>.{voicings,tuning,string_midi}`（ukulele/bass 指法庫，前端已支援）
`patterns`：`strums[]`（或 `rhythms[]`）、`picks[]`
`subst_rules`：`passing[]`、`alternatives[]`（見 3.3）
`progressions`：`progressions[{id,name,spec}]`

### 3.3 `subst_rules.alternatives` — 兩種形狀都支援
1. **typed（後端現行，`mst/subst.py`）**：`{id, kind:'beautify'|'functional'|'by_quality'|'passing'|…, where:{mode, basis:'rel'|'tonic'}, match:{slash?, deg?, deg_not?, family?, family_in?, family_not?, quality_in?}, to:{quality? | token? | drop_bass? | keep_bass? | bass_deg? | fill_third?}, why, chromatic, exclusive?, open_only?, context?}`。前端 `typedAlternatives()` 是 `mst/subst.py alternatives()` 的逐行移植：預設 kinds = beautify + functional；有 exclusive 規則時只留 exclusive；都沒對到時用 `by_quality`；`open_only` 要求指法有空弦且 ≤4 格；`chromatic:false` 時過濾掉加入調外音的建議。`kind:'passing'` 且有 `f/t/ins` 的會併入過渡和弦規則。
2. **簡式（前端最初提案，向下相容）**：`[{when:{slash?,family?,q?,deg?,not_deg?}, add:[{name:'{r}add9', why, if?:{…}}], stop?:true}]`，佔位 `{r}` 根音、`{q}` 品質、`{bass}`、`{d1}…{d7}` 級數音名；第一條符合的規則生效。
陣列為空時退回內建移植（reference `subst.js alternatives()` 原樣，`alternativesBuiltin()`）。測試會檢查 typed 規則涵蓋所有 reference 建議。

### 3.4 其他 API（前端呼叫方式）
- `POST /api/ocr` multipart：`images[]`（多檔）、`mode`、`hint`、`model?`、`provider?`。回應 `{text, model?, per_image?}`，或 `{job_id}` → 每 1.2 秒 `GET /api/jobs/<id>`，接受 `{status|state: running|queued|pending|done|finished|success|error|failed, progress?: 0–1 或 0–100, message?, text? | result:{text,model}}`。
- `GET /api/library` → 陣列或 `{items|songs:[…]}`（每筆至少 `id,title`，可有 `key, updatedAt|updated_at|mtime, mst|text`）；`GET /api/library/<id>` → `{mst|text, images?|source_images?}`（或包在 `song` 裡）；`PUT /api/library/<id>` body `{title, key, mst, id?, images?, updatedAt}`（新歌的 id = `meta.id` 或 title 的 slug）；`DELETE /api/library/<id>`。
- `GET /api/spec` → text/markdown 或 JSON `{text|spec|markdown}`。
- `GET /api/examples` → 陣列或 `{items|examples}`（`missing:true` 的會略過；`local:true` 標「本機」）；靜態模式改讀 `data/examples/index.json` 再接 `data/examples/local/index.json`（撞名的本機 id 改成 `local-<id>`，同 `mst/datafiles.py`）；`GET /api/examples/<id>` → 純文字或 `{text|mst}`。
- `GET /api/ai/providers` → 陣列或 `{providers:[{name|id, available, vision|supports_images}]}`（設定對話框顯示）。
- `POST /api/parse` 已包好（`MstApi.parse`），目前 UI 未使用（JS 解析器即時跑）。

### 3.5 Song 形狀（JS 與 Python 對齊的部分）
`format, meta (views/tags/tuning 為陣列, swing 浮點, transpose-display 整數, chords['@uke'] 樂器指法), headerLines[{key,value,ln,comment?}], trivia{comments[{ln,text}], blank[ln]}, sections[{name, repeat, attrs, src, implicit?}], lines: melody{measures, lyrics[{label,syl,…}], translations[{text}], voices{v2…v9}, rh, lh, bass, tab, strum?, arp?, standalone?} | chordlyric{segments[{chord, optional?, text}], translations?} | text | ref{section,repeat} | raw{name,text}`；Note：`stacked`＝第 2 個起的疊音（不含主音）、`grace`＝前置裝飾音陣列、`artic[]`；Direction：`kind = dynamic | tempo(bpm) | breath | structure | text`；註解標記 `# @src …`/`# @ai …` → `origin{}`/`ai{}`。
前端額外欄位（渲染用，Python 沒有也無妨）：`line.v2`（= voices.v2 別名）、`note.tieOnExt / tieImplicit`、`measure.voltaSrc / timeSrc / sectionTime / marks`、`chordEvent.parsed.optional`、`song.views / instrument / tuning / capoMode / swing / tags / transposeDisplay`（由 meta 推得）、`section.key / time / tempo / capo / swing / view`。
`tests/js/run.js` 會讀 `tests/fixtures/*.expected.json`（後端 `scripts/make_fixtures.py` 產生）比對：段數、每段旋律行數、每行小節數、每小節和弦名、每小節音符 ticks。目前 5 份全部一致。

## 4. 功能對照（reference → 現況）

| 功能 | 狀態 |
|---|---|
| 五種視圖 staff / piano / jianpu / chart(吉他譜，節拍格＋流水) / arp | ✅ |
| 新視圖 tab / pianofull / bass（缺該層時按鈕自動停用並說明原因） | ✅ |
| 編輯／驗證／練習三模式、譜上點選就地編輯、`# ?` / `# ✓` 鎖定 | ✅（edit.js 原樣） |
| 練習：Karplus-Strong 吉他、鋼琴音色、節拍器、預備拍、循環、反覆展開、刷法／分散型、Tap、游標 | ✅ |
| v2 播放：`[X x2]` 段落重複與 `>> X xN` 展開、段落 `@tempo` 與 `<=N>` 速度表、`swing`、力度、斷奏／重音、裝飾音、疊音 | ✅ |
| WAV 匯出（OfflineAudioContext，含速度表） | ✅ |
| PNG（每頁／長圖）、PDF、MuSheefacT HTML（單檔離線）、.mst、複製 | ✅（PDF：有 `config.vendor.jspdf` 用 jsPDF，否則瀏覽器列印→另存 PDF） |
| 和弦替代對話框（替代／過渡／整段換進行試聽） | ✅（規則全來自 data） |
| 曲庫（伺服器 `/api/library`，靜態模式 localStorage）、內建譜例（`/api/examples`） | ✅ |
| 格式說明（`/api/spec` 或 docs/MST-SPEC.md） | ✅ |
| 讀圖（`/api/ocr` + job 輪詢；provider 不支援圖片或無伺服器時停用並說明） | ✅（需 app.py；本機只測到「無伺服器」路徑） |
| 設定對話框（唯讀） | ✅ |
| 手機版（底部分頁、編輯器抽屜、浮動播放鍵） | ✅（沿用原 CSS） |
| 品牌：MuSheefacT / Music Sheet Artifact；簽名、頁尾來自 config | ✅ |
| MST v2 解析：`mst` 版本、新 header 鍵、段落 `@屬性`、`>>`、`! * ^`、`{g}`、`+` 疊音、`[(G)]`、力度、`wt:`、`v2..v9`、行內 `strum:/arp:`、`tab:`、`rh:/lh:/bass:`、`drum:/uke:` | ✅ |
| v2 渲染：段落 `@key`（調號與級數換算）、`@time`、`@tempo/@capo` 顯示於段名、`→ Chorus ×2`、斷奏點／重音／延長記號、裝飾音小音符、疊音（五線譜和弦、簡譜直疊）、`(G)`、力度斜體粗體、`wt:` 斜體 | ✅ |

## 5. 已知缺口（依重要性）

1. **讀圖、伺服器曲庫、`/api/spec`、`/api/examples` 未對真正的 Flask 跑過**（寫這份時 `app.py` 尚未存在）；回應形狀照 PLAN §4 + 上面 3.4 的寬鬆解析。整合時請在瀏覽器跑一次 OCR 與曲庫存取。
2. **段落 `@view` 只解析不套用**（整份譜仍用同一視圖）；`@capo` 只顯示在段名，不改和弦換算；`capo-mode` 只在開檔時帶入選單。
3. **`v3`–`v9` 只在簡譜畫**（小字多列）；五線譜只畫 `v2`（與 reference 相同）。
4. **播放不使用明寫 `rh:/lh:/bass:/tab:`**（仍以和弦＋旋律合成）；`<cresc>/<dim>` 不做漸變；`D.S./D.C./Coda` 結構記號播放器未實作（reference 亦無）。
5. **鋼琴分譜／明寫 rh 的版面**：小節寬度以主旋律與歌詞估算，右手音符很密時可能擠；連音（tuplet）在明寫聲部只做基本處理。
6. 單檔匯出內嵌 VexFlow 需要能重新抓到它（CDN 或本機）；抓不到時會提示，檔案離線時五線譜類視圖不可用。
7. jsPDF 未列入 config：建議後端在 `config.default.json` 加 `"vendor": {"jspdf": {"mode": "cdn", "cdn": "<jsPDF 2.x umd URL>", "local": "static/vendor/jspdf.umd.min.js"}}`（`fetch_vendor.py` 會一併下載）；未設定時 PDF 走列印。

## 6. 刻意的行為差異（相對 reference）

- `:|` 若沒有 `|:`，回到最近的**雙小節線或段落開頭**（reference 回到全曲最近的 `|:`，常會跳回前奏）。
- 練習列「伴奏型」預設選「譜上指定」（檔案有 `strum:`/`arp:`/段落屬性時）；吉他譜／分散譜在此模式下逐行套用行內與段落覆蓋。
- 迴圈範圍選某段時只循環該段第一次出現的那一串（`>>` 引用的重複不算在內）。
- `x2` 段落重複在播放時展開（reference 只當標籤）；`照反覆記號` 關掉時不展開。

## 7. 手動測試清單

1. 靜態模式開 `/static/index.html`：匯入選單的「內建譜例」列出 `data/examples/index.json`＋（有的話）`data/examples/local/index.json` 的歌，本機的標「本機」，兩個都沒有就顯示「（沒有內建譜例）」；設定對話框顯示「未連線：靜態模式」、資料來源 `/data/*.json`。
2. 用「開啟檔案」開 `tests/fixtures/songs/` 的測試歌，每首切 8 個視圖：無旋律的 `vineyard-guitar.mst` 五線譜／簡譜停用；沒有 tab/lh/bass 的歌對應按鈕停用並有原因提示。
3. 開 `tests/js/fixtures/v2-features.mst`（貼進編輯器）：段名「Chorus ×2 (♩=78)」「Bridge (Key E)」、`wt:` 斜體、Ending 有 mf/cresc/♩=80/換氣、疊音、裝飾音、`(G)`、「→ Chorus ×2」；TAB 視圖 Bridge 畫明寫 TAB、其他行退回自動分散；鋼琴分譜下方左手；低音視圖。
4. 調號＋/−、Capo、換指型/升音高、級數顯示、套用到文字（含 `[(G)]` 與 `@key=` 一起移調）。
5. 練習：▶ 有聲、游標跟著走、節拍器、預備拍、循環段落、改速度不跳拍；伴奏型切刷法／分散；Tap。
6. 輸出音檔（WAV 長度合理）、PNG 每頁／長圖、PDF（列印對話框或 jsPDF）、MuSheefacT HTML → 用 file:// 開啟能顯示且五線譜可用。
7. 和弦替代：替代清單、過渡和弦插入、整段換進行試聽／套用、復原。
8. 編輯模式點音符／和弦／歌詞出現工具列並能改；驗證模式清單、✓ 正確、去修正。
9. 曲庫：儲存、重新整理後開啟、刪除（靜態模式在 localStorage；Flask 模式在 data/library）。
10. 讀圖（Flask + 支援圖片的 provider）：拖圖 → 開始辨識 → 進度 → 結果進編輯器並切到驗證模式。
11. 手機寬度（≤860px）：底部「譜／文字」分頁、編輯器抽屜、練習模式浮動播放鍵。
