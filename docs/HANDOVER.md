# MuSheefacT 交接文件

> 給下一位接手的人（或下一個 AI session）。先看這份，再看 `docs/PLAN.md`（架構契約）與 `docs/MST-SPEC.md`（格式）。
> 最後更新：2026-12-08（第一輪建置）。本輪由 Claude Fable 5.1 統籌，Opus 5.5 代理實作後端、前端與和弦研究。

## 0. 一句話

把 Claude artifact「Mustisheet 樂譜工作台」（https://claude.ai/artifact/CiJsZXoJKYakBd9LpcAWFm）改寫成可維護的本機專案 **MuSheefacT**：Python 核心 + CLI + Flask API + 原生 JS 前端，格式升級為 **MST v2（Music Sheet Artifact，`.mst`）**，所有知識性資料抽到 `data/*.json`，AI 透過可替換的 provider 層接使用者自己的套件。

## 1. 命名決定

- 專案：**MuSheefacT**（使用者定，2026-12-09）＝ Mu(sic) + Shee(t) + (arti)fact，大寫字母 M·S·T 對上 `.mst`。程式裡機器用的識別碼是小寫 `musheefact`（套件名、`.musheefact.html` 匯出檔、`musheefact-standalone` meta）；舊名 `musheetfact-standalone`、`musheefect-standalone` 與更早的 `mustisheet-standalone` 仍認得，舊匯出檔照樣能開。本機資料夾仍叫 `MuSheefect`（未改）。
- 格式全名：**Music Sheet Artifact**（不是 Music Artifact Sheet）。理由：名詞中心是「artifact（產物）」，「music sheet」是修飾它的；「Music Artifact Sheet」讀起來像「關於音樂產物的一張表」。副檔名維持 `.mst`（Music SheeT）。
- 拼字更正：之前的 `MuSheefecT` 拼錯——artifact 的字尾是 **-fact** 不是 -fect；中間短暫用過 `MuSheetfacT`，使用者定案為 `MuSheefacT`。原 artifact 用的 `Mustisheet` 只出現在 reference 與相容說明。

## 2. 這一輪做了什麼（依 PLAN §9 分工）

| 誰 | 做了 | 位置 |
|---|---|---|
| Fable（統籌） | 讀通原 artifact（規格、15 個 JS 模組、index.html、4 份譜例）、存成唯讀參考；建 repo；設計 MST v2 規格；寫架構契約；用 node 腳本把 JS 內的資料表抽成 `data/*.json`；OCR prompt 抽成 `data/prompts/ocr_rules.md`；README + 說明首頁 artifact；本文件 | `reference/`, `docs/MST-SPEC.md`, `docs/PLAN.md`, `data/`, `scripts/extract_reference_data.cjs`, `README.md`, `docs/site/` |
| Opus-A 後端 | 見 `docs/notes/backend.md`（代理自己寫的完成報告） | `mst/`, `app.py`, `tests/`, `schemas/`, `config.default.json`, `run.bat`, `requirements*.txt`, `docs/API.md`, `docs/CLI.md` |
| Opus-B 前端 | 見 `docs/notes/frontend.md` | `static/`, `tests/js/` |
| Opus-R 研究 | 和弦調整／優化完整功能表 | `docs/research/chord-features.md` |

後端／前端的實際完成度、測試結果與已知缺口，以 `docs/notes/*.md` 為準（本文件 §6 會摘要）。

## 3. 怎麼跑、怎麼驗

```bat
run.bat                                  # 建 .venv、裝套件、啟動 Flask、開瀏覽器
.venv\Scripts\python -m pytest -q        # Python 測試
node tests\js\run.js                     # JS 解析器／序列化測試（對 tests/fixtures 與 tests/fixtures/songs）
.venv\Scripts\mst --help                 # CLI
```

手動驗收清單：用「開啟檔案」開 `tests/fixtures/songs/` 的四首測試歌 → 五種視圖都能畫；練習模式有聲、游標跟著走；驗證模式能清掉 `# ?`；匯出 PNG/PDF/HTML；`mst transpose` 與瀏覽器移調結果一致。

## 4. 原始 artifact 還沒搬完的東西

- **內建譜例**：原 artifact 的譜例都是有版權的詩歌，公開 repo 一份都不附（見 §6.9）；擁有者自己的譜例放不進版控的 `data/examples/local/`。
- `vendor/vexflow.js` 未複製（第三方）：前端預設走 CDN（`config.vendor.vexflow`），離線用 `scripts/fetch_vendor.py` 下載到 `static/vendor/`。
- artifact 的 `claude.use('db')` 共用曲庫沒有搬（本專案改用本機檔案曲庫，現在預設在「文件\MuSheefacT\library」，見 §6.10）。原 artifact 裡若有存過的歌，請從那邊匯出。

## 5. 設計上的關鍵決定（為什麼這樣做）

1. **Python 與 JS 各一份核心、同一組資料與 fixtures**：瀏覽器需要即時渲染（VexFlow 只有 JS），CLI／AI 需要不開瀏規器就能解析、驗證、改寫。兩邊都遵守 `schemas/song.schema.json`，用 `tests/fixtures/songs/` 的原創測試歌與 `tests/fixtures/*.mst` round-trip 測等價。
2. **資料全部外移**（`data/*.json`）：使用者明確要求 data-injection、不寫死。要加和弦指法、刷法、替代規則、prompt、模型名，只改 JSON／config，不改程式。
3. **MST v2 向下相容**：沒有 `mst:` 行就是 v1；新 token 在舊工具只會變警告。新增的層（`tab:` `rh:/lh:` `bass:`）讓明寫譜型不必靠自動配置。
4. **AI provider 一檔一後端、延遲 import**：使用者說套件之後會「換一輪」。換的時候只動 `mst/ai/providers/*.py` 與 `config.ai.providers`。
5. **CLI 每個子命令都有 `--json`，加 `mst tools-manifest`**：這是讓未來 AI agent「調用自己的 OCR 與設計」的入口。

## 6. 完成度與已知缺口（2026-12-08 整合後）

### 6.1 已驗證（統籌者本機實測）

| 項目 | 結果 |
|---|---|
| `pytest -q` | 75 passed |
| `node tests/js/run.js` | 96 passed（含與 Python fixtures 逐欄比對 5 份譜） |
| Python parser vs 原 parser.js | 4 份譜例逐欄 0 差異；警告數相同（0/6/0/0） |
| Round-trip（parse → serialize） | 4 份譜例 + v2 範例逐位元組一致（忽略行尾空白） |
| Flask API | `/`、`/api/config`、`/api/data/*`、`/api/examples`、`/api/spec`、`/api/ai/providers`、`/api/library`、`/api/parse`、`/api/transpose`、`/config.default.json`、`/data/*` 全部 200 且內容正確 |
| 前端 × Flask | headless Chromium 開 `http://127.0.0.1:5011/`：預設譜例畫出 2 頁、239 音符，console 無錯誤（前端代理另外在 http.server 模式下逐一手測 8 種視圖、三模式、播放、匯出） |
| AI provider（真實呼叫） | `claude_login` 指向本機 `ClaudeLogin/` 後顯示可用；`mst --set ai.model.compose=claude-haiku-5-5 ai fix` 真的透過 claude CLI 改了和弦（`[G]`→`[G7]`，並加 `# @ai`）。**OCR 讀圖尚未用真圖測過**（流程與 fix 走同一條 provider 路） |
| CLI | 全部子命令可列出；修了 Windows cp950 主控台印 `✓` 會炸的問題（import 時切 UTF-8） |

### 6.2 後端缺口（摘自 docs/notes/backend.md）

1. 除 `claude_login`（本機路徑）外，其他 provider 都還沒實際呼叫過；`copilot_login`／`chatgpt_login` 的上游套件自己也標示未對真 CLI 測試。
2. 只有 `data/prompts/ocr_rules.md` 一個 prompt 檔；compose／fix／OCR 分步 prompt 目前是 `mst/ai/prompts.py` 內建預設，在 `data/prompts/` 放同名 `.md` 即可覆蓋。
3. 和弦知識全部塞在 `data/subst_rules.json.alternatives`（每條有 `kind`）；research §3.1 建議拆成頂層鍵，之後改 `mst/subst.py` 的 `alt_rules()`／`table()` 即可。
4. `mst render` 出 PNG/PDF 需 Playwright（未安裝）；WAV 只能瀏覧器匯出。
5. `--style` 只記錄不加權；lyric reflow 沒做；uke／bass 沒有內建指法庫；OCR job 只在記憶體。
6. 刻意差異：`insertPassing` 修了原 JS 把 `[A/C#]` 之後整行當註解砍掉的 bug（含升記號斜線和弦的行因此會多出過渡和弦建議）。

### 6.3 前端缺口（摘自 docs/notes/frontend.md）

1. 段落 `@view` 只解析不套用；`@capo` 只顯示在段名。
2. `v3`–`v9` 只在簡譜畫；五線譜只畫 `v2`。
3. 明寫 `rh:/lh:/bass:/tab:` 畫得出來但播放仍用和弦＋旋律合成；`<cresc>/<dim>` 無漸變。（`D.S./D.C.`、Fine、To Coda 播放已在 2026-12-09 補上，見 §6.6）
4. 鋼琴分譜／明寫右手的版面以主旋律估寬，密集時會擠。
5. PDF：config 已有 `vendor.jspdf`；若載不到 jsPDF 退回瀏覽器列印。

### 6.4 待使用者決定（來自和弦研究）

1. 你的吉他網站 792 筆指法資料（`CHORD_ROWS`）可否匯入 `data/chords.json`？（網站頁尾寫個人使用）
2. 小調顯示級數：照網站 `i VI III VII`，或照簡譜習慣 `6m 4 1 5`？目前兩種 chordStyle 都有、預設關係大調。
3. 是否在 header 加 `style:`（敬拜/流行/爵士/民謠）與 `known:`（我會的和弦）兩個鍵？研究建議加。
4. 專案名拼法已定（§1）；若要改成 "Music Artifact Sheet" 只需改 README、spec 標題與 `docs/site/index.html`。

### 6.5 commit 署名

代理的 commit 結尾是 `Co-Authored-By: Claude Opus 5.5`，統籌者的是 `Claude Fable 5.1`；兩者都如實反映作者模型，不需改。

### 6.6 全面除錯（2026-12-09）

三個審查代理分頭找 bug（Python 核心、前端 JS、CLI／伺服器／AI），每個都附可重現的腳本；再由修復代理在各自的 git worktree 修好、統籌者合併。共修 **約 60 個**，每個都有回歸測試。

| 測試 | 修前 | 修後 |
|---|---|---|
| `pytest -q` | 75 | 179 |
| `node tests/js/run.js`（含 `frontend.js`、`timeline_parity.js`） | 96 | 250 |

重點（完整清單看 `git log`，每個修正一個 commit）：

