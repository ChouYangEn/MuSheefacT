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

## 6. 完成度與已知缺口

（本節在代理完成後由統籌者填寫；若為空，請直接讀 `docs/notes/backend.md`、`docs/notes/frontend.md`。）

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
