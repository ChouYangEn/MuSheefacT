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
- **讀圖（AI）不在安裝包裡**：需要 Claude Code 登入＋ClaudeLogin；安裝版把 `%LOCALAPPDATA%\MuSheefacT\ai-packages` 加進 `sys.path`，README「下載安裝」寫了一行 pip 指令把 ClaudeLogin 裝進去（升級保留）。provider 的安裝提示在安裝版指向那裡。
- **解除安裝**：先 `--stop`，只刪我們在 `%LOCALAPPDATA%\MuSheefacT` 建的東西（資料夾名必須是 MuSheefacT），曲庫會問（預設保留；靜默一律保留）。
- 驗證：建置成功、從 stage 資料夾跑啟動器的冒煙測試（`packaging/smoke_test.ps1 -Stage`）；真正安裝到使用者設定檔、開始功能表捷徑、升級路徑與 SmartScreen 畫面由擁有者第一次安裝時確認。**尚未建任何 GitHub release／tag**，所以目前安裝版的「下載安裝檔」按鈕還不會出現（只會有下載頁連結）。

### 6.12 讀圖結果不再遺失（2026-12-10）

起因：讀圖佇列的結果原本只在分頁記憶體裡，沒按「開啟到編輯器」或「存進曲庫」（自動存預設關）就重新整理或關掉分頁，整批結果就沒了。現在三層保護：

1. **自動存進曲庫預設開**（`#chkRqAutoSave`，選擇記在 localStorage `mst.rqAutoSave`）：每首成功就存成曲庫的一首（原始頁面圖片、未人工確認，之後照「人工檢查通過」流程）。存法是 `POST /api/ocr/results/<id>/save`，同一份結果只會存一次（兩個分頁同時還原也不會重複）。
2. **佇列存在瀏覽器**（`static/js/readqueue.js` 的 `serializeQueue`／`restoreQueue`＋`queueStore`）：IndexedDB `musheefact-readqueue`，狀態＋頁面圖片（Blob）；沒有 IndexedDB 退回 localStorage `mst.readqueue`（無圖）。重新整理後卡片、結果、錯誤（可重試）都還在；還在伺服器跑的 job 用存下的 job id 繼續輪詢；伺服器已經忘了那個 job 就用 `/api/ocr/results?job_id=` 取回；只有「正在上傳」那一刻重新整理才會變成「請重試」（`beforeunload` 只在這時候警告）。
3. **伺服器留底**（`mst/ocr_results.py`）：每個成功的 OCR 都寫 `<paths.cache>/ocr-results/<時間>-<job id>/`（`result.mst`、`meta.json`、原圖），留最新 `ai.ocr.keep_results`（50）份；讀圖對話框底下「最近的讀圖結果」可以開啟或存進曲庫。完成的 job 至少在記憶體留 `ai.jobs.keep_done_s`（3600 秒）。

**找回結果**：打開讀圖對話框 →「最近的讀圖結果」；或直接到 `<paths.cache>/ocr-results/` 拿 `result.mst`。測試：`tests/test_ocr_results.py`、`tests/js/run.js` 的 `readqueue.serializeQueue / restoreQueue`；無頭 Chromium 驗過「跑到一半重新整理 → 繼續 → 自動存曲庫 → 再重新整理還在」「關掉分頁＋伺服器重啟後取回」。

### 6.14 歌曲包 .mstz 與「一首一個資料夾」的曲庫（2026-12-10，phase A：儲存層）

擁有者定的設計：一首歌三層——①原稿圖片（不再改）②校正後內容 `content.mst`（它自己的換行＝「原稿排版」）③具名的排版預設（一頁版／大字版…：密度、哪些小節開新行、換頁、縮到幾頁）。**內容與排版完全分開**。這一輪只做儲存與格式；**依排版預設渲染是 phase B**（render.js 由另一條線在改，這一輪沒碰 render.js／reflow.js／edit.js）。

