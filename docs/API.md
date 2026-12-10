# MuSheefacT HTTP API

> Flask 伺服器（`python app.py` 或 `mst serve`），位址與連接埠來自 `config.default.json` 的 `server`（預設 `http://127.0.0.1:5002`）。
> 除了靜態檔、MIDI 與 HTML 匯出之外，**全部回 JSON**。錯誤一律是 `{"error": "...", "detail": "...", "hint"?: "..."}`，搭配 4xx／5xx。
> 實作：`mst/server.py`（`app.py` 只是入口）。測試：`tests/test_api.py`（每條路徑都有）。

## 錯誤碼

| 狀態 | 何時 |
|---|---|
| 400 | 缺欄位（`detail: 缺少欄位：text`）、欄位型別不對（`detail: 欄位 semis 必須是整數`；整數欄位也接受 `"2"` 這種字串）、選項不在清單內（`mode`、`level`）、`key` 不是合法調名（例 `H`、`Zm`；transpose／timeline／export）、ops 不是物件陣列、沒上傳圖片或上傳的不是圖片 |
| 404 | 路徑、資料表、譜例、曲庫 id、工作 id 不存在；`/data/` 下非 `.json`／`.mst` |
| 502 | AI provider 呼叫失敗（`error: ProviderError`） |
| 503 | AI provider 不可用（沒裝套件、沒 key、CLI 沒登入、`ai.provider` 未設定；OCR 用了不支援圖片的 provider；`data/prompts/` 少了沒有內建預設的提示詞，例 `ocr_rules.md`，`error: PromptMissing`）；`hint` 會寫安裝方式 |
| 500 | 其他例外 |

## 靜態與資料

| 方法 路徑 | 說明 |
|---|---|
| `GET /` | `static/index.html`；`static/` 其他檔案在 `/css/...`、`/js/...`、`/vendor/...` |
| `GET /config.default.json` | 預設設定原文（前端沒有 /api 時的退路） |
| `GET /data/<path>` | `data/` 唯讀，只限 `.json`、`.mst`。例：`/data/theory.json`、`/data/examples/index.json` |
| `GET /api/config` | 公開設定子集：`server`（不含 host）、`render`、`vendor`、`practice`、`update{check, repo}`、`ai{provider, model, ocr.mode, supports_images, available}`、`version`、`providers[]`、`data[]`；另有 `library{path, default}`（曲庫實際資料夾；`default` = 沒有自訂 `paths.library`）與 `notices[{id, level: info\|warn, message}]`（啟動時資料調整器的一次性通知：曲庫搬家、兩處都有曲庫要使用者決定、調整失敗已還原）。`library`／`notices` 不會寫進匯出的單檔 HTML |
| `GET /api/update[?force=1]` | 新版本檢查（`mst/update.py`）→ `{current, latest, newer, url, how, notes?, source: release\|tag\|source, checked_at, cached, disabled?, error?}`。依序問 GitHub API 最新 release → tags → 預設分支 `mst/__init__.py` 的 `__version__`；結果快取在 `<paths.cache>/update-check.json`，`update.interval_hours`（預設 24）內不重複連網（失敗的結果 1 小時後重試）。`force=1` 不用快取、`update.check=false` 時也查。離線／被限流／回應壞掉 → `newer:false` + `error`，永遠 200。另有 `installed`（Windows 安裝版）；安裝版再加 `download_url`（`…/releases/latest`）與（release 有附件 `MuSheefacT-Setup-<latest>.exe` 時）`installer{name, url, sha256_url?}`，只接受 `https://github.com/<repo>/releases/download/` 底下的網址（[packaging.md](packaging.md)） |
| `GET /api/ping` | `{app: "MuSheefacT", version, installed}`：啟動器用來確認埠上真的是 MuSheefacT |
| `POST /api/quit` | 結束伺服器（Windows 啟動器專用）：只有以 `MUSHEEFACT_CONTROL_TOKEN` 啟動時才有（否則 404），標頭 `X-MuSheefacT-Control` 要等於那個 token（否則 403）→ `{ok: true}` 後結束行程 |
| `GET /api/data/<name>` | `theory`／`chords`／`patterns`／`subst_rules`／`progressions` |
| `GET /api/spec` | `{text, format:"markdown"}`，內容是 `docs/MST-SPEC.md` |
| `GET /api/examples` | 內建譜例清單（`missing` 的已濾掉）：先列公開的 `data/examples/index.json`，再列不進版控的 `data/examples/local/index.json`（有才列，帶 `local: true`；id 與公開的撞名時改成 `local-<id>`）。都沒有就是 `[]` |
| `GET /api/examples/<id>` | 譜例資訊＋`text`；清單裡有但檔案不見 → 404 |