- **資料安全**：`ai fix` 認不得 `# ✓` 鎖定行（會被模型改掉）；曲庫圖片檔名可造成 500 與 NTFS 隱藏串流；`..`、`!!!` 這類 id 會刪掉名為 `song` 的歌；前端新歌同名會覆蓋舊歌（新增 `POST /api/library`）；和弦名稱可注入 HTML（XSS）。
- **轉調與替代**：段落名被當和弦轉（`[Chorus]`→`[Dhorus]`），段落 `@key=` 不跟著轉；`C6/9` 解析失敗；小調半音和弦級數錯。
- **解析**：段落 `@time=`／`@key=` 被忽略；進入段落後的 `key:` 仍改全曲；休止後小節首的 `-` 延長前一個音；`[Sax 2]` 被讀成 `Sa x2`；獨立標點佔一個音；`4/0` 拍號讓畫面卡死。
- **播放（Python 與瀏覽器）**：`<8va>` 多升八度；第三房子不播；`[X x2]` 房子不輪替；段落 `@tempo` 不復原；`capo-mode: raise`、`swing` 未實作；弱起小節刷法；疊音、倚音、力度不出聲；停止鍵沒停乾淨。瀏覽器播放器改成移植 `mst/timeline.py`，並以 `tests/js/timeline_parity.js` 對 13 首逐小節比對。
- **CLI／API**：`--json` 時 `-i`／`-o` 不寫檔；stdin 中文在 Windows 炸；錯誤輸入回 500 或 traceback（改 400／明確 exit code）；不支援圖片的 provider 做 OCR 會假裝成功；無效調名默默變 C；缺 prompt 檔或沒設 `ai.provider` 時默默退回。
- **編輯**：點譜改音會丟疊音、奏法，對 `/`、`x` 寫出 `undefined_`；鎖定小節會刪掉 `# @src` 註解；移動和弦丟 `[(G)]`；換歌後復原鈕載回上一首。

刻意保留的 JS／Python 差異：瀏覽器關掉「重複」時直接照譜面順播（Python 一律展開）；瀏覽器 `>>` 段名比對不分大小寫。

維護提醒：改 `mst/timeline.py` 後要跑 `.venv\Scripts\python tests\js\gen_timeline_fixture.py` 更新瀏覽器比對資料（`tests/test_timeline_fixture.py` 會提醒）。

### 6.7 讀圖轉譜 skill 與盲測（2026-12-09）

在本專案啟動 Claude，給它樂譜圖片並說「把讀到的圖片內容正確的用 mst 格式呈現」即可：根目錄 `CLAUDE.md` 會指向 `.claude/skills/mst-ocr/SKILL.md`，它自己看圖寫 `.mst`（存 `transcriptions/`，不進版控），再用 `mst validate` 與 `mst inspect`（逐小節拍數、音↔字、和弦落點）核對到全部通過。這條路不需要 provider 或 API；`mst ocr` 是給沒有視覺能力的程式用的另一條路。

盲測方法：用本專案網頁把譜例畫成圖，交給全新的代理（不准看答案檔），再用 `scripts/compare_mst.py` 逐小節計分。

| 譜型 | 音高＋時值 | 歌詞字 | 和弦 | 和弦落點 | 整小節完全正確 |
|---|---|---|---|---|---|
| 簡譜（譜例 A） | 145/145 | 114/114 | 27/27 | 27/27 | 33/33 |
| 吉他和弦譜（譜例 B） | — | 96/96 | 29/29 | 29/29 | —（只差兩處空白，代理已自行標 `# ?`） |
| 五線譜（譜例 C，三次） | 229/229 | 170/170 | 53/53 | 51/53 | 29/37 → 31/37 → 修好延音線後 36/37 |

五線譜的差異全部追到**渲染器**而不是讀錯：(1) 延音線在音符很密時只畫約 4px 寬、等於看不見——已修（`render.tie_reach`）；(2) 和弦落在長音中間時，渲染器把它畫到下一個音上方；(3) 圓滑線在音符很密時畫成小勾，起點看不清。(2)(3) 尚未修。（當時 `docs/MST-SPEC.md` §13 的完整範例就是譜例 C 的片段，五線譜盲測有部分答案曝光；§13 現在已換成原創範例。三份譜例因版權已自公開 repo 移除，見 §6.9。）

限制：測試圖是本專案自己畫的、比真實掃描或手機照片乾淨；真實圖片尚未測過。

### 6.8 介面與讀圖流程（2026-12-09 下午）

- **讀圖佇列**（`static/js/readqueue.js`）：一次拖很多張；依檔名分組成「一首一張卡片」（`歌名 1/2`、`_p1`、`第N頁`、`(N)`），卡片內左到右＝頁序，可拖曳／◀▶／✂拆／併入上一首；一首＝一個 `/api/ocr` job，同時 `ai.ocr.concurrency`（預設 2）首；每首有自己的進度、錯誤（含伺服器 hint）與完成後的疑點；對話框可縮小成左下角小條，辨識在背景繼續；「完成後自動存進曲庫」（預設開，見 §6.11：佇列與結果現在不會因重新整理而遺失）。
- **錯誤看得懂**：ClaudeLogin（另一個 repo）在 claude 非零結束時改讀 stdout 的 JSON 原因；`claude_login` adapter 把常見失敗轉成處理建議（`ProviderError.hint`：預算 → `max_budget_usd`、登入、逾時…）；OCR 錯誤會標出第幾張圖；自動修正那一輪失敗時保留未修正的結果（`fix_error`）。
- **開啟時是乾淨的開始畫面**；上次草稿仍在 localStorage，用「還原上次草稿」取回。
- **左側 inspector 分頁**：📝 文字／✅ 驗證／🖼 原稿，和模式無關（驗證模式也能改文字）；原稿可拖曳、點一下 2×、Ctrl＋滾輪縮放。
- **人工檢查通過**：曲庫條目記錄確認當時文字的指紋；之後改過會顯示「確認後有修改」（`POST /api/library/<id>/verify`）。
- **五線譜**：符槓改照拍子位置分組（VexFlow 的自動分組在附點四分後會錯半拍）；MST v2 新增手動符槓 `=`（連到下一個）／`;`（在此斷開），譜上點音符有按鈕；段落開頭是前一段尾巴（歌詞寫 `_`）時，段落標籤畫在第一個有字的音上方。
- **每行小節**：照原稿／依段落填滿／2–6 小節；只合併同一段落內的純旋律行，段落標題一定換行。
- 說明 artifact：介紹頁 https://claude.ai/artifact/UavQG1rokdGtBg6VzcZRQ5（原始檔 `docs/landing/`，產生程式 `docs/landing/src/build.mjs`）、完整介紹 https://claude.ai/artifact/7MdpF4wvDdC4ZaXW9yj7F7（`docs/overview/`）；舊的「使用說明」artifact 已下架，HTML 封存在 `docs/site/`。

### 6.9 內建譜例因版權移出公開 repo（2026-12-09）

- 原本當內建譜例與測試資料的三首詩歌（含其簡譜版）有版權，已從公開 repo 移除：`data/examples/` 裡的 `.mst`、由它們產生的 `tests/fixtures/*.expected.json`，以及整個舊 artifact 快照 `reference/artifact-src/`（它的 `examples/` 與 `index.html` 內嵌這些歌）。規格、CLI 說明、skill 裡引用的歌詞與旋律片段都換成自編的。
- **內建譜例 = 公開 + 本機**：`data/examples/index.json`（進版控；目前是 `[]`，之後只放公領域歌曲）先列，再列 `data/examples/local/index.json`（不進版控，格式相同；`file` 可寫 `data/examples/local/x.mst` 或只寫 `x.mst`）。本機項目帶 `local: true`，匯入選單與曲庫對話框標「本機」；id 與公開的撞名時本機那筆改叫 `local-<id>`。兩個 index 都可以不存在，就是空清單。實作：`mst/datafiles.py examples_index()`、`static/js/api.js examples()`（靜態模式同規則）。
- `.gitignore` 排除 `data/examples/local/` 與 `reference/artifact-src/`：擁有者的本機副本留在原處、不會被提交。`scripts/extract_reference_data.cjs` 需要本機的 `reference/artifact-src/` 才跑得動（一次性工具）。
- 測試改用自編的四首歌 `tests/fixtures/songs/`：`morning-path-staff`（五線譜：弱起、延音線、圓滑線、十六分、附點、長音中和弦、兩段歌詞＋`wt:`、反覆＋房號、`<Fine>`、`<To Chorus>`、`v2:`）、`little-river-jianpu`（簡譜風格，刻意留兩個 3.5 拍小節並標 `# ?`）、`vineyard-guitar`（ChordPro 和弦歌詞，含 `|` 小節提示）、`counting-stars`（跨小節延音線與圓滑線、`|]`）。`tests/fixtures/v2-full.mst`、`tests/js/fixtures/v2-features.mst` 也換成原創旋律，v2 功能涵蓋不變。改了歌要跑 `scripts/make_fixtures.py` 與 `tests/js/gen_timeline_fixture.py`。

### 6.10 更新檢查與資料調整器（2026-12-09）

**更新檢查**（`mst/update.py`）：版本唯一來源是 `mst/__init__.py` 的 `__version__`（`pyproject.toml` 的 version 要跟著改，`tests/test_update.py` 會比對）。`check_latest()` 依序問：GitHub API 最新 release（`/releases/latest`）→ tags（取版本最大的）→ 預設分支 `mst/__init__.py` 的 `__version__`（raw.githubusercontent）。都是不帶認證的 GET，User-Agent 只寫 `musheefact-update-check`，不送任何使用者資料。結果快取在 `<paths.cache>/update-check.json`，`update.interval_hours`（24）內不重連；失敗（離線、限流、壞回應）回 `{newer:false, error}`、一小時後再試，永遠不會丟例外。目前 repo 沒有 release 也沒有 tag，所以實際走第三步、回 `latest = 0.2.0`（跟本機一樣）。**發新版的做法**：改 `__version__`＋`pyproject.toml`，推上 main（第三步就會看到），最好再在 GitHub 建 release `vX.Y.Z` 並寫更新內容（會顯示在網頁的更新對話框）。
介面：頁尾 `#siteVersion` 旁的「有新版本 vX.Y.Z」小膠囊（每個新版本另跳一次 toast），點開有 GitHub 連結、更新內容與「怎麼更新」；「設定」對話框有「檢查更新」鈕與曲庫資料夾。靜態模式／匯出的單檔 HTML 不檢查。CLI：`mst update --check`。`update.bat`：有未 commit 的追蹤檔就拒絕（列出檔案）→ `git pull --ff-only` → 重裝套件 → `mst migrate` → 印出舊→新版本；可重複執行。（只在本機測過「有改動時拒絕」那條路；完整更新流程沒有對真的 remote 跑過。）

**曲庫搬出程式資料夾**：`paths.library` 預設 `{documents}/MuSheefacT/library`（Windows 用 Known Folder API 找真正的「文件」，可能被 OneDrive 重新導向；找不到退回登錄檔、再退回 `~/Documents`）。`config.local.json` 的 `paths.library` 照樣能覆蓋（相對路徑相對於專案，絕對路徑照用）。啟動伺服器或 `mst migrate` 時，若用的是預設位置、新位置沒有歌、舊的 `data/library/` 有歌，就自動搬：複製到暫存資料夾 → 核對檔案清單與索引條目 → 備份舊資料夾到 `<paths.cache>/backups/<時間>/library-legacy/` → 刪原檔 → 在 `data/library/` 留中英文 `MOVED.txt` 寫新位置。兩邊都有歌就不動，CLI 印警告、網頁跳一次通知請使用者決定；自訂了 `paths.library` 永遠不搬。注意：若使用者把舊的 `"library": "data/library"` 明寫在 `config.local.json`，那算自訂，不會搬（要搬就刪掉那行）。

**資料調整器**（`mst/migrate.py` + `static/js/migrate.js`，格式版本表見 PLAN §11）：

