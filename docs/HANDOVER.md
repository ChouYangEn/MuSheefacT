# MuSheefect 交接文件

> 給下一位接手的人（或下一個 AI session）。先看這份，再看 `docs/PLAN.md`（架構契約）與 `docs/MST-SPEC.md`（格式）。
> 最後更新：2026-12-08（第一輪建置）。本輪由 Claude Fable 5.1 統籌，Opus 5.5 代理實作後端、前端與和弦研究。

## 0. 一句話

把 Claude artifact「Mustisheet 樂譜工作台」（https://claude.ai/artifact/CiJsZXoJKYakBd9LpcAWFm）改寫成可維護的本機專案 **MuSheefect**：Python 核心 + CLI + Flask API + 原生 JS 前端，格式升級為 **MST v2（Music Sheet Artifact，`.mst`）**，所有知識性資料抽到 `data/*.json`，AI 透過可替換的 provider 層接使用者自己的套件。

## 1. 命名決定

- 專案：**MuSheefect**（資料夾名，使用者定）。
- 格式全名：**Music Sheet Artifact**（不是 Music Artifact Sheet）。理由：名詞中心是「artifact（產物）」，「music sheet」是修飾它的；「Music Artifact Sheet」讀起來像「關於音樂產物的一張表」。副檔名維持 `.mst`（Music SheeT）。
- 拼字檢查：`artifact`（美式）正確；專案名 `MuSheefect` 取 Mu(sic)+Shee(t)+(arti)fect，與 artifact 拼法一致。原 artifact 用的 `Mustisheet` 在本專案只出現在 reference 與相容說明。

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
node tests\js\run.js                     # JS 解析器／序列化測試（對 data/examples 與 tests/fixtures）
.venv\Scripts\mst --help                 # CLI
```

手動驗收清單：開四份內建譜例 → 五種視圖都能畫；練習模式有聲、游標跟著走；驗證模式能清掉 `# ?`；匯出 PNG/PDF/HTML；`mst transpose` 與瀏覽器移調結果一致。

## 4. 原始 artifact 還沒搬完的東西

- **內建譜例只拿到 4/14**：`in-christ-staff`, `in-christ-jianpu`, `abide-guitar`, `all-for-you`。另外 10 份（still, in-the-highest, rangwo, our-god, strengthened, i-believe, offer-my-life, vessel, goodness-of-god, jingwei）在 artifact 的 `examples/*.mst.txt`。補法：在 claude.ai 開 artifact → 曲庫 → 開啟 → 匯出 .mst，存到 `data/examples/<id>.mst`，並把 `data/examples/index.json` 裡該筆的 `file` 填上、移除 `missing`。
- `vendor/vexflow.js` 未複製（第三方）：前端預設走 CDN（`config.vendor.vexflow`），離線用 `scripts/fetch_vendor.py` 下載到 `static/vendor/`。
- artifact 的 `claude.use('db')` 共用曲庫沒有搬（本專案改用本機檔案曲庫 `data/library/`）。原 artifact 裡若有存過的歌，請從那邊匯出。

## 5. 設計上的關鍵決定（為什麼這樣做）

1. **Python 與 JS 各一份核心、同一組資料與 fixtures**：瀏覽器需要即時渲染（VexFlow 只有 JS），CLI／AI 需要不開瀏規器就能解析、驗證、改寫。兩邊都遵守 `schemas/song.schema.json`，用 `data/examples` round-trip 測等價。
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
6. 刻意差異：`insertPassing` 修了原 JS 把 `[A/C#]` 之後整行當註解砍掉的 bug（in-christ-staff 會多出 2 個過渡和弦建議）。

### 6.3 前端缺口（摘自 docs/notes/frontend.md）

1. 段落 `@view` 只解析不套用；`@capo` 只顯示在段名。
2. `v3`–`v9` 只在簡譜畫；五線譜只畫 `v2`。
3. 明寫 `rh:/lh:/bass:/tab:` 畫得出來但播放仍用和弦＋旋律合成；`<cresc>/<dim>` 無漸變；`D.S./D.C.` 播放未實作。
4. 鋼琴分譜／明寫右手的版面以主旋律估寬，密集時會擠。
5. PDF：config 已有 `vendor.jspdf`；若載不到 jsPDF 退回瀏覽器列印。

### 6.4 待使用者決定（來自和弦研究）

1. 你的吉他網站 792 筆指法資料（`CHORD_ROWS`）可否匯入 `data/chords.json`？（網站頁尾寫個人使用）
2. 小調顯示級數：照網站 `i VI III VII`，或照簡譜習慣 `6m 4 1 5`？目前兩種 chordStyle 都有、預設關係大調。
3. 是否在 header 加 `style:`（敬拜/流行/爵士/民謠）與 `known:`（我會的和弦）兩個鍵？研究建議加。
4. 專案名拼法已定（§1）；若要改成 "Music Artifact Sheet" 只需改 README、spec 標題與 `docs/site/index.html`。

### 6.5 commit 署名

代理的 commit 結尾是 `Co-Authored-By: Claude Opus 5.5`，統籌者的是 `Claude Fable 5.1`；兩者都如實反映作者模型，不需改。

## 7. 下一步建議

1. 補齊 10 份譜例（§4），讓 fixtures 覆蓋更多符號。
2. 依 `docs/research/chord-features.md` 把 P0 以外的和弦功能落地（`mst/subst.py` + `static/js/subst.js` 同步）。
3. provider 套件換新一輪時：改 adapter、跑 `mst ai providers` 與 `tests/test_ai_*`。
4. 前端若要重新設計 UI，先在 `docs/PLAN.md §7` 記決定；目前刻意沿用原版面。
5. 考慮把 `mst render` 的無頭瀏覽器出圖（Playwright）做起來，讓 CLI 能直接出 PNG/PDF。

## 8. 版本控制慣例

- 每個邏輯單位一個 commit，訊息格式 `feat(parser): ...` / `docs: ...` / `chore: ...`，結尾 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`。
- `config.local.json`、`.venv/`、`.cache/`、`data/library/`、`static/vendor/*.js` 不進版控。
- 跨邊界變更（資料格式、API、CLI、設定鍵）先改 `docs/PLAN.md` 再改程式。