## 解析與文字操作

所有 `text` 都是完整的 `.mst` 文字。

```http
POST /api/parse        {"text": "..."}
→ {"song": Song, "warnings": [...], "issues": [...]}
```
`Song` 的形狀見 `schemas/song.schema.json`（tick：四分音符＝48；每個 token 都有 `src {ln,a,b}`）。

```http
POST /api/validate     {"text": "..."}
→ {"issues": [{"line":15,"severity":"error","code":"beats","msg":"這行第 1 小節只有 3.5 拍（拍號 4/4）","mi":0}],
   "counts": {"error":6,"warning":0,"info":1}, "ok": false}
```
`code`：`beats`、`lyrics_extra`、`bad_token`、`chord_unparsed`、`chord_quality`、`repeat_unclosed`、`volta_orphan`、`repeat_from_start`、`part_measures`、`ref_unknown`、`key_invalid`、`time_invalid`、`capo_mode`、`view_unknown`、`attr_unknown`、`no_title`、`uncertain`、`parse`。

```http
POST /api/fmt          {"text": "...", "upgrade": true}          → {"text": "mst: 2\n..."}
POST /api/transpose    {"text": "...", "semis": 2}               → {"text", "semis", "key"}
POST /api/transpose    {"text": "...", "key": "E", "capo": 2, "mode": "shape"}
POST /api/timeline     {"text": "...", "key"?: "E", "repeats"?: true}
→ {"played":[{idx, pass, si, start, ticks, time, notes:[{tick,dur,midi}], chords:[{tick,dur,name,carried}], beats, slots}], "sections", "total", "key", "semis", "tempo"}
```
`key` 給了就忽略 `semis`；`capo: 0` 會刪掉 `capo:` 行。

## 和弦

```http
POST /api/chords/suggest   {"text": "...", "section"?: 0, "style"?: "worship", "all_chromatic"?: false}
→ {"key":"D",
   "chords":[{"name":"D","count":12,"alts":[{"name":"Dadd9","why":"更開闊、現代（主和弦最常用的美化）","id":"S-A2-1","kind":"beautify","legacy":true}],
              "slash":null,"easier":[]}],
   "passing":[{"from":"D","to":"G","insert":"D/F#","why":"I → I/3 → IV：低音 1→3→4","id":"S-P3","pairs":[[occA,occB]],"fit":3}],
   "progressions":[...]}
```
- `alts[].contextual: true`＝依前後和弦才成立的建議（例 `E7 → E7b9` 接小和弦）。
- `fit`＝有足夠時值（≥72 tick 或 ≥2 個字）可以插入的處數。
- `style` 目前只回傳，不影響規則（規則尚未有風格欄位）。

```http
POST /api/chords/apply   {"text": "...", "ops": [
    {"op":"replace","from":"G","to":"Gmaj7","all":true},
    {"op":"passing","from":"D","to":"G","insert":"D/F#"},
    {"op":"progression","section":0,"spec":"p1564"},       // 或 "spec":"1 5 6m 4" / "F C Dm Bb"
    {"op":"remove","chord":"C#dim"}]}
→ {"text": "...", "log": [{"op":"replace","n":4}, ...]}

POST /api/chords/simplify {"text": "...", "known": ["C","G","Am","F"] | "c_6p2", "level": "triad"|"basic", "capo": true}
→ {"text", "changes":[{"from":"Fmaj7","to":"F","why":"拿掉延伸音，回到F"}], "unresolved":[], "capo": 0}

POST /api/chords/capo    {"text": "...", "prefer_open": false}
→ {"key":"Eb","options":[{"capo":3,"shape_key":"C","total":1.0,"barres":1,"missing":0,"shapes":{"Eb":"C"},"family_shape":true}]}

POST /api/chords/analyze {"text": "..."}
→ {"key","chords":[{"name","roman","nashville","jianpu","function":"T|S|D|chromatic","function_label":"在家","label":"V/ii"}],
   "detected_keys":[{"key":"D","score":1.23,"confidence":0.97}], "key_note": null, "clashes":[...]}
```
預設組 id（`known` 傳字串時）：`c_6p2`、`g_6p2`、`open8`、`g_family`、`learn_c`（`data/subst_rules.json` 的 `known_set`）。

## 曲庫（每首一個資料夾：`paths.library/<id>/{manifest.json, content.mst, layouts.json, images/}` + `index.json`；格式見 MST-SPEC §14）