| store | 已有的 migration |
|---|---|
| 曲庫 `index.json`（`"schema"`） | v1→v2：每首補 `sha` 指紋；`verified` 舊形狀（`true`、毫秒時間、缺 `at`）統一成 `{at 秒, sha}`，不知道當時文字的標成「確認後有修改」要重新確認；補 `file`；把資料夾裡有、索引沒有的 `.mst` 補進索引 |
| `config.local.json`（`"config_version"`，直接寫在檔案裡） | v1→v2：`render.signature` 若是舊專案名的預設值（MuSheefect／MuSheefecT／MuSheetfacT／Mustisheet）就刪掉、改用目前預設；其他設定原樣保留（歷史上沒有改過名的鍵）。檔案不存在或 JSON 壞掉 → 不碰 |
| localStorage（`mst.schema`） | 1：刪 `mst.jianpuDo`／`mst.hintJianpuDo`；2：瀏覽器曲庫列 `text`→`mst`、`verified` 統一 `{at, mst}` |
| `.mst` | `mst upgrade FILE [-i]`：v1／無檔頭／`mst: 1` → `mst: 2`（`--normalize` 另做 fmt），比對升級前後的解析模型（忽略行號），不同就拒絕並列出欄位；`-i` 留 `.bak` |
| 匯出 HTML | 四個舊 meta 名都認得；JS 測試用舊式最小匯出字串確認內嵌設定、資料表、歌都讀得到 |

還原怎麼運作：動手前把該 store 的檔案複製到 `<paths.cache>/backups/<UTC 時間>/<store>/`（附 `manifest.json`）；每一步寫回並蓋版本；任何一步失敗就把備份整份複製回去（測試用「第二步故意丟例外」驗證位元組完全相同），回報錯誤，伺服器照常啟動並在網頁通知一次。紀錄在 `<paths.cache>/migrations.log`，備份保留 `migrate.keep_backups`（10）份。

**規則：之後每一次改會留在使用者那邊的資料格式（曲庫、config.local.json、localStorage、.mst、匯出 HTML），都要同時寫 migration 與用舊資料 fixture 的測試。**

### 6.11 Windows 安裝包（2026-12-10）

照 KaraStrum（Auto-Strum）的做法做了 `MuSheefacT-Setup-<版本>.exe`，細節在 [packaging.md](packaging.md)，發版在 [release.md](release.md)。重點：

- **不用 PyInstaller**：內附 python-build-standalone 的 CPython 3.11（固定網址＋SHA-256），執行期套件（`packaging/requirements-installer.txt`，雜湊鎖定，14 個）**建置時就裝進去**，所以裝完即可離線使用、沒有首次設定。VexFlow／jsPDF 也在建置時下載（固定雜湊）放進 `static/vendor/`。Inno Setup 找不到就下載 portable 版到工作目錄，不在建置機安裝任何東西。安裝檔約 20 多 MB（上限 60 MB）。
- **安裝版模式**（`mst/config.py`）：啟動器設 `MUSHEEFACT_MODE=installed` → `config.local.json` 在 `%LOCALAPPDATA%\MuSheefacT`（`MUSHEEFACT_LOCAL` 可改），疊上 `config.default.json` 的 `installed` 區塊（cache／exports 到 `{local}`、vendor 用本機檔）。曲庫仍是「文件\MuSheefacT\library」。原始碼版行為不變。
- **啟動器** `packaging/launcher.pyw`（安裝後在 `app\`）：小視窗＋瀏覽器；埠從 5002 起找，**永遠不用 8765–8799**（KaraStrum）；具名 mutex 單一實例；`--stop` 用 run 檔的 token 呼叫新的 `POST /api/quit`（只有帶 `MUSHEEFACT_CONTROL_TOKEN` 啟動的伺服器才有），超時才結束「執行檔在內附 python\ 裡」的 PID。可測的部分在 `mst/desktop.py`（`tests/test_installed.py`）。新端點 `GET /api/ping`。
- **更新**：安裝版的 `/api/update` 多 `installed`、`download_url`（releases/latest）與 release 附件裡的 `installer`；網頁更新對話框與啟動器都改成「下載新 Setup 執行」（同一個 AppId 就地升級，資料調整器下次啟動照常跑）。原始碼版仍是 `update.bat`。
- **讀圖（AI）不在安裝包裡**（0.3.6 起已內附 ClaudeLogin，見 §6.22）：需要 Claude Code 登入＋ClaudeLogin；安裝版把 `%LOCALAPPDATA%\MuSheefacT\ai-packages` 加進 `sys.path`，README「下載安裝」寫了一行 pip 指令把 ClaudeLogin 裝進去（升級保留）。provider 的安裝提示在安裝版指向那裡。
- **解除安裝**：先 `--stop`，只刪我們在 `%LOCALAPPDATA%\MuSheefacT` 建的東西（資料夾名必須是 MuSheefacT），曲庫會問（預設保留；靜默一律保留）。
- 驗證：建置成功、從 stage 資料夾跑啟動器的冒煙測試（`packaging/smoke_test.ps1 -Stage`）；真正安裝到使用者設定檔、開始功能表捷徑、升級路徑與 SmartScreen 畫面由擁有者第一次安裝時確認。**尚未建任何 GitHub release／tag**，所以目前安裝版的「下載安裝檔」按鈕還不會出現（只會有下載頁連結）。

### 6.12 讀圖結果不再遺失（2026-12-10）

起因：讀圖佇列的結果原本只在分頁記憶體裡，沒按「開啟到編輯器」或「存進曲庫」（自動存預設關）就重新整理或關掉分頁，整批結果就沒了。現在三層保護：

1. **自動存進曲庫預設開**（`#chkRqAutoSave`，選擇記在 localStorage `mst.rqAutoSave`）：每首成功就存成曲庫的一首（原始頁面圖片、未人工確認，之後照「人工檢查通過」流程）。存法是 `POST /api/ocr/results/<id>/save`，同一份結果只會存一次（兩個分頁同時還原也不會重複）。
2. **佇列存在瀏覽器**（`static/js/readqueue.js` 的 `serializeQueue`／`restoreQueue`＋`queueStore`）：IndexedDB `musheefact-readqueue`，狀態＋頁面圖片（Blob）；沒有 IndexedDB 退回 localStorage `mst.readqueue`（無圖）。重新整理後卡片、結果、錯誤（可重試）都還在；還在伺服器跑的 job 用存下的 job id 繼續輪詢；伺服器已經忘了那個 job 就用 `/api/ocr/results?job_id=` 取回；只有「正在上傳」那一刻重新整理才會變成「請重試」（`beforeunload` 只在這時候警告）。
3. **伺服器留底**（`mst/ocr_results.py`）：每個成功的 OCR 都寫 `<paths.cache>/ocr-results/<時間>-<job id>/`（`result.mst`、`meta.json`、原圖），留最新 `ai.ocr.keep_results`（50）份；讀圖對話框底下「最近的讀圖結果」可以開啟或存進曲庫。完成的 job 至少在記憶體留 `ai.jobs.keep_done_s`（3600 秒）。

**找回結果**：打開讀圖對話框 →「最近的讀圖結果」；或直接到 `<paths.cache>/ocr-results/` 拿 `result.mst`。測試：`tests/test_ocr_results.py`、`tests/js/run.js` 的 `readqueue.serializeQueue / restoreQueue`；無頭 Chromium 驗過「跑到一半重新整理 → 繼續 → 自動存曲庫 → 再重新整理還在」「關掉分頁＋伺服器重啟後取回」。

### 6.13 換行工具：從譜上改 .mst 的換行（2026-12-10）

> **已被 6.16 取代**：排版工具現在改的是「排版方案」，不再改文字；「每行」選單改成「排版」選單。下面的檢查規則（離屏實際排版、密度建議、拒絕訊息、不留半套狀態）照搬到方案上；`reflow.js` 不再被頁面載入。

「每行」選「照原稿」時，畫面一行＝文字一行。現在可以直接在譜上改換行，文字跟著改、譜重畫（例：前奏擠成一行密密的、難的段落一行少放幾小節）。

- **排版模式**（模式切換第 4 個「📐 排版」，`app.js setMode('layout')`，`body.mode-layout`）：換行和內容編輯分開——搬小節本質上不改內容。排版模式只有小節是點擊目標（沒有音符／和弦／歌詞目標、不同步選取文字、不吃內容快捷鍵），點小節的工具列只有 ✂ ⤒ ⤴ ⤵ ↶；「每行」「密度」兩個選單加框強調；「每行」不是照原稿時工具列提供「改成照原稿」。✏️ 編輯模式不再有邊界按鈕和換行按鈕（只改內容）。左邊文字照常即時更新；Ctrl+Z 在編輯與排版都能用，同一個復原堆疊。
- **操作**：滑鼠移到一行上，左邊界出現 ⤒（併到上一行），右邊界出現 ⤴（把下一行第一小節拉上來）／⤵（把最後一小節推到下一行；本段最後一行就切成新的一行）。按鈕跟著**畫面上的行**：一行 .mst 被渲染器畫成好幾行時（例：2 小節＋1 個孤單撐滿整行的小節），每個畫出來的行都有自己的 ⤒ ⤴ ⤵；按下去先在渲染器本來就斷開的地方把文字換行（`splitAt`，不改音樂），再對按的那一行搬（`edit.js prepareRows`），一步復原。把同一行畫成的兩段併回去＝文字不變、只換密度（「排成一行」）。
- **改文字的方式**（`static/js/reflow.js`，純函式 `pullUp / pushDown / joinUp / splitAt(text, ln[, mi], opts) → {text, sel, message, notes} | {error}`）：一行＝旋律行＋掛在它下面的 `w:`／`wt:`／`v2:`…`v9:`（＋`v2w:`）／`tab:`／`rh:` `lh:` `bass:`／`strum:` `arp:`。小節照解析器的 `src` 位置切：搬一個小節＝每個對齊行（v2、tab、rh、lh、bass）的同一小節一起搬，歌詞搬「這小節的音唱到的字」（連結線、`-`、`_`、`=字` 都照解析器的分配）。接縫的小節線照語意拆／合（`|:`、`:|`、`:|:`、`||`、`|]`、房號跟著小節走）。某段歌詞在前一行就用完了，搬過去時補 `_` 讓後面的字留在原來的音上。中文歌詞在接縫要不要空格照那一行原本的寫法（字連寫還是一字一格）。`wt:` 不能按小節切：併行時接在一起，搬小節時留在原行，✂ 時留在上半行。`strum:`／`arp:` 留在原行，✂ 時複製到新行。
- **註解**：行尾註解留在原來那一行；`# ✓ 1 3` 的小節編號跟著小節重新編號；併行時下一行的註解併進來（兩個 `# ?` 會接成一句；併不進去的放在合併後那行的上一行），寫在被併掉那行上面的 `# ?` 註解行搬到合併行上面（不會變成標記再下一行）。
- **拒絕**（toast 說原因）：跨段落；鄰行不是旋律行（和弦歌詞、文字、`>>`、`drum:`）；兩行歌詞段數不同、聲部不同（只有一行有 v2／tab…）、上一行的 v2 小節數比旋律少（對不齊）；有一段歌詞比音符多——說清楚哪一行、哪一段、哪幾個字（「上一行（文字第 42 行）第 1 段歌詞多了 2 個字：『天 上』…」），先修；整行 `# ✓` 鎖定；把鎖定小節搬進有 `# ?` 的行；併行時兩行 `strum:`／`arp:` 不同；搬完會多出解析器提醒（數字、位置不算）。只有一小節的行被推／被拉＝整行合併。
- **太密：先建議密度，不行才拒絕，而且都有數字**。兩層檢查：(1) 寬度模型 `MstRender._.lineFits(song, line, {view, staffScale, …})`——和 render 的 `splitLine` 用同一個 `fitLine()`（同寬度、同 72% 門檻、同和弦標籤、同段落調號、同「整首第一個系統」的拍號，非 VexFlow 視圖固定 0.85），回傳 `need`（這行最少要幾 px）、`avail`（一行幾 px，扣掉溢出歌詞的位置）、最寬的小節和字；reflow 在目前密度放不下時逐一試更緊的密度（`opts.denser`，取自「密度」選單），回 `{offer, why}`（不套用）或 `{error}`：「這 6 小節的音符和歌詞最少需要 828px，一行只有 702px，即使「很緊湊」也排不下（最寬的是第 2 小節，至少 174px）。少放一小節。」(2) 寬度模型對 VexFlow 偏樂觀（實測約五分之一的搬移模型說可以、引擎還是拆），所以每個結果和每個要建議的密度都先**在畫面外實際排一次**（`app.js trialRender`，和頁面同一組選項）：變長的那行要在一個系統內、別的行不可因此被拆。通過才套用；目前密度不行但更緊的可以 → 底部出現建議框「英文歌詞較寬，「自動（目前 85%）」放不下 4 小節（最少要 727px，一行只有 702px）；「緊湊」可以 ［改用「緊湊」並搬過去］［不用］」；都不行 → 拒絕並引用引擎的差距（「這 3 小節即使「很緊湊」，實際排出來還是會被拆成兩行（第 1 小節還差 2px，音符和歌詞排不開）；沒有搬。」，數字來自 `pages.plan[].over`）。簡譜／和弦譜沒有密度，不建議密度。
- **建議框的規則**：只記請求（動作、行、畫面上的第幾行、當時的文字），按下去用**當時的文字**在那個密度重跑一次、再實際排一次，才同時改密度和文字（一個復原步驟，Ctrl+Z 兩個一起還原）；文字改過、換歌、換模式 → 建議框消失／按了不動作；20 秒自動消失。
- **「自動」密度不自動變緊**（決定）：自動＝整首挑一個比例（最多四分之一的行被拆），使用者手排一行很密時不會為了那一行把整首縮小——那會讓沒動的行一起變，難以預期。要那行放得下就由建議框明確改成固定密度（畫面上看得到、可復原）。
- **保險**：每個結果回傳前重新解析，和原本的音符、時值、連結線、圓滑線、和弦、房號、每個音的歌詞逐一比對（不管換行），也比對歌詞溢出狀態（沒有音唱的字，`verse.extra`）；不同就拒絕（「內部檢查失敗」）。套用後畫面若還是把變長的行拆開（或排不出來），文字和密度一起退回原狀（`applyReflow`），不留半套狀態。
- **補 `_`**：只在「這段字在這小節前就唱完了、同一行後面還有字」時補，補了幾個會寫在結果訊息（「第 1 段歌詞在接縫補了 4 個「_」…」）。修正：補的 `_` 以前會黏在前一個字上（`d_ _ _`，被保險擋下成「內部檢查失敗」）。
- **溢出的歌詞**（比音符多的字）：以前畫面直接不畫；現在畫在該行最後一條小節線後面、紅字「⚠多：天 上」（`class="lyric-overflow"`，有 title 說哪一行），那個位置先保留（`lyricOverflow()`，五線譜與簡譜；`fitLine` 一樣扣掉），驗證清單照舊列「歌詞比音符多」。
- **復原**：譜上所有修改（不只換行）都記在 `edit.js` 的復原堆疊；譜上按 Ctrl+Z 或工具列「↶ 復原」。之後若在左邊打過字，就改用文字框自己的 Ctrl+Z（不會蓋掉打的字）；開別首歌會清空復原、選取與建議框。換行的復原會清掉選取（行號已變），內容修改的復原保留選取。
- **匯出／列印**：點擊層、標記、選取框、游標框、邊界按鈕不會進 PNG／PDF（`MstSvg.rasterize` 跳過）與列印（`@media print`）。