- **格式**：MST-SPEC §14（先寫規格再寫程式）。`.mstz` = ZIP（文字條目 DEFLATE，記事本打開看不到文字；不加密）：`manifest.json`（format `musheefact-song`、version 1、id、title、key、created、updated、app_version、active_layout、verified、images 頁序、files 每個條目的 sha256）、`content.mst`（位元組原樣）、`layouts.json`（version 1；排版欄位 name／density／fit／breaks〔每行開頭的全域小節號〕／page_breaks〔從第幾行換頁〕／spacing／based_on_sha）、`images/`。打包是確定性的（時間戳＝manifest.updated），同一份資料兩次打包位元組相同。程式在 `mst/songpkg.py`。
- **曲庫**：`<library>/<id>/{manifest.json, content.mst, layouts.json, images/}`，`index.json` schema 3 是快速索引（缺了或壞了就從資料夾重建）。manifest 是 `verified`／`active_layout`／`created` 的權威來源，索引照抄。`mst/library.py` 新增 `get_layouts`／`set_layouts`／`set_active_layout`（驗證、不改內容、沒給 `based_on_sha` 就蓋目前內容的 sha256）、`export_package`、`import_file`（.mstz 驗證後先寫到 `.importing-<id>` 再改名；id 被占用換新 id）。`.mst` 其他地方（讀圖輸出、CLI、編輯器、內建譜例 `data/examples/`）照舊是純文字。
- **調整器 library v2→v3**（`mst/migrate.py`）：備份改成**整個曲庫資料夾**；每首複製到 `.<id>.migrating` → 核對 sha256 與圖片數 → 改名 → 刪舊檔；舊索引的 `verified`、`source_images`（順序；資料夾裡有但沒列的圖接在後面，非圖片檔只留在備份）、`updated`（也當 `created`）搬進 manifest；排版清單空（用排版工具改過換行的歌分辨不出來，內容照原樣）。中斷後重跑：已轉好的只清舊檔；同名資料夾內容不同 → 失敗、整個曲庫還原。`--dry-run` 不動檔案。CLI／程式第一次用到舊曲庫時也會自動跑（`library._ready`），不必先開伺服器。
- **匯入／匯出**：API `GET /api/library/<id>/export.mstz`、`POST /api/library/import`（multipart；.mstz 或 .mst）、`GET/PUT /api/library/<id>/layouts`；CLI `mst lib export/import`、`mst pack`、`mst unpack`。讀包的防護：zip-slip（絕對路徑、`..`、`\`、磁碟代號、控制字元）、重複條目、加密、非 STORED/DEFLATE、manifest 格式／版本、每個檔 sha256、沒列在 manifest 的圖、UTF-8、圖片簽章、layouts 驗證、大小上限（`library.package.max_mb`／`max_unpacked_mb`〔解壓時實際計數〕／`max_files`）。
- **網頁**：匯出選單「🎁 歌曲包（.mstz，含原稿圖片）」（不在曲庫或有未存修改就先存）；匯入「開啟 .mst / .mstz / .musheefact.html」與拖放：`.mstz` 匯入曲庫後開啟（原稿分頁、人工檢查狀態都帶著）。**瀏覽器版（沒有伺服器）不做 .mstz**：localStorage 曲庫照舊，按了會說「需要連上 MuSheefacT 伺服器」——ZIP 讀寫與安全檢查只寫一份（Python），不在 JS 另做一套。單檔 `.musheefact.html` 匯出不變（裡面不顯示這個選項）。
- **驗證**：`tests/test_songpkg.py`（格式來回、確定性、惡意 zip、限制、匯入匯出、API、CLI）、`tests/test_migrate.py`（v2 平面曲庫 fixture：CRLF 位元組、圖片順序、verified、備份、dry-run、中斷重跑、衝突還原、第一次使用自動調整）、`tests/js/frontend.js`（api.js 匯出匯入）。在擁有者真實曲庫的**複本**上跑：9 首全部轉成資料夾，content 與 6 張圖片 sha256 相同、5 首人工檢查標記原樣保留；匯出一首成 .mstz（PK 開頭、zip 清單正確、檔內搜不到 `title:`）→ 匯入成 `-2` → unpack → pack 位元組相同；無頭 Edge 實測網頁匯入 .mstz（原稿圖片顯示）與匯出下載。
- **注意**：升級後第一次啟動就會把曲庫轉成資料夾（有備份在 `<paths.cache>/backups/`）。**舊版程式讀不懂 schema 3 的曲庫**（不支援降版；要回舊版就從備份還原）。

**phase B 要用的介面**：`GET /api/library/<id>` 的 `layout_presets`＋`active_layout`；`PUT /api/library/<id>/layouts`；`based_on_sha` 與 `manifest.files["content.mst"]` 不同 ＝ 內容改過、排版可能要重做。小節編號規則在 MST-SPEC §14.3（Song 模型旋律行 `measures[]` 的出現順序，跨段落、不展開反覆）——渲染器要用同一個規則數小節；只有和弦歌詞行的歌沒有小節，`breaks` 不適用。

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