| 方法 路徑 | 說明 |
|---|---|
| `GET /api/library?q=` | `{items:[{id,title,subtitle,key,tags,format,file,updated,updatedAt,source_images?,source_image_urls?}]}`；`source_images` 是檔名（例 `01-image1.png`），`source_image_urls` 是同順序的 URL（`/api/library/<id>/images/<name>`） |
| `GET /api/library/<id>` | 上面欄位＋`text`／`mst` |
| `GET /api/library/<id>/images/<name>` | 原圖檔案（依副檔名給 `image/*`）；`<name>` 必須在該曲的 `source_images` 裡，否則 404 |
| `POST /api/library` | body 同 PUT → 新增一首；id 由伺服器依 `id:`／`title:` 產生並自動加 `-2`、`-3` 避開重複，永不覆蓋同名歌曲 |
| `PUT /api/library/<id>` | body `{mst \| text, images?: ["data:image/png;base64,..." \| "01-image1.png" \| {name, data?}]}` → 存檔（新圖存在 `<id>/images/`；只收 png/jpg/webp/gif，副檔名不在白名單就依內容改成正確副檔名；data URL 不是圖片 400，且不會寫入 .mst）。`images` 裡的純檔名或只有 `name` 的物件代表「保留已存的這張」（不在清單上的名字忽略）；結果＝保留的＋新上傳的（新圖編號接在後面，不會覆蓋），沒列到的舊圖會刪除。沒給 `images`（或全部無效）時已存的圖不變。選填 `layout_presets: {version, layouts:[…]}`＋`active_layout: 名稱\|null`：和歌一起存排版方案（網頁「💾 儲存」還沒進曲庫的歌時用）；先驗證，格式錯或 `active_layout` 不在清單 → 400，什麼都不寫；不給 = 排版不變。有給時回應同 `GET /api/library/<id>`（含 `layout_presets`） |
| `DELETE /api/library/<id>` | `{deleted:true,id}`（整個資料夾刪掉）；不存在 404 |
| `GET /api/library/<id>/export.mstz` | 歌曲包下載（`application/zip`；`Content-Disposition` 的 `filename` = `<id>.mstz`、`filename*` = 歌名.mstz）；不存在 404 |
| `POST /api/library/import` | multipart `file`（`.mstz` 或 `.mst`；也可直接把檔案當 body 並加 `?filename=`）→ 新的一首（id 被占用換新 id，永不覆蓋），回傳同 `GET /api/library/<id>` 加 `imported: "mstz"\|"mst"`、`requested_id`（包裡的 id）、`ignored`（包裡不認得、沒解開的條目）。壞包／不安全路徑／sha 不符／太大 → 400 `{error, detail}`（`detail` 是給人看的原因），曲庫不會留下任何東西 |
| `GET /api/library/<id>/layouts` | `{version, layouts:[…], active_layout}`（排版方案，MST-SPEC §14.3；網頁每次改排版就用 PUT 自動存） |
| `PUT /api/library/<id>/layouts` | body `{version: 1, layouts:[…], active_layout?: 名稱\|null}` → 驗證後整份取代；沒給 `based_on_sha` 的排版蓋上目前內容的 sha256；不給 `active_layout` = 保留（排版被刪掉就變 null）；**永遠不改 content.mst**；格式錯 400 |

列表與單首的欄位另有 `created`、`active_layout`、`layouts`（排版名稱清單）；`GET /api/library/<id>` 還有 `layout_presets`（整份 layouts.json）。

id 會被正規化（小寫、非 `\w-` 換成 `-`），不會跳出曲庫資料夾；正規化後是空的（例 `..`、`!!!`）一律 400（GET／PUT／DELETE）。

## AI