#### 6.13a 每行 → 縮成一頁（2026-12-10）

> 6.16 之後：「縮成一頁」是新增排版方案的起點（`fit: {pages: 1}`），`joinFlow`／`cutRows`／`fitSearch`／行距級數照用。

段落標題在 .mst 一定另起一行，所以換行工具永遠不會把小節搬過段落（B段 → C段）。要「整首硬縮成一張」是**顯示選項**，不改文字、不改語法：「每行」第 3 個選項「縮成一頁」（`perLine: 'onepage'`）。

- **跨段落接行**（`render.js joinFlow(song, cross)`，純函式）：連續的單純旋律行（`plainMelody`：沒有 v2…/tab/rh/lh）接成一串，**也跨過段落標題**——條件：歌詞段數相同、兩段調號相同（`@key` 段落另起一行）、前一行沒有 `wt:`（翻譯畫在它正下方）也沒有溢出歌詞。只在五線譜與簡譜跨段落（其他視圖 `cross=false`＝同「依段落填滿」）。和弦歌詞行、說明文字、`>>`、有 v2/TAB/鋼琴譜的行自己佔一行並中斷接續；`drum:` 等不畫的行略過。回傳 `{groups, breaks}`：接起來的行是複本（`_joined`、`_sectionStarts: [{mi, sec}]`），小節物件就是解析出來的那些（`n._line`、`m._box` 照舊 → 播放、選取、驗證、編輯點擊都對）；`breaks` 數每個中斷的原因（`chordlyric / text / ref / staves / rows / key / wt / overflow / section`）。
- **段落標題畫在該段開始的小節上方**：五線譜用標題列（`labelRow`）＋`sectionStartNote`（前一段的尾巴在同小節時標在第一個有字的音上），標題左右不疊、不超出右邊；簡譜畫在該小節的和弦列、小節左邊預留寬度（和行首標題同一套）。
- **切行**（`cutRows(n, fits)`，純函式）：先貪婪（最少行），再在同樣行數下盡量平均（避免最後一行一個小節被拉滿）。`fits(a, b)` ＝ `fitLine`（同寬度模型、同 72% 門檻）**而且**系統本身說行：VexFlow 視圖 `needsSplit` 為假（否則塞到模型上限的行會被引擎對半拆，比照原稿還多頁）、簡譜 `fitsInner`（每小節內寬放得下每個音的最小寬度）。另外簡譜繪製修正：等比例縮放會讓某個音小於它的歌詞寬度時，改成「每個音先給最小寬度、剩下的按比例分」（`jianpuAlloc`；不會擠到時和以前完全一樣）。
- **找版面**（`fitLayout(song, {pages: 1, view, densities, staffScale, …}) → {density, spacing, spacingLevel, rows, pages, used, one, tried, breaks, longest}`；`MstRender.fitLayout`）：照「改動最少」的順序試（`layoutLevels`）：每個密度（「密度」選單的固定值，寬鬆 → 很緊湊；選單不是自動時只用那一個；簡譜沒有密度）先試原本行距，再試三級較緊的行距，都不行才換下一個密度；第一個剛好 1 頁的就用。都不行 → 頁數最少、同頁數中佔用最少（最接近一頁，`fitSearch`，純函式、可設 `target` 頁數）。切行結果每個密度只算一次（行距不影響切行）。`rows: [{ln, mi, n}]`＝每個系統從哪個 .mst 行的第幾小節開始、幾小節。之後要存「一頁版」之類的版面預設：存 `{density, spacing}`，用 `render(song, {perLine: 'onepage', layout: {density, spacing}})` 直接畫，或重跑 `fitLayout`。
- **行距的級數與下限**（`SPACING_DEFAULT` / `SPACING_LEVELS`，`withSpacing` 在 `renderOnce` 內暫時套用到 `PAGE.mt/mb`、`STAFF`、`JP`，畫完還原；第 0 級＝和以前一樣）：

  | 旋鈕 | 原本 | 1 稍緊 | 2 較緊 | 3 最緊（下限） |
  |---|---|---|---|---|
  | 頁邊上／下 `marginTop/Bottom` | 44／44 | 36／36 | 30／30 | 24／26（頁碼與簽名移到距底 14px） |
  | 段落之間 `sectionGap` | 8 | 4 | 2 | 2 |
  | 標頭下方 `headerPad` | 12 | 6 | 2 | 2 |
  | 「本首和弦圖」下方 `chordBandGap` | 8 | 6 | 4 | 2（最緊一級還拿掉「本首用到的和弦」小標題那一行） |
  | 歌詞列距 五線譜／簡譜 `staffVerse/jpVerse` | 16／18 | — | 14／16 | 14／16（五線譜另有下限：歌詞字級＋2） |
  | 段落標題列 `labelRow` | 16 | — | 14 | 14（標題框 18px 高，和弦在它下面） |
  | 最低音到歌詞 `lyricGap` | 14 | — | 11 | 11 |
  | 五線譜歌詞列的固定下限 `lyricFloor` | 0 | — | — | 上移 8（仍至少離最低音 11px） |
  | 簡譜歌詞上移 `jpLyricUp` | 0 | — | — | 2（避開兩條底線下的低音點） |

  **不縮**：每個系統下方的空間（`STAFF.bottom` 8／`JP.bottom` 10）——下一個系統的表情記號、和弦上標會伸出系統上緣幾 px，縮了會碰到上一行歌詞（QA 實測過）。另修：簡譜裡畫在和弦列上方的表情記號（如小節尾的 Fine）以前會伸進上一行歌詞，現在那種系統多留 8px（照原稿也適用）。
- **畫面**：「密度」的「自動」顯示選到的級數（「自動（很緊湊）」）；譜上方一行說明（`#onePageNote`，不進匯出與列印）：「縮成一頁：用「很緊湊」密度、行距與頁邊最緊排成 1 頁」，放不下時「最緊（很緊湊、行距最緊）也要 1.3 頁；最長的一段「主歌 A」要 0.6 頁；各自佔一行、不能接在一起的：8 行和弦歌詞」。手選固定密度時只縮行距、不換密度。匯出 PNG／PDF、列印用的就是畫面上的 `state.pages`，版面一樣。「每行」改回「照原稿」＝原來的版面（文字沒動過，不需要復原）。
- **排版模式**：⤴／⤒ 碰到段落邊界時，按鈕仍顯示（灰色虛線）；按下去說明「段落開頭要另起一行，不能和上一段接在同一行；要整首擠在一起，請用「每行 → 縮成一頁」（不改文字）」，附一鍵「改用「每行 → 縮成一頁」」（`reflow.js CROSS_SECTION`，`canDo().crossPull/crossJoin`，回傳 `{error, section: true}`）。
- **QA**（無頭 Chromium，曲庫 9 首＋內建 7 首，五線譜與簡譜）：五線譜 15/16 首縮成 1 頁（原本 2 頁的 7 首全部變 1 頁，例：你的创造 2 → 1 頁＝很緊湊＋行距較緊；若有人在基督裡 2 → 1＝很緊湊＋最緊），簡譜 15/15 首 1 頁（abide-guitar 沒有簡譜）；唯一不行的是全是和弦歌詞行的 abide-guitar（最緊也要 1.3 頁）。歌詞重疊、音符過近、標題重疊、新的上下碰撞都是 0；段落標題都在該段第一小節上方（含 C段、D段 等段中標題）；點小節選到正確的 .mst 行；切回照原稿版面逐音相同、文字沒變。一次切換約 0.02–0.7 秒（長的五線譜最多試 16 種組合）。
- **測試**：`tests/js/onepage.js`（由 `run.js` 跑）：`joinFlow`（跨段落、段數不同、@key、和弦歌詞、wt:、v2、溢出、drum:、cross=false、原曲不被改）、`cutRows`（樁 fits）、`fitSearch`（樁 measure：最寬鬆的一頁、都不行取最少頁／最接近一頁）、`layoutLevels` 順序、行距下限與還原、簡譜端到端（C段標題在 B段那一行、在 B段最後一音與 C段第一音之間、音符對應原行）、一行溢出靠縮行距放進一頁、存下的版面重畫出同樣的行；`tests/js/reflow.js` 加段落拒絕訊息與 `canDo` 跨段旗標。
- **限制**：只有五線譜與簡譜會跨段落接（鋼琴、吉他譜等仍在段落內接）；歌詞段數不同的段落不接（例：A段兩段詞、B段一段詞）；`wt:` 行之後換行；一首放不下時選的是最接近一頁的那一種（不是最寬鬆的）；簡譜沒有密度可調，只靠行距；行距最緊時頁邊 24／26px，家用印表機的不可列印邊界通常更小但仍建議預覽。
- **測試**：`tests/js/reflow.js`（由 `run.js` 跑）：拉／推／併／切（兩段歌詞、中英文、連結線跨行、v2＋v2w＋tab、鎖定編號）、往返（推再拉＝原文）、小節線與房號、補 `_`、各種拒絕、假的 `fits` 與真的 `lineFits`、密度建議與帶數字的拒絕、補 `_` 的位置與訊息、溢出歌詞的精確訊息與紅字繪製、**回歸：每一份 fixtures／內建譜例的每一行，`lineFits` 和渲染器自己的拆行決定（`pages.plan`）一致**（node 跑簡譜；五線譜四種密度＋自動在瀏覽器 QA 跑，570 行全一致）、所有 fixtures 與內建譜例每一行做一次拉／推／併；再用 Python 解析器（`tests/js/reflow_py_sig.py`）比對 33 份換行結果的音符與歌詞、跑一次 `mst validate`（找不到有 mst 的 Python 就略過，可設 `MST_PYTHON`）。
- **限制**：Python 端沒有對應的 CLI（JS 是編輯器的權威）；中文接縫空格是推測，往返可能多或少一個空格（解析結果相同）；整行不換行的 `rh:`/`lh:` 等若小節數比旋律少，只能 ✂ 不能接；實際排版檢查每次會在畫面外多排整首 1–5 次（自動密度時每次又可能試 4 個比例），長譜按一下要等一下；引擎的門檻是渲染器原本的（`_overflow > 2px` 就拆），所以差 2px 也會被拒絕；溢出歌詞的紅字只在五線譜與簡譜畫（鋼琴／和弦譜等視圖不畫）。

### 6.14 純享模式（2026-12-10）

練習列的 **⛶ 純享**（或在練習模式按 **F**）：瀏覽器全螢幕（被拒或不支援就用頁內滿版，`body.focus-mode`），只剩譜和底部一條半透明控制列（▶/■、速度 −/+、循環＋目前範圍、節拍器、適合寬度↔整頁、離開），滑鼠 2.5 秒不動就隱藏，動一下或點空白處再出現；若會蓋住正在播的那一行就移到上方。範圍、預備拍、聲部、伴奏型、視圖、移調、Capo 全部沿用練習列的設定，離開後原樣保留（在純享裡改的速度／循環當然也會留著）。

- **點小節**＝從那小節播（停止中會照「預備拍」數拍；播放中直接跳過去）；小節不在目前「範圍」內就改成全曲並提示。重複段落挑正在播的那一遍或下一遍。命中用 render 留下的 `m._box`，只有和弦的行（chordlyric）用 `PR.locate` 的和弦位置推出格子（`focusBoxes`）。
- **跟隨**：播放中目前那一行維持在畫面上方 1/5 左右（整頁模式改成翻頁）；手動捲動（滾輪、觸控拖曳、拉捲軸、↑↓/PgUp/PgDn）暫停跟隨，4 秒沒動或再按播放就恢復。目前小節加淡橘色底（`.mst-cursor-bar`，只在純享畫）。
- **按鍵**（只在純享內、capture 階段攔下，不影響其他模式）：空白鍵 播放／停止、←/→ 上／下一小節（停止時移動起點標記，空白鍵從那裡開始）、↑/↓/PgUp/PgDn 捲動、+/− 速度 ±5、L 循環、M 節拍器、P 寬度／整頁、H 左右兩欄（§6.23）、Esc 或 F 離開；瀏覽器自己退出全螢幕也會離開純享。
- 不能編輯（練習模式本來就不掛點選層）；程式全在 `static/js/app.js` 的「純享」一段（`enterFocus`／`exitFocus`、`MstApp.focus` 供測試讀狀態），樣式在 `style.css` 最後。`startPlayback(fromTick, { countIn })` 多了一個選用參數。
- 驗過（無頭 Chromium，Amazing Grace／晨光小路／葡萄園）：進出全螢幕、自動隱藏、點小節的起點 tick、播放中跳、跟隨捲動與手動暫停、所有按鍵、離開後設定不變、390px 手機（觸控點小節、點空白切換控制列）、編輯模式點譜照舊開工具列。

### 6.15 歌曲包 .mstz 與「一首一個資料夾」的曲庫（2026-12-10，phase A：儲存層）

擁有者定的設計：一首歌三層——①原稿圖片（不再改）②校正後內容 `content.mst`（它自己的換行＝「原稿排版」）③具名的排版預設（一頁版／大字版…：密度、哪些小節開新行、換頁、縮到幾頁）。**內容與排版完全分開**。這一輪只做儲存與格式；**依排版預設渲染是 phase B**（render.js 由另一條線在改，這一輪沒碰 render.js／reflow.js／edit.js）。

- **格式**：MST-SPEC §14（先寫規格再寫程式）。`.mstz` = ZIP（文字條目 DEFLATE，記事本打開看不到文字；不加密）：`manifest.json`（format `musheefact-song`、version 1、id、title、key、created、updated、app_version、active_layout、verified、images 頁序、files 每個條目的 sha256）、`content.mst`（位元組原樣）、`layouts.json`（version 1；排版欄位 name／density／fit／breaks〔每行開頭的全域小節號〕／page_breaks〔從第幾行換頁〕／spacing／based_on_sha）、`images/`。打包是確定性的（時間戳＝manifest.updated），同一份資料兩次打包位元組相同。程式在 `mst/songpkg.py`。
- **曲庫**：`<library>/<id>/{manifest.json, content.mst, layouts.json, images/}`，`index.json` schema 3 是快速索引（缺了或壞了就從資料夾重建）。manifest 是 `verified`／`active_layout`／`created` 的權威來源，索引照抄。`mst/library.py` 新增 `get_layouts`／`set_layouts`／`set_active_layout`（驗證、不改內容、沒給 `based_on_sha` 就蓋目前內容的 sha256）、`export_package`、`import_file`（.mstz 驗證後先寫到 `.importing-<id>` 再改名；id 被占用換新 id）。`.mst` 其他地方（讀圖輸出、CLI、編輯器、內建譜例 `data/examples/`）照舊是純文字。
- **調整器 library v2→v3**（`mst/migrate.py`）：備份改成**整個曲庫資料夾**；每首複製到 `.<id>.migrating` → 核對 sha256 與圖片數 → 改名 → 刪舊檔；舊索引的 `verified`、`source_images`（順序；資料夾裡有但沒列的圖接在後面，非圖片檔只留在備份）、`updated`（也當 `created`）搬進 manifest；排版清單空（用排版工具改過換行的歌分辨不出來，內容照原樣）。中斷後重跑：已轉好的只清舊檔；同名資料夾內容不同 → 失敗、整個曲庫還原。`--dry-run` 不動檔案。CLI／程式第一次用到舊曲庫時也會自動跑（`library._ready`），不必先開伺服器。
- **匯入／匯出**：API `GET /api/library/<id>/export.mstz`、`POST /api/library/import`（multipart；.mstz 或 .mst）、`GET/PUT /api/library/<id>/layouts`；CLI `mst lib export/import`、`mst pack`、`mst unpack`。讀包的防護：zip-slip（絕對路徑、`..`、`\`、磁碟代號、控制字元）、重複條目、加密、非 STORED/DEFLATE、manifest 格式／版本、每個檔 sha256、沒列在 manifest 的圖、UTF-8、圖片簽章、layouts 驗證、大小上限（`library.package.max_mb`／`max_unpacked_mb`〔解壓時實際計數〕／`max_files`）。
- **網頁**：匯出選單「🎁 歌曲包（.mstz，含原稿圖片）」（不在曲庫或有未存修改就先存）；匯入「開啟 .mst / .mstz / .musheefact.html」與拖放：`.mstz` 匯入曲庫後開啟（原稿分頁、人工檢查狀態都帶著）。**瀏覽器版（沒有伺服器）不做 .mstz**：localStorage 曲庫照舊，按了會說「需要連上 MuSheefacT 伺服器」——ZIP 讀寫與安全檢查只寫一份（Python），不在 JS 另做一套。單檔 `.musheefact.html` 匯出不變（裡面不顯示這個選項）。
- **驗證**：`tests/test_songpkg.py`（格式來回、確定性、惡意 zip、限制、匯入匯出、API、CLI）、`tests/test_migrate.py`（v2 平面曲庫 fixture：CRLF 位元組、圖片順序、verified、備份、dry-run、中斷重跑、衝突還原、第一次使用自動調整）、`tests/js/frontend.js`（api.js 匯出匯入）。在擁有者真實曲庫的**複本**上跑：9 首全部轉成資料夾，content 與 6 張圖片 sha256 相同、5 首人工檢查標記原樣保留；匯出一首成 .mstz（PK 開頭、zip 清單正確、檔內搜不到 `title:`）→ 匯入成 `-2` → unpack → pack 位元組相同；無頭 Edge 實測網頁匯入 .mstz（原稿圖片顯示）與匯出下載。
- **注意**：升級後第一次啟動就會把曲庫轉成資料夾（有備份在 `<paths.cache>/backups/`）。**舊版程式讀不懂 schema 3 的曲庫**（不支援降版；要回舊版就從備份還原）。

**phase B（6.16）用到的介面**：`GET /api/library/<id>` 的 `layout_presets`＋`active_layout`；`PUT /api/library/<id>/layouts`；`based_on_sha` 與 `manifest.files["content.mst"]` 不同 ＝ 內容改過、排版可能要重做。小節編號規則在 MST-SPEC §14.3（Song 模型旋律行 `measures[]` 的出現順序，跨段落、不展開反覆）——渲染器要用同一個規則數小節；只有和弦歌詞行的歌沒有小節，`breaks` 不適用。

### 6.16 排版方案：依排版預設渲染與編輯（2026-12-10，phase B）

擁有者定的模型（6.15 的三層）做完：**內容（.mst）和排版完全分開，排版工具不再改文字**。

**使用者看到的模型**（取代 6.13 的「每行」選單與改文字的換行工具）：
- 選項列的 **「排版」** 選單（原本「每行」的位置）：**原稿排版**（＝ .mst 文字自己的換行；預設；唯讀，隨時切得回去）＋這首歌的排版方案（內容改過、小節數也變了的前面標 ⚠）＋「＋ 新增排版方案…」＋「管理排版方案…」。選哪個＝`active_layout`，存進曲庫。
- 原本「每行」的選項（照原稿／依段落填滿／縮成一頁／2–6 小節）變成**新增方案的起點**（「新增排版方案」對話框：名稱、起點、密度）。決定：不再保留「每行」當顯示選項——它和排版方案是同一件事的兩個版本，留著會讓人不知道畫面是哪一個在決定。照原稿／填滿／N 小節的起點在建立時就照目前的視圖與密度排一次、存成固定的 `breaks`；「縮成一頁／兩頁」存成 `fit:{pages}`，每次畫都重新找（內容改了也會重新縮）。
- **密度**選單：原稿排版時是畫面的密度（和以前一樣）；選了排版方案時就是那個方案的密度（改它＝改方案，可復原）。「自動」顯示實際用到的級數。
- 「管理排版方案」：使用、改名、複製、刪除（確認，可 Ctrl+Z）、「已檢查」（內容改過時重蓋指紋）、**「把目前的換行另存成排版方案」**（遷移用：phase B 以前用換行工具改過文字的歌，把那個換行留成一個方案）。
- 譜上方一行說明（`#layoutNote`，不進匯出、列印、純享）：方案名、密度、頁數、縮頁結果（做不到時說最緊幾頁、哪段最長、哪些行不能接）、放不下被拆開的行；內容改過時：小節數一樣 → 淡色「內容改過（小節數一樣），排版應該還對」；小節數變了 → 黃色「⚠ 內容改過，排版需要檢查：做的時候有 23 小節，現在 24 小節，換行可能錯位」，都附「已檢查，標記為最新」。