```http
GET  /api/ai/providers
→ [{"name":"claude_login","available":false,"supports_images":true,"hint":"pip install ...","default":true}, ...]

POST /api/ocr   (multipart/form-data)  images[]=<file>... mode=whole|strips hint=... model=... provider=... sync=1?
→ 202 {"job_id":"a1b2c3","status":"running"}         （sync=1 時直接回結果）
GET  /api/jobs/<job_id>
→ {"id","kind":"ocr","status":"running|done|error","progress":0.4,"message":"第 1 張：讀第 2/6 行…",
   "text"?: "...", "result"?: {text, model, provider, per_image:[{index,mode,strips?,size,chars}], issues, counts, retried, cost_usd},
   "error"?: "...", "hint"?: "..."}

POST /api/ai/compose  {"prompt": "寫一首 G 大調 4/4 敬拜短歌", "text"?: "...", "provider"?: "...", "model"?: "..."}
→ {"text", "model", "provider", "issues", "counts", "restored_locked", "cost_usd"}

GET  /api/tools-manifest?format=openai|anthropic|mcp （其他值 400，回 `formats` 列出可用值）
```
- `text` 有值＝修譜：`# ✓` 鎖定行被模型改掉會自動放回（`restored_locked` 計數），改過的行加 `# @ai model=...`（`config ai.compose.annotate_changes`）。
- OCR 流程：縮圖（`ai.ocr.max_side`）→ whole 或 strips（墨水投影切行，`ai.ocr.strip_min_gap_ratio`）→ 多張圖去重 header → `sanitize` → 驗證，有 error/warning 時自動請模型修一次（`ai.ocr.retry_on_invalid`）。
- 前端讀圖佇列（`static/js/readqueue.js`）：一首歌＝一個 `/api/ocr` job（頁面依序上傳），同時跑 `ai.ocr.concurrency` 首（預設 2，公開給前端），其餘排隊；對話框可縮小，job 在背景繼續。佇列（歌、頁序、狀態、結果文字、錯誤／hint、曲庫 id、job id）存在瀏覽器 IndexedDB（頁面圖片存成 Blob），重新整理後還原；還在跑的 job 會繼續輪詢 `/api/jobs/<id>`，伺服器忘了這個 job（重啟、清掉）就改查 `/api/ocr/results?job_id=`。「完成後自動存進曲庫」預設開（記在 localStorage `mst.rqAutoSave`），走 `POST /api/ocr/results/<id>/save`。
- 完成的 job 在 `ai.jobs.keep_done_s`（3600 秒）內一定查得到（不受 `ai.jobs.max_jobs` 清除）；`status: done` 時多帶 `result_id`（見下）。

### 讀圖結果（伺服器保存，關掉瀏覽器也找得回來）

每個成功的 OCR（async job 與 `sync=1`）都另存到 `<paths.cache>/ocr-results/<UTC yyyymmdd-hhmmss>-<job id>/`：`result.mst`、`meta.json`、原始頁面圖片。只留最新 `ai.ocr.keep_results`（50）份。存檔失敗只記 log，不影響回傳的結果。失敗的 job 不存（錯誤與圖片留在瀏覽器佇列裡可重試）。

| 方法 路徑 | 回傳 |
|---|---|
| `GET /api/ocr/results[?limit=N][&job_id=<id>]` | `{items:[meta…], keep}`，新的在前；meta = `{id, job_id, created, createdAt(ms), title, key, notes, warnings, model, provider, mode, hint, images[], image_names[], image_urls[], retried, fix_error, library_id}`（不含文字）；`limit` 不是整數 400 |
| `GET /api/ocr/results/<id>` | meta ＋ `text`／`mst`；不存在 404 |
| `GET /api/ocr/results/<id>/images/<name>` | 頁面圖片（只認 meta 列出的檔名）；否則 404 |
| `POST /api/ocr/results/<id>/save` | 存成曲庫的一首（文字＋原始圖片，未人工確認）→ 曲庫條目 ＋ `created`；第一次 201，之後（曲庫那首還在）200 回同一首、不會重複；不存在 404 |

## 匯出

| 方法 路徑 | 回傳 |
|---|---|
| `POST /api/export/midi` `{text, key?, bpm?, click?}` | `audio/midi` 附件（format 1：tempo、旋律、和弦、節拍器四軌；反覆已展開） |
| `POST /api/export/html` `{text, view?, key?, capo?}` | `text/html` 附件：單檔離線頁（內嵌譜、資料表、設定、規格、CSS/JS；有 `static/vendor/vexflow.js` 時一併內嵌） |

## curl 範例

```bash
curl -s localhost:5002/api/config
curl -s -X POST localhost:5002/api/validate -H "content-type: application/json" --data-binary @<(python -c "import json;print(json.dumps({'text':open('tests/fixtures/songs/little-river-jianpu.mst',encoding='utf-8').read()}))")
curl -s -F "images[]=@page1.jpg" -F "images[]=@page2.jpg" -F mode=whole localhost:5002/api/ocr
curl -s "localhost:5002/api/ocr/results?limit=5"
curl -s -X POST localhost:5002/api/export/midi -H "content-type: application/json" -d "{\"text\":\"key: C\n| [C] 1 2 3 4 |\"}" -o song.mid
```
| `POST /api/inspect` | body `{text}` → 逐行校對報表（每小節拍數、音↔字配對、和弦落點；同 `mst inspect --json`） |