**📐 排版模式現在改的是目前的排版方案**（`edit.js doLayoutOp`）：⤒ ⤴ ⤵（頁邊按鈕與點小節的工具列）、✂ 從這裡換行、**📄 從這裡換頁**（新；再按一次取消）。在原稿排版上第一次調整會問「要建立新的排版方案嗎？（原稿排版不能改）」，答應就用畫面上的行建立「我的排版 N」（一個復原步驟），再做那個調整（另一個步驟）。`fit` 或「自動」密度的方案被調整時，先把畫面上的行、密度、行距固定下來（toast 會說「原本自動縮頁，調整後改成固定換行」）。
- 演算法：畫面上的行（`pages.layout.rows`：每行第一小節的全域小節號 `g`、計畫行 `r`、是否固定 `fixed` 與原因 `why`）→ `MstLayouts.adoptRows` → `ops.pull/push/join/split/pageBreak`（純函式，換頁跟著行號移動）→ `withRows` → 候選方案**先在畫面外實際排一次**（`trialLayout`）：沒有任何一行被拆開才套用；五線譜類視圖逐一試更緊的密度，可以就出建議框「「標準」放不下：第 20–25 小節實際排出來會被拆開（第 21 小節還差 10px…）；「緊湊」排得下 ［改用「緊湊」並套用］［不用］」（一個復原步驟，密度和換行一起還原）；都不行就拒絕並給數字（「第 10–21 小節排在一行最少要 1019px，一行只有 702px，即使「很緊湊」也排不下」）。套用後若實際畫面還是有一行被拆開，整個還原（沒有半套狀態）。拆／推到新的一行、換頁不會讓行變長，不必檢查。
- 不能接的地方（固定換行）按鈕是灰色虛線，按了說原因：和弦歌詞行、說明文字、`>>`、有 v2/TAB/鋼琴譜的行、上下兩行歌詞段數不同、`@key` 換調、`wt:` 之後、歌詞溢出之後、非五線譜／簡譜視圖的段落開頭（`LY.FIXED_TEXT`）。
- **復原／重做**：`MstLayouts.history`，文字修改與排版修改在同一個清單；排版步驟記方案清單＋使用中方案的快照，**從不碰文字**。切換方案、改密度、改名、刪除也都是步驟。Ctrl+Z／Ctrl+Y（或 Ctrl+Shift+Z）、工具列 ↶ ↷。只有在狀態還是那一步留下的樣子時才能復原（否則說明原因、清掉）。
- 舊的改文字換行（`static/js/reflow.js`）不再被頁面載入（`index.html` 拿掉；`tests/js/reflow.js` 照舊測它，留作純函式庫）；6.13 的密度建議、離屏實際排版、拒絕訊息、不留半套狀態的規則照搬到方案上。

**渲染**（`render.js renderPreset`，`render(song, {layout: preset})`；規格 MST-SPEC §14.3「怎麼畫」）：用縮成一頁的 `joinFlow`（跨行、五線譜／簡譜跨段落，段落標題畫在該小節上方；不能接的地方就是固定換行，`joinFlow` 現在也回傳每個固定換行的原因），然後**正好在 `breaks` 換行**；放不下的行照寬度再切開並回報 `pages.layout.forced`（`{r, g, n, need, avail, model, over:[{g, px}]}`）；`page_breaks` 數計畫的行（被再切開的仍算一行），`placeBlocks` 遇到 `blk.pageBreak` 換頁；從段落中間開始的一行前面補段落間距；`spacing` 夾在範圍內（`SPACING_MIN/MAX`）；`density: 'auto'` ＝每一行都排得下的最寬鬆比例；`fit` 照縮成一頁的順序搜尋（有 `breaks` 時行固定、只換密度與行距；有行放不下的組合排在最後）。超過最後一小節的 `breaks`、超出的 `page_breaks` 略過（`pages.layout.dropped`），內容改過也照畫。`pages.rows`（每個系統從哪個小節開始）現在每種畫法都有，原稿排版的行就是從這裡變成新方案的 `breaks`。
- **小節號**：`static/js/layouts.js measureIndex(song)` 與 `mst/songpkg.py measure_index(song)`（同一規則，`tests/js/layouts.js` 用 `tests/js/measure_index_py.py` 逐首比對 fixtures 與內建譜例）；編輯工具列、驗證清單的「第 N 小節」也改用它。
- **指紋**：`layouts.js sha256`（同步、純 JS，= Python `hashlib.sha256(text.encode('utf-8'))`，LF／CRLF 視為同一內容）；新方案與每次調整都蓋上目前文字的 `based_on_sha` 與 `measures`（小節數，參考用的額外欄位，規格允許保留）。

**存檔**：曲庫裡的歌每次改排版就 `PUT /api/library/<id>/layouts`（0.4 秒去抖動；選項列旁顯示「排版已儲存」）；還沒進曲庫的歌，方案留在頁面上（提示「排版方案還沒存：按「💾 儲存」…」），按 💾 儲存時 `layout_presets`＋`active_layout` 跟著歌一起送（`PUT/POST /api/library` 新增的選填欄位，先驗證再寫）。開曲庫的歌、匯入 `.mstz`（拖放或開檔）都會帶回方案和使用中的那一個；開新歌、開 .mst、讀圖結果會清空。瀏覽器版（沒有伺服器）：方案存在 localStorage 曲庫那一列（`layout_presets`、`active_layout`）；單檔 `.musheefact.html` 不存方案（提示「排版方案只留在這個頁面」）。localStorage 調整器第 3 步移除不再使用的 `mst.perLine`。

**QA**（無頭 Chromium，擁有者曲庫的**複本** `scratchpad/presets/library-copy`、伺服器 5099 帶 `MST_PATHS__LIBRARY`／`MST_PATHS__CACHE`／`MST_CONFIG_LOCAL`／`MST_DOCUMENTS_DIR`，沒有碰真的曲庫）：

| 情境 | 結果 |
|---|---|
| 原稿排版上按 ⤴（你的创造，五線譜） | 先問要不要建立 → 建立「我的排版 1」（行和原稿一樣）；那一行下一行段數不同 → 拒絕並說原因 |
| ⤵／⤒／✂／📄 換頁、Ctrl+Z ×2、Ctrl+Y | ⤵ 放不下 → 建議「很緊湊」；⤒ 12 小節 → 拒絕（1019px > 702px）；✂ 從第 11 小節換行；換頁 2 → 3 頁；復原／重做逐步正確；文字全程位元組相同 |
| 換回原稿排版再換回方案 | 行和頁數各自還原，文字位元組相同 |
| 重新載入頁面、再開這首 | 方案與使用中的方案從曲庫讀回（伺服器 `layouts.json` 內容正確） |
| 新增「縮成一頁」：你的创造、我們愛，五線譜＋簡譜 | 你的创造 2 → 1 頁（很緊湊＋行距較緊；簡譜 2 → 1）；我們愛 2 → 1 頁（緊湊＋行距較緊；簡譜本來 1 頁）；文字不變 |
| 管理：改名、複製、刪除（確認） | 清單、選單、伺服器都對 |
| 建議框（是祢的爱 ⤴）→ 接受 → Ctrl+Z | 密度 標準 → 緊湊、行數不變、沒有拆開的行；一次 Ctrl+Z 密度和換行一起還原 |
| 改內容（加一小節） | ⚠ 選單＋黃色說明「做的時候有 23 小節，現在 24 小節」，照樣畫；「已檢查」→ 正常；復原、文字改回 → 正常。只改一個歌詞字 → 淡色「小節數一樣」，選單沒有 ⚠ |
| 匯出 .mstz → 匯入（API 與拖放到頁面） | 新 id（`-2`、`-3`），兩個方案、`fit`、指紋、使用中的方案都在 |
| 練習 → 純享，點第 9 小節 | 從那小節播，游標與橘色底在方案的第 3 行（第 9 小節的位置） |
| 簡譜（若有人在基督裡）✂／⤴／⤒、頁邊按鈕 | 正確；Intro（沒有歌詞）和 Verse 之間的 ⤒ 是灰色，按了說「歌詞段數不同」 |
| 不在曲庫的內建譜例：建立方案 → 💾 儲存 | 存檔帶著方案與使用中的方案；提示變成「排版已儲存」 |
| 匯出 PNG（`MstSvg.rasterize`）／PDF 頁數 | 和畫面同一份 `state.pages`：一頁版 1 頁，圖上沒有按鈕或點選層 |

截圖在 `scratchpad/presets/`（`s1_*`、`s2_*`、`s4_focus_play`、`s6_offer`、`s7_layout_toolbar`、`s8_export_p1`）。

**測試**：`tests/js/layouts.js`（由 `run.js` 跑）：sha256（已知值、多區塊、代理對）、measureIndex（順序、反覆、v2、`>>`）與 Python 逐首相同、方案正規化／過期／夾住／名稱、pull/push/join/split/pageBreak（含換頁跟著移、固定換行拒絕與原因、輸入不被改）、adoptRows、復原清單、簡譜端到端（原稿行＝方案行、跨段落接行與段落標題在行中、固定換行、換頁、放不下的行被切開並回報、過期方案不出錯、沒有 breaks 照寬度、縮成一頁、行距夾住與還原、不改解析結果）；`tests/js/onepage.js` 改用新的 `layout` 選項；`tests/js/frontend.js`：api.js `setLayouts`（伺服器、瀏覽器曲庫）、localStorage 第 3 步；`tests/test_layout_presets.py`：`measure_index`、`layout_status`、存歌時帶方案（新歌、保留、格式錯不寫入、`active_layout` 不在清單 400、回到原稿排版）。

**限制**：一個方案用在所有視圖（`breaks` 是小節號，不分視圖）：在五線譜做的方案拿到簡譜看，寬度不同可能有行放不下（說明列會說、畫面會再切開）；「縮成一頁」型的方案每次都重新找（不會放不下）。只有五線譜與簡譜跨段落接行（其他視圖段落開頭是固定換行）。放不下的檢查每次要在畫面外排 1–5 次整首（實測你的创造五線譜按一下 0.1–0.3 秒）。`page_breaks` 跟著「計畫的行」：內容大改後換頁的位置可能不再是原本那一行。單檔 HTML 匯出不帶方案。Python 端沒有依方案出圖（`mst render` 仍未做，PLAN §7）。

### 6.17 五線譜「和弦名＋按法圖」（2026-12-11）

**做什麼**：和弦顯示多一個「和弦名＋按法圖（吉他）」（`state.chordStyle = 'diagram'`，記在 localStorage `mst.chordStyle`；只有五線譜視圖提供，其他視圖選單裡藏起來、照和弦名畫）。五線譜每個系統在和弦名上方多一條按法圖帶，同一份譜鋼琴看音符、吉他看按法。

**規則**（`render.js`：`chordDiagramVoicing`、`planDiagrams`、`diagramRowExtra`，都是純函式並匯出在 `MstRender._`）：
- 指型＝吉他譜同一套：`dc.labelRaw`（移調、Capo、換指型／實際音高都算進去）→ `C.voicing`（`data/chords.json`、歌曲 `chord:` 自訂）。大小 `config.render.staff_diagram_size`（預設 30px）。
- 同一行（系統）同一個和弦只畫第一次；按法圖之間至少 4px，太近就後面那個只留和弦名（之後同一行再出現、放得下時才畫）；不縮小五線譜。
- `Em7(C)`（原譜另一種寫法）：主和弦按法圖＋旁邊小一號、灰色、括號裡的 C；任一個沒有指型就只畫有的那個（名稱照寫）；太擠時先拿掉括號裡的。**不會**當成低音。
- 斜線和弦 `D/F#`：先找 `data/chords.json` 裡同名的指型；沒有就畫不含低音的和弦（`C.voicing` 本來的近似，低音只在名稱上）。
- `N.C.`、`[(G)]` 可彈可不彈、無法解析、查不到指型 → 只有名稱，不提示。
- 高度：`staffSystemBlock` 在畫之前就把按法圖帶加進 `h`（`labelRow` 下面、整個系統往下移），所以 fits/needsSplit、頁數、縮成一頁、排版方案、畫面外試排、點擊框（和弦 `_pos`、小節 `_box` 從按法圖帶下面開始）、播放游標、PNG/PDF（向量 SVG）全部自動一致。這一行有文字記號（Segno、D.S.…可能疊在和弦名上方）時多留 12px；有段落標題時離標題框至少 20px。縮成一頁多一個行距鈕 `diagramGap`（6 → 4 → 2，最小 2）。
- 預設「和弦名」：輸出 SVG 跟改之前逐字相同（16 首 × 五線譜原稿／Capo 2 縮成一頁／簡譜 比對）。

**QA**（headless Chromium，曲庫 9 首＋範例 7 首，Capo 0／2 × 換指型／實際音高、移調 +2、縮成一頁、一次排版移動）：按法圖與音符、歌詞、和弦名、段落標題、記號、反覆框的邊框都沒有重疊，按法圖彼此不重疊；每個小節都有點擊框、每個和弦都有位置；畫面外試排頁數＝畫面頁數。頁數多半跟和弦名一樣或 +1 頁；縮成一頁時「若有人在基督裡」「你的创造」「是祢的爱」「We will love」縮成 2 頁（和弦名版本是 1 頁）。

**測試**：`tests/js/diagrams.js`（`run.js` 跑）：哪個指型（Capo、換指型／實際音高、移調、`Em7(C)`、`[(G)]`、`Em7/C`、`D/F#`、N.C.、不認得的和弦）、每行第一次、間距、右邊界、先丟括號、高度（其他和弦顯示＝0、簡譜＝0、縮成一頁最緊的一級）。

**限制**：只有五線譜（簡譜、鋼琴、低音視圖沒有）；寬度不為按法圖預留，所以和弦很密的行會有比較多只剩名稱的和弦；按法圖不顯示指法數字。

**補充：簡譜、簡易和弦五線譜也有（2026-12-11）**。選單在 五線譜／簡譜／簡易和弦五線譜 三個視圖都顯示「和弦名＋按法圖（吉他）」，其他視圖照舊藏起來。
- 共用 `render.js` 的 `drawDiagramBand`、`diagramItem`（五線譜改用同一份，輸出逐字不變）；規則全同（每行第一次、間距 4px、`Em7(C)` 括號、斜線和弦、名稱-only、移調／Capo／換指型、`staff_diagram_size`）。
- `diagramRowExtra(measures, dc, song, opts, anchor)`：`anchor` = 和弦列 y − 14（五線譜／簡易和弦五線譜 8、簡譜 2）；只對 `opts.view` ∈ staff／jianpu／piano 回傳非 0（鋼琴分譜 pianofull、低音、吉他類都 0）。
- 簡譜 `jianpuSystemBlock`：按法圖帶在畫之前加進 `h`，整個系統往下移（`head`；原本給「抬高的記號」的 8px 包含在帶裡）；音符／和弦／歌詞 `_pos`、小節 `_box`（從帶下面開始）、`sysTop` 都跟著移。段落標題在和弦列裡，按法圖在它上面。
- 簡易和弦五線譜 `grandSystemBlock`（只有 `view === 'piano'`）：帶放在段落標題列下面（離標題列頂端至少 20px），再多留 6px，因為上一個系統的低音加線音符會稍微超出它自己的 `h`。
- 另修 `headerBlock` 高度：左欄（調號、速度、簡譜的 Capo 說明）也算進 `h`。原本簡譜＋Capo＋速度時 Capo 那行畫在標題區外面，縮成一頁（headerPad 2）時會壓到第一行；這個修正會讓「簡譜＋Capo＋有速度」的和弦名版面往下移 15px（其餘輸出不變）。
- QA（headless Chromium，曲庫 9 首＋範例 7 首；簡譜、簡易和弦五線譜 × Capo 0／2 × 換指型／實際音高 × 移調 +2；每種再試排「原稿」、縮成一頁、排版移一個換行）：按法圖和其他任何筆畫（音符、歌詞、和弦名、段落標題、記號、標題區）都沒有重疊；每個小節有 `_box`、每個和弦、音符有 `_pos`；畫面外試排頁數＝畫面頁數。「和弦名」輸出跟改之前逐字相同（96 組裡只有簡譜＋Capo 2 的 7 首因為標題高度修正而不同），五線譜按法圖輸出逐字相同。頁數：簡譜多半 +1 頁，簡易和弦五線譜 +0～1 頁。
- 測試：`tests/js/diagrams.js` 加簡譜／鋼琴的高度（`jianpuSystemBlock.h` 正好多一條帶、寬度不變、縮成一頁會擠 `diagramGap`、有 Segno 時按法圖在記號上方）。
- 限制：只畫在有旋律的系統；簡譜、鋼琴的「和弦＋歌詞行」（chordlyric，沒有旋律）不加按法圖；鋼琴分譜、低音視圖沒有。

### 6.18 「本首和弦圖」：整首歌的和弦按法圖，只在第一頁畫一排（2026-12-11）

**做什麼**：選項列的勾選「本首和弦圖」（`state.chordBand`，localStorage `mst.chordBand`，預設關）。開啟後第一頁標題區（歌名、調、作者）正下方多一條淡色底的帶子，小標題「本首用到的和弦」，裡面是整首歌用到的每個和弦各一張吉他按法圖、名稱在下面。目的：不想每一行都畫按法圖（會把和弦列撐高、縮成一頁容易失敗），但還是要看得到按法。跟「和弦顯示 → 和弦名＋按法圖」互不影響，可同時開。只在五線譜、簡易和弦五線譜（`piano`）、簡譜顯示；吉他譜／分散譜（本來就有按法圖）、沒有和弦的歌曲，選項隱藏。

**規則**（`render.js`：`collectBandChords`、`planChordBand`、`chordBandBlock`，純函式匯出在 `MstRender._`）：
- 內容＝全曲不重複的和弦，依第一次出現的順序（含和弦在字上的 chordlyric 行）；名稱與指型跟譜上一致（`dc.labelRaw`／`dc.label`＋`C.voicing`／`chordDiagramVoicing`：移調、Capo、換指型／實際音高、羅馬級數／數字級數的名稱都算）。
- `N.C.`、`[(G)]` 可彈可不彈、無法解析的不放。查不到指型的和弦：只有名稱的小格。`Em7(C)`：畫主和弦的按法圖（主和弦沒指型才用括號裡那個），括號寫法只在名稱上（保持精簡）。斜線和弦：跟五線譜那條規則一樣（同名指型，沒有就畫不含低音的和弦）。
- 換行規則：先試一排、按法圖寬 34 → 26px（每 2px 一階）；放不下就兩排（同樣 34 → 26）；再不行縮到 20px，排數照需要增加。每排置中。每格寬＝max(圖寬＋16, 名稱寬＋8)，格距 4px。
- 版面：`renderOnce0` 在 `headerBlock` 後 push 一個 block（只在開啟＋支援的視圖＋有和弦時）；它就是第一頁的一個 block，高度＝小標題 14＋各排（圖高＋18）＋排距 4＋4＋`chordBandGap`。因為是普通 block，`placeBlocks`、頁數、fits、縮成一頁（`fitSearch`）、排版方案（`renderPreset`）、畫面外試排、`_pos`／`_box`（點選、播放游標）的 y 都自然把它算進去，不需另外接。新旋鈕 `chordBandGap`（8／6／4／2，範圍 2–30，MST-SPEC §14.3）；最緊一級另外拿掉小標題（高度 −9）。五線譜的音符、段落標題幾何不變，只是整體下移。
- 預設關：輸出 SVG 跟改之前逐字相同（16 首 × 和弦名／按法圖 × 三視圖 × 原稿／縮成一頁 × Capo 0／2 共 384 組，跟 HEAD~1 另開一個伺服器比對，0 差異）。

**QA**（headless Chromium，曲庫 9 首＋範例 7 首）：三視圖 × Capo 0／2 × 移調 D × 開／關 × 原稿／縮成一頁，192 組：縮成一頁達成一頁的 關 166 → 開 160；退步的只有 in-christ-staff、ni-de-chuang-zao 五線譜（關閉時本來就用到 0.98 頁、已是最緊密度，帶子 ≈76px 放不下 → 2 頁，1.10～1.14 頁）。原稿排版頁數變多：12／192（約 80px 把最後一個系統擠到下一頁）。帶子與標題、第一個系統的 bbox 在 48 組顯示 render 都沒有重疊，寬度 ≤ 內容寬；點選用的 `_pos.y`／`sysTop`、`_box` 隨帶子高度平移（+84）；排版方案（自動／縮成一頁／固定換行／換頁）無新增 forced；PNG／PDF 用同一批 SVG 頁（帶子區有墨跡）；重新載入保留勾選；吉他譜／沒和弦隱藏。

**測試**：`tests/js/chordband.js`（`run.js` 跑）：收集順序、去重、移調、Capo、`Em7(C)`、`[(G)]`／N.C. 排除、查不到指型、chordlyric 行；換排規則（8／14／20／60 個和弦）、每格只放一次、不超過內容寬；高度＝小標題＋排＋`chordBandGap`、最緊一級的壓縮、關閉時沒有 block。

**限制**：帶子約 76px（兩排約 138px），已經是最緊的歌縮成一頁會變兩頁（關掉即可）；按法圖不顯示指法數字；只有第一頁有，不隨頁重複；`Em7(C)` 括號裡的另一個和弦不另外畫圖。

### 6.19 使用者回饋五項（2026-12-14）

1. **按法圖每個和弦都畫**（`render.js planDiagrams`）：原本「同一行同一和弦只畫第一次、太近就跳過」讓一行只剩一張圖。現在只跳過緊接著重複的同一和弦（G | G）；太擠時按法圖保持順序往旁邊挪（≤14px），還不夠就整行縮小（30 → 20px，每次 2px），最小尺寸時任何放得下的挪動都接受；真的放不下才退回「每個和弦一次」再退回「跳過重疊的」。`data/chords.json` 加 `7b9` 可移動指型。
2. **純享速度可直接輸入**：`#fcBpm` 改成數字框（Enter／離開套用、滾輪 ±1／Shift ±5、Esc 還原且不離開純享、輸入時控制列不自動隱藏）。
3. **移調只剩一個規則**：拿掉「換指型／升音高」選單。**譜面調**（select、−／+）＝譜上顯示的調，譜和聲音一起動；**Capo**＝譜不變（和弦就是按的指型），聲音升高；實際聽到＝譜面調＋Capo（`app.js soundKeyName`）。**0.3.5 起 shape 模式整個移除、「保持原調音高」按鈕拿掉，見 §6.21；本段以下關於 shape／保持原調音高的描述已過時。**Capo 選項寫「2（實際 E）」、旁邊膠囊「原調 D → 實際 E」、譜頭 `Key: D → E   Capo 2（按 D 指型）`（簡譜：`Capo 2：按 C 指型，實際音高 1=D（原調…）`）；「保持原調音高」把譜面調設成原調−Capo。播放中改 Capo 會從目前小節用新調接著播。開檔：`capo: N`＋`capo-mode: raise` → 譜面調＝key、Capo N；預設 shape → 譜面調＝key−N、Capo N（聽起來是 key）。「套用到文字」寫出譜面調的文字＋`capo: N`＋`capo-mode: raise`，重開一樣。`buildTimeline(opts.capoInKey)` 讓檔案自己的 raise capo 不會被加兩次（不影響 Python 比對）。renderer 的 `capoMode: 'shape'` 仍支援（舊呼叫、測試）。
4. **段落標題可以加、改名、移動、拿掉**（`static/js/sections.js`，純函式；`tests/js/sections.js`）：點小節 →「🏷 從這裡開始新段落」（名稱框＋常用名稱，`config editor.section_names`），需要時用 `MstReflow.splitAt` 從那裡分行（歌詞、v2、tab、鎖定編號跟著走）再插 `[名稱]`；點譜上的段落標題 → 改名（`>>` 引用跟著改）、◀ ▶ 提早／延後一小節、「📍 移到…」再點任一小節、「✕ 拿掉標題」。每個結果重新解析，音符／歌詞／和弦（不分段落）和播放時間軸（`MstPractice.buildTimeline`）都要一樣，否則拒絕——段落開頭在播放器裡也是反覆起點，所以 `|: … :|` 中間、`×2`、`@key／@time`、被 `>>` 引用的段落不能這樣改（訊息會說）。標籤在所有視圖帶 `data-sec-ln`（`ctx.sectionSrc`）；`reflow.js` 重新被頁面載入。限制：移走後留下的小節自成一行（不自動併回）。另修：點選的文字在編輯框下面時，編輯框捲動會把譜上的工具列立刻關掉。
5. **結尾留白＋重播預備拍**（`practice.js tailSecs / scheduleTail / countInFrom`）：範圍結束在歌曲結尾時，最後的和弦繼續響、節拍器多數 N 拍（無／4／8／16，預設 8＝`config practice.tail_beats`，記在 `mst.tailBeats`，湊整小節），游標停在最後一小節；循環時每次重播前打一小節預備拍（勾「預備拍」時），游標先回到開頭。不循環時也等留白結束才停（以前會切掉最後一個和弦）。

QA（headless Chromium，曲庫「你的创造」）：五線譜按法圖全部畫出；純享速度框輸入／滾輪／Esc；移調＋Capo＋保持原調音高＋套用到文字＋重開的譜頭與播放調；段落加入→改名→▶→移到→拿掉→Ctrl+Z；♩240 兩小節循環：預備拍→m1→m2→結尾 4 拍→預備拍→m1。無頭環境沒有聲音，節拍器聲沒有實際聽過。

### 6.20 PNG 超高清與「選和弦圖」panel（2026-12-15，0.3.4，尚未 release）

1. **PNG 匯出 6 倍**（`app.js renderPng / savePng`，`config export.png.scale`，預設 6；原本固定 3）：每頁 4764×6738（約 576 dpi）。瀏覽器的 canvas 有上限（單邊約 32k px，手機更小），所以倍率先壓在 `PNG_MAX_SIDE`／`PNG_MAX_PIXELS` 內，`toBlob` 還是回 null 就逐步降倍率，並用 toast 告知；多頁長圖因此頁數多時會自動降倍率。`public_subset` 現在多給網頁 `export.png`。PDF 沒動（仍是 2.5 倍 JPEG 0.92）。
2. **選和弦圖 panel**（工具列「選和弦圖 ▾」，`app.js updateChordPick`；`render.js diagramHidden / diagramChords`，`opts.hiddenChords` ＝ 被關掉的 `dc.labelRaw` 名稱 Set）：勾掉的和弦不畫按法圖——行內按法圖、本首和弦圖、吉他譜（流水）、本曲和弦都跟著；和弦名稱照樣顯示。**只存在這個分頁的記憶體**（`state.hiddenChords`），不寫 localStorage／檔案，開另一首歌（`openSongText`）就清掉，所以沒有 migration。以「畫出來的指型名」為鍵：移調後同一個指型仍是隱藏的。整行／整段的和弦全關掉時不留按法圖的高度。
3. 驗證：`tests/js/diagrams.js` 加了 panel 的單元測試；headless Edge 實測匯出尺寸（單頁 4764×6738、2 頁長圖 4764×13476、9 頁長圖自動降到 3.2 倍並提示）與 panel（勾掉 G、C → 18 → 7 張；全部隱藏 → 0；全部顯示 → 18；吉他譜同理；換歌還原）。

### 6.21 房子延伸到 :|、Capo 只剩一條規則（2026-12-18，0.3.5）

1. **反覆房子**（`extend_voltas` / `extendVoltas`，兩個 parser 的 finalize）：`<1.>` 只寫在房子第一小節，沒有自己的 `:|` 時自動延伸到下一個 `:|`（遇到另一個房號、`|:`、`||`、`|]` 就不延伸）。補上的小節有 `voltaAuto`（serializer 不寫回）；和前一小節同房號且前一小節沒收尾的有 `voltaCont`（五線譜／簡譜／鋼琴／和弦譜畫成同一個房子，不再畫鉤和數字）。最後一房有多小節 → 每小節寫同一個 `<2.>`。
2. **Capo 唯一規則**：譜上和弦＝寫的＝手按的；聽到＝譜面調＋capo。`capo-mode` 不再讀取（`render.js displayCtx` 的 raise 一律為真、`capoRaise`／`capo_raise` 不看 mode、parser 的 `capoMode` 固定 `'raise'`）；「保持原調音高」按鈕移除（它會改譜面調）。
3. **Migration**：`migrate_capo_text`（`mst/parser.py`）／`P.migrateCapoText`：有 `capo-mode` 行就刪掉；值不是 raise（舊 shape）且有 capo N → 整份 `transpose_text(-N)`，聽起來不變。App 開檔時（`openSongText`，含瀏覽器曲庫）與 `export_html.prepare_text` 會套用；`mst validate` 對 `capo-mode` 給警告。測試：`tests/test_timeline_midi.py`、`tests/js/run.js`「endings + capo rule」。

### 6.22 用熟悉的調編輯和弦、安裝版內附讀圖元件（2026-12-31，0.3.6）

- 「譜面調」切到哪個調，譜上點和弦的編輯框就用那個調顯示和輸入（`edit.js chordKeys / setShownChord`），寫回文字時換成原稿的調（`theory.js rekeyChordName`）；框旁即時顯示「＝原稿 A 調 F♯m7」。原稿的 `key:` 與格式都沒變，所以沒有 migration。以前編輯框一律用原稿的調，切調後打進去的和弦會存錯。
- `@key` 段落用自己的調換算（同 `render.js displayCtx`）；看不懂的和弦（如 `am7`）拒絕寫入；沒改就按套用不重寫拼法。加和弦鈕 `[C]` 的預設和弦改成該調主和弦。
- 限制：左邊文字編輯器與「和弦替代」面板仍是原稿的調；調外和弦換調再換回，同音異名可能變（C 調打 G#dim，回 C 調顯示 A♭dim）。
- 測試：`tests/js/frontend.js`「rekeyChordName」；headless Edge 實測 A 調（含 `@key=B` 段落、吉他譜行）切 C 調改／加和弦再切回。
- 安裝版讀圖 503「claude_login 目前無法使用」：以前安裝檔不含 ClaudeLogin。現在 `build.ps1` 把固定 commit 的 `claude_subscription.py` 放進 `app\ai-bundled\`（release v0.5.1 的 wheel 少了「顯示 claude 失敗原因」的修正，所以固定 commit），優先順序見 [packaging.md](packaging.md)「讀圖（AI）」。

## 7. 下一步建議

1. 用真實的掃描／照片樂譜跑 mst-ocr skill，以 `scripts/compare_mst.py` 計分；修渲染器的長音中和弦位置與密集圓滑線（§6.7）。
2. 加入公領域詩歌當公開內建譜例（`data/examples/` + `index.json`），或寫更多原創測試歌（`tests/fixtures/songs/`），讓 fixtures 覆蓋更多符號。
3. 依 `docs/research/chord-features.md` 把 P0 以外的和弦功能落地（`mst/subst.py` + `static/js/subst.js` 同步）。
4. provider 套件換新一輪時：改 adapter、跑 `mst ai providers` 與 `tests/test_ai_*`。
5. 前端若要重新設計 UI，先在 `docs/PLAN.md §7` 記決定；目前刻意沿用原版面。
6. 考慮把 `mst render` 的無頭瀏覽器出圖（Playwright）做起來，讓 CLI 能直接出 PNG/PDF。

## 8. 版本控制慣例

- 每個邏輯單位一個 commit，訊息格式 `feat(parser): ...` / `docs: ...` / `chore: ...`，結尾 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`。
- `config.local.json`、`.venv/`、`.cache/`、`data/library/`、`static/vendor/*.js`、`packaging/_build/`、`packaging/dist/` 不進版控（曲庫預設已不在 repo 裡，見 §6.10；安裝包見 §6.11）。
- 跨邊界變更（資料格式、API、CLI、設定鍵）先改 `docs/PLAN.md` 再改程式。

### 6.23 換調段落也能接行、純享左右兩欄（2026-12-31，0.3.7）

**接行（`render.js joinFlow`）**
- 五線譜與簡譜不再因為 `@key` 換調或歌詞段數不同而固定換行（原因 `key` 移除；`rows` 只剩其他視圖）。固定換行只剩：和弦歌詞、說明文字、`>>`、多聲部／TAB／鋼琴譜、`wt:` 之後、歌詞溢出之後。
- 一行裡可以有好幾個調：`ctx.dcOf(m)` 給每小節自己段落的 `displayCtx`；五線譜在換調的小節畫新調號（含還原記號，`keyChangeSigns`），寬度由 `staffHeadPx` 算，排版判斷和實際繪圖用同一個函式。接在換調段落後面、回到原調的段落，標題補「(Key X)」（簡譜沒有調號可看）。
- 歌詞列數 `rowVerses`＝這一行裡最多的；`n._lyricPos` 只有自己那行的段數，編輯不會寫到不存在的歌詞行。
- 已存的方案：有 `breaks` 的（介面建立的都把每一行開頭存下來）行完全不變；只有 `fit`、沒有 `breaks` 的（自動縮成一頁）每次重排，所以會接得更滿。資料格式沒變，不用 migration。
- 「縮成一頁」裡從新段落開始的行，上方也留段落間距（原本只有排版方案有），兩者才會排出同樣的高度。
- 測試：`tests/js/keyjoin.js`、`tests/js/onepage.js`。

**純享左右兩欄（◫／H）**
- `MstLayouts.spreadColumns`（純函式）：找最少面數，使縮放 ≥ 半個螢幕寬的 72%；欄高盡量平均；只在系統（行）之間切。`placeBlocks` 回傳 `pages.blocks`（每塊的頁、y、高、`<g>`）。
- `app.js buildSpread`：每段連續的塊複製成一個 SVG，`viewBox` 用原頁座標，所以游標、小節底色、點擊（`pagePoint`）不用換算。原本的頁面只是藏起來，離開純享或關掉就恢復。
- 翻面：‹ ›、滾輪、↑↓、PgUp/PgDn、左右滑；播放或 ←/→ 走到別面會自動翻，手動翻過 4 秒後才再跟隨。
- 記在 localStorage `mst.focusSpread`（`'1'`／`'0'`，沒有＝關），新的選用鍵，不用 migration。
