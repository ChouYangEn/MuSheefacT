# MuSheefacT — 架構計畫（Architecture Contract）

> 本文件是兩個實作代理（後端／前端）與之後維護者的**共同契約**。任何跨邊界的東西（資料檔格式、API 路徑、CLI 介面、設定鍵）以本文件為準；實作者若需變更，先改這裡再改程式。
> 名稱：專案 **MuSheefacT**，格式 **MST = Music Sheet Artifact**（副檔名 `.mst`）。原始來源：Claude artifact「Mustisheet 樂譜工作台」（`reference/artifact-src/`，唯讀）。

## 1. 目標與不變量

1. 一份 `.mst` → 五線譜／簡譜／吉他和弦譜／吉他分散 TAB／簡易和弦五線譜（＋v2 的明寫 TAB、鋼琴分譜、低音），可移調、Capo、級數顯示、播放練習、匯出 PNG/PDF/WAV。
2. **所有知識性資料都在 `data/*.json`，程式碼不得寫死**（和弦指法、刷法、替代規則、進行模板、prompt、模型名、連接埠、路徑）。設定由 `config.default.json` ← `config.local.json` ← 環境變數 `MST_*` ← CLI 參數 逐層覆蓋（data injection）。
3. 核心邏輯（theory / parser / chords / patterns / subst）**Python 與 JS 各一份、行為一致**，共用同一組 `data/*.json` 與同一組測試 fixtures（`tests/fixtures/songs/*.mst` + `tests/fixtures/*.expected.json`）。Python 版服務 CLI 與 AI；JS 版服務瀏覽器即時渲染。
4. 渲染（SVG 分頁、VexFlow 五線譜、音訊）只在瀏覽器 JS；CLI 要出圖時透過無頭瀏覽器（Playwright，可選安裝）或退回輸出 `.html`。
5. AI（OCR 讀圖、寫譜、修譜、和弦建議）走 **provider 抽象層**，實際後端是使用者自己的套件（見 §6），之後可整批替換。
6. 使用者慣例：Flask + 原生 JS、`127.0.0.1` 自動開瀏覽器、`.venv` + `requirements.txt` + `run.bat`、zh-Hant UI、自己的 git repo、小步 commit。

## 2. 目錄結構

```
MuSheefacT/
├─ app.py                     # Flask 入口：serve static/ + /api；Timer 開瀏覽器；port 來自 config
├─ run.bat                    # 建 .venv（若無）→ pip install -r requirements.txt → python app.py
├─ update.bat                 # 有未 commit 的追蹤檔就拒絕 → git pull --ff-only → pip install → python -m mst migrate
├─ requirements.txt           # flask, click, pillow（縮圖）, pytest；AI 套件以 git URL 列在 requirements-ai.txt（可選）
├─ requirements-ai.txt        # 使用者的 provider 套件（可選安裝）
├─ config.default.json        # 所有預設值（進版控）
├─ config.local.json          # 使用者覆蓋（不進版控）
├─ mst/                       # Python 套件（核心 + 服務）
│  ├─ __init__.py             # __version__
│  ├─ config.py               # load(): default ← local ← env MST_* ← overrides；paths 常數；mkdir on import
│  ├─ datafiles.py            # 載入/快取 data/*.json（唯一讀 JSON 的地方）
│  ├─ theory.py               # parse_key / degree_to_pitch / pitch_to_degree / parse_chord / transpose / numeral / chord_tones
│  ├─ parser.py               # parse(text) → Song(dict，形狀同 schemas/song.schema.json)；transpose_text；splitComment；src 位置
│  ├─ serializer.py           # Song → .mst 文字（round-trip）；upgrade_v1_to_v2；重排工具（reflow lyrics 等純文字操作）
│  ├─ validate.py             # 拍數檢查、歌詞對音、反覆配對、和弦可解析…→ issues 清單（verify 模式的資料來源）
│  ├─ chords.py               # voicing(name, custom, instrument)；shape generator；capo 換算；playability 評分
│  ├─ patterns.py             # parse_pattern / step_ticks / slice_for_chord / arp_bar_steps / fits
│  ├─ subst.py                # 替代／過渡／進行替換／簡化／分析（規則來自 data/subst_rules.json；功能表見 docs/research/chord-features.md）
│  ├─ timeline.py             # 反覆展開、tick 時間軸（播放器與 WAV/MIDI 匯出共用；對應 practice.js buildTimeline）
│  ├─ midi.py                 # Song → .mid（標準 MIDI；旋律 + 和弦塊 + 節拍）
│  ├─ library.py              # 本機曲庫：<paths.library>/<id>/{manifest.json,content.mst,layouts.json,images/} + index.json（"schema" 3）；list/get/save/delete/search/verify/layouts/import/export
│  ├─ songpkg.py              # 歌曲包 .mstz（MST-SPEC §14）：manifest／layouts 驗證、pack（ZIP）、安全讀取（zip-slip、sha、大小上限）
│  ├─ update.py               # 新版本檢查：GitHub release → tags → 原始碼 __version__；快取在 paths.cache
│  ├─ migrate.py              # 資料調整器：各 store 的 migration 登記表、備份／還原、曲庫搬到「文件」資料夾（§11）
│  ├─ ocr_results.py          # 讀圖結果留底：<paths.cache>/ocr-results/<時間>-<job>/（result.mst、meta.json、原圖），留 ai.ocr.keep_results 份；存進曲庫一次
│  ├─ ai/
│  │  ├─ provider.py          # 抽象 Provider：complete(text, images=[], model=, json_schema=) → {text, model, cost?}
│  │  ├─ registry.py          # 依 config.ai.provider 選實作；列出可用 provider 與是否支援圖片
│  │  ├─ providers/           # 一個檔一個後端：claude_login.py, ntu_easy_llm.py, local_outsider.py, copilot_login.py, chatgpt_login.py, anthropic_api.py(選)
│  │  ├─ prompts.py           # 讀 data/prompts/*.md，填模板（{spec} = docs/MST-SPEC.md 指定章節）
│  │  ├─ ocr.py               # 圖 → .mst：whole / strips 兩種模式（切條演算法移植 reader.js findStrips）；後處理 sanitize；呼叫 validate 自動回饋重試一次
│  │  ├─ compose.py           # 文字描述 → .mst；修譜（保留 # ✓ 行）
│  │  └─ design.py            # 「設計」：給 AI 用的工具描述（tools manifest），讓 AI agent 能呼叫本專案 CLI/API（供未來 agent 整合）
│  └─ cli/
│     ├─ __init__.py          # click group `mst`
│     ├─ parse.py / render.py / transpose.py / chords.py / ocr.py / ai.py / lib.py / validate.py / export.py / data.py / serve.py
├─ static/                    # 前端（原生 JS；由 app.py 以 / 提供）
│  ├─ index.html
│  ├─ css/style.css
│  ├─ js/{theory,parser,svgutil,chords,render,piano,chart,tab,patterns,audio,practice,export-audio,subst,edit,migrate,api,app}.js   # migrate.js = localStorage 調整器
│  └─ vendor/README.md        # vexflow.js 怎麼取得（CDN 或 scripts/fetch_vendor.py）；vendor/*.js 不進版控
├─ data/                      # 見 docs/MST-SPEC.md §10
├─ schemas/song.schema.json   # Song 模型 JSON Schema（Python 與 JS 都要通過）
├─ scripts/                   # extract_reference_data.cjs、fetch_vendor.py、make_fixtures.py、gen_artifact_readme.py
├─ tests/                     # pytest；fixtures/*.expected.json；test_parser_roundtrip、test_theory、test_patterns、test_subst、test_cli、test_api
├─ docs/                      # MST-SPEC.md、PLAN.md（本檔）、HANDOVER.md、API.md、CLI.md、research/
└─ reference/                 # 原始 artifact 快照（唯讀）
```

## 3. 設定（config）

`config.default.json`（鍵名即環境變數名去掉 `MST_` 並小寫、`.` 換 `__`）：

```json
{
  "server": { "host": "127.0.0.1", "port": 5002, "open_browser": true },
  "paths": { "data": "data", "library": "{documents}/MuSheefacT/library", "exports": "exports", "cache": ".cache" },
  "render": { "page": "A4", "default_view": "staff", "fonts": { "sans": "Noto Sans TC", "serif": "Noto Serif TC" }, "signature": "MuSheefacT ‧ 僅供個人學習使用" },
  "vendor": { "vexflow": { "mode": "cdn", "cdn": "https://unpkg.com/vexflow@4.2.3/build/cjs/vexflow.js", "local": "static/vendor/vexflow.js" } },
  "ai": {
    "provider": "claude_login",
    "model": { "ocr": "claude-opus-5-5", "compose": "claude-sonnet-5-5", "fast": "claude-haiku-5-5" },
    "ocr": { "mode": "whole", "max_side": 1800, "strip_min_gap_ratio": 0.012, "retry_on_invalid": 1 },
    "providers": {
      "claude_login": { "module": "claude_subscription", "tools": "", "max_budget_usd": 0.5 },
      "ntu_easy_llm": { "module": "ntu_easy_llm" },
      "local_outsider": { "module": "local_llm_outsider_provider", "base_url": "http://127.0.0.1:11434" },
      "copilot_login": { "module": "github_copilot_login" },
      "chatgpt_login": { "module": "chatgpt_login" },
      "anthropic_api": { "env_key": "ANTHROPIC_API_KEY" }
    }
  },
  "practice": { "default_bpm": 80, "count_in": true }
}
```

**路徑解析**（`config.path()`／`resolve_path()`）：`{documents}/…` = 使用者的「文件」資料夾（Windows 用 Known Folder API／登錄檔 `User Shell Folders\Personal`，其他系統 `~/Documents`；測試用 `MST_DOCUMENTS_DIR` 覆蓋）；`~/…` = 家目錄；其他相對路徑相對於專案根目錄；絕對路徑照用。`paths.library` 預設 **`{documents}/MuSheefacT/library`**（0.3.0 起；之前是 `data/library`）——使用者資料不放在程式資料夾，更新程式（git pull／之後的 exe）永遠碰不到它。`config.library_is_default()` 判斷使用者有沒有自訂。

更新與調整器的鍵：`update.check`（預設 true，啟動時前端呼叫 `/api/update`）、`update.interval_hours`（24，最多多久連一次網）、`update.repo`（`"ChouYangEn/MuSheefacT"`）、`update.timeout_s`（5）；`migrate.auto`（true，伺服器啟動時自動跑 `mst migrate`）、`migrate.keep_backups`（10，保留幾份 `<paths.cache>/backups/*`）。`config.public_subset` 多給瀏覽器 `update{check, repo}`。

曲庫與歌曲包的鍵：`library.index_file`（`index.json`）；`library.package.max_mb`（60，匯入的 `.mstz` 檔案大小上限）、`library.package.max_unpacked_mb`（200，解開後總大小，解壓時實際計數）、`library.package.max_files`（300）；`library.layouts.max_layouts`（20）、`library.layouts.density_min/max`（0.3／2.0）。格式見 MST-SPEC §14。

讀圖結果保存的鍵：`ai.ocr.keep_results`（50）＝伺服器在 `<paths.cache>/ocr-results/` 保留最近幾份 OCR 結果（每份一個資料夾 `<UTC yyyymmdd-hhmmss>-<job id>/`：`result.mst`、`meta.json`、原始頁面圖片 `01-<檔名>`…），超過就刪最舊的；`ai.jobs.keep_done_s`（3600）＝完成的 job 至少在記憶體留這麼久（就算超過 `ai.jobs.max_jobs`），讓重新整理後的頁面還能用 `/api/jobs/<id>` 取回結果。見 `mst/ocr_results.py`、API.md「讀圖結果」。

後端實作另加的鍵（完整值見 `config.default.json`，說明見 `docs/notes/backend.md`）：`paths.static/schemas/docs/fixtures`、`ai.timeout_s`、`ai.prompt_spec_sections`、`ai.compose.annotate_changes`、`ai.jobs.max_jobs`、各 provider 的 `path/system/backend/env_key/base_url/default_model/probe_timeout_s/api_version/max_tokens`、`ai.providers.echo`（測試用）、`export.midi.*`、`library.index_file`、`vendor.jspdf`、`render.playwright_timeout_ms`。

前端在啟動時 `GET /api/config` 取得可公開的子集（server/render/vendor/practice 與 ai.provider 名稱、是否支援圖片），**不**自己寫死任何路徑或模型名。

## 4. HTTP API（Flask，全部回 JSON；錯誤 `{error, detail}` + 4xx/5xx）

| 方法 路徑 | 用途 |
|---|---|
| `GET /` | static/index.html |
| `GET /api/config` | 公開設定子集 + 版本 + 可用 provider + `library{path, default}` + 啟動時調整器的 `notices[]` |
| `GET /api/update[?force=1]` | 新版本檢查 → `{current, latest, newer, url, how, notes?, source, cached, error?}`（快取；永不報錯） |
| `GET /api/data/<name>` | `data/<name>.json`（theory/chords/patterns/subst_rules/progressions）；前端唯一的資料來源 |
| `GET /api/spec` | docs/MST-SPEC.md 原文（格式說明對話框） |
| `GET /api/examples` / `GET /api/examples/<id>` | 內建譜例清單／內容 |
| `POST /api/parse` `{text}` | → `{song, warnings, issues}`（Python 解析；前端用來比對、CLI 共用） |
| `POST /api/validate` `{text}` | → `{issues}` |
| `POST /api/transpose` `{text, semis, capo?, mode?}` | → `{text}` |
| `POST /api/chords/suggest` `{text, section?, style?}` | → 替代／過渡／進行建議（subst.py） |
| `POST /api/chords/apply` `{text, ops:[...]}` | 套用建議 → `{text}` |
| `POST /api/chords/simplify` `{text, known:[...]}` | → `{text, changes}` |
| `GET /api/library`, `GET/PUT/DELETE /api/library/<id>` | 本機曲庫（每首一個資料夾；含 source_images 選存；回應多 `active_layout`、`layouts`［名稱］） |
| `GET /api/library/<id>/export.mstz` | 下載歌曲包（MST-SPEC §14；`application/zip`） |
| `POST /api/library/import` multipart `file`（.mstz 或 .mst） | 匯入成曲庫新的一首（id 被占用就換新 id）→ 曲庫紀錄 + `imported_from_id`；壞包 400 `{error, detail}` |
| `GET/PUT /api/library/<id>/layouts` `{version, layouts, active_layout?}` | 排版方案讀寫（MST-SPEC §14.3；網頁「排版」選單與 📐 排版模式自動存；`PUT /api/library/<id>` 也可帶 `layout_presets`＋`active_layout` 一起存） |
| `POST /api/ocr` multipart `images[]`, `mode`, `hint`, `model?` | → `{text, model, per_image:[...]}`；長任務用 `job_id` + `GET /api/jobs/<id>` 輪詢（SSE 可選） |
| `POST /api/ai/compose` `{prompt, text?}` | AI 寫譜／修譜 → `{text}` |
| `GET /api/ai/providers` | 列 provider 與能力（vision?） |
| `POST /api/export/midi` `{text, key?, capo?}` | → .mid 檔 |
| `POST /api/export/html` `{text, view?, key?, capo?}` | 單檔離線 HTML |
| `GET /config.default.json` | 預設設定檔原文（前端在沒有 /api 時的退路） |
| `GET /data/<path>` | `data/` 唯讀（只限 `.json`、`.mst`），例 `/data/examples/index.json` |
| `POST /api/fmt` `{text, upgrade?}` | → `{text}` 正規化／升級 v2 |
| `POST /api/timeline` `{text, key?, repeats?}` | → 反覆展開後的播放時間軸 |
| `POST /api/chords/capo` `{text, prefer_open?}` | → capo 建議 |
| `POST /api/chords/analyze` `{text}` | → 級數、功能、調性偵測、旋律衝突 |
| `GET /api/tools-manifest?format=openai\|anthropic\|mcp` | 給 AI agent 的工具描述 |

## 5. CLI（`mst`，click；每個子命令支援 `--json` 機器可讀輸出，供 AI agent 呼叫）

```
mst parse FILE [--json] [--schema]            解析 → JSON / 驗 schema
mst validate FILE                              拍數、歌詞、反覆、和弦；exit 1 若有錯
mst fmt FILE [--upgrade] [-i]                  正規化／升級 v1→v2（保留註解與鎖定）
mst transpose FILE (-k KEY | -s N) [--capo N --mode shape|raise] [-o OUT]
mst chords suggest FILE [--section S] [--style worship|pop|jazz|folk] [--json]
mst chords apply FILE --op JSON [-o OUT]
mst chords simplify FILE --known "C G Am F" [-o OUT]
mst chords capo FILE [--prefer-open]           建議 capo 與指型調
mst chords analyze FILE                        級數分析、終止式
mst patterns list [--time 4/4]                 列刷法／分散型
mst render FILE --view staff|jianpu|chart|arp|piano|tab -o out.png|out.pdf|out.html [--key K --capo N]
mst export midi FILE -o out.mid / mst export wav（需瀏覽器引擎；否則說明） 
mst ocr IMAGE... [--mode whole|strips] [--hint TEXT] [--model M] [--provider P] -o out.mst
mst ai compose "描述" [-o out.mst] / mst ai fix FILE "指示"
mst ai providers                               列出可用 provider 與是否支援圖片
mst lib list|get|add|rm|search
mst data show chords|patterns|subst|progressions [--grep X]  ／ mst data add-chord "Bm7 = x24232 f=x13121"
mst serve [--port N] [--no-browser]
mst tools-manifest [--format openai|anthropic|mcp]   輸出給 AI agent 的工具描述（design.py）
mst update [--check] [--force]                 目前版本／GitHub 上的最新版本與更新方式（不執行 git）
mst migrate [--dry-run] [--status] [--store S] 資料調整器（伺服器啟動時也會自動跑）
mst upgrade FILE [-i|-o OUT] [--normalize]     舊格式 .mst → v2；會改變解析結果就拒絕
mst lib path                                   曲庫實際位置
mst lib import FILE.mstz|FILE.mst              匯入曲庫（新 id 若被占用）
mst lib export ID -o FILE.mstz                 匯出歌曲包
mst pack ID|FOLDER -o FILE.mstz                曲庫的一首或一個歌曲資料夾 → .mstz
mst unpack FILE.mstz [--to FOLDER] [--force]   驗證並解開成歌曲資料夾（預設 FILE 旁同名資料夾）
（後端另加：全域 `mst --set KEY=VALUE`；`chords suggest --all-chromatic`；`chords simplify --level basic|triad --no-capo`、`--known` 可用預設組 id；
 `patterns list --kind`；`export midi --key --bpm --no-click --no-repeats`；`lib add --id`；`fmt -o`；詳見 docs/CLI.md）
```

## 6. AI provider 抽象（mst/ai/provider.py）

```python
class Provider(Protocol):
    name: str
    supports_images: bool
    def complete(self, prompt: str, *, images: list[bytes] = (), model: str | None = None,
                 system: str | None = None, json_schema: dict | None = None, max_tokens: int | None = None) -> Completion
@dataclass
class Completion: text: str; model: str; raw: Any = None; cost_usd: float | None = None
```

- 實作以**延遲 import** 載入使用者套件（import 失敗 → provider 標記 unavailable，附安裝提示，不讓整個程式掛掉）。
- 使用者套件（**之後會換一輪**，所以每個 provider 一個檔、介面集中在 provider.py）：
  - https://github.com/ChouYangEn/ClaudeLogin（本機 `ClaudeLogin/claude_subscription.py`：`claude -p` headless；支援 `--tools Read` 看圖、`--json-schema-file`、`--attach`、`--format json`）
  - https://github.com/ChouYangEn/ntu_easy_llm
  - https://github.com/ChouYangEn/GithubCopilotLogin
  - https://github.com/ChouYangEn/ChatGPTLogin
  - https://github.com/ChouYangEn/LocalLLMOutsiderProvider
  實作時先 clone 到 `.cache/providers/` 或 `pip install git+...`（寫進 requirements-ai.txt，由使用者決定要不要裝）；**不要**把這些套件的程式碼複製進本 repo。無法取得時用 `anthropic_api` 或 `echo`（測試用假 provider）退回。
- 圖片傳遞：provider 若原生支援就直接傳；`claude_login` 類走檔案（把圖存到 `.cache/ocr/` 再以 `--tools Read` 讓 CLI 讀）。

## 7. 前端（static/）

- 從 `reference/artifact-src` 移植全部功能（五種視圖、編輯／驗證／練習三模式、就地編輯、播放、WAV、PNG/PDF/HTML 匯出、和弦替代、曲庫），改動：
  1. 所有資料表改為啟動時 `fetch('/api/data/...')`（`api.js` 統一封裝；離線單檔匯出時內嵌成 `<script type="application/json">`）。
  2. 讀圖改走 `POST /api/ocr`；曲庫改走 `/api/library`；格式說明改 `/api/spec`；移除所有 `window.claude.*` 依賴。
  3. 品牌字樣改 MuSheefacT / Music Sheet Artifact；簽名字串來自 config。
  4. 新增 v2 支援：`tab:`（新 `tab.js` 視圖，優先於自動 arp）、`rh:/lh:`（piano 視圖）、`bass:`、`wt:`、`>>` 引用、段落 `@屬性`、疊音 `+`、`{g}`、`! * ^`、力度。
  5. UI「相當即可」：沿用原版面與 CSS（抽到 css/style.css），不做視覺重設計；加「設定」對話框顯示 provider／模型（唯讀，從 /api/config）。
- VexFlow：預設 CDN（config.vendor.vexflow），`scripts/fetch_vendor.py` 可下載到 static/vendor 供離線；`index.html` 由 app.py 注入 script src（不寫死）。

## 8. 測試與驗收

- `pytest`：theory（調／級數／和弦移調／級數名）、parser（4 份譜例 round-trip：parse→serialize→parse 等價；tick 總數；警告數）、patterns（切片）、subst（規則載入、替代、過渡插入）、validate、cli（click runner）、api（Flask test client）。
- JS：`tests/js/`（node + 最小 harness）跑 parser/theory 對同一批 fixtures，輸出 JSON 與 Python 比對（`scripts/make_fixtures.py` 產生 expected）。
- 手動驗收：`run.bat` → 瀏覽器開啟 → 開四份譜例五種視圖都能畫；練習模式有聲；`mst ocr` 在至少一個 provider 可用時跑通。

## 9. 分工（本輪）

| 代理 | 範圍 | 擁有的路徑 |
|---|---|---|
| **Opus-A 後端** | §2 的 mst/、cli、app.py、tests、schemas、config、scripts/fetch_vendor.py、docs/API.md、docs/CLI.md | `mst/**`, `tests/**`, `schemas/**`, `app.py`, `run.bat`, `requirements*.txt`, `config.default.json`, `docs/API.md`, `docs/CLI.md` |
| **Opus-B 前端** | §7 的 static/**、tests/js/** | `static/**`, `tests/js/**` |
| **Fable（本 session）** | 規格、計畫、交接文件、README＋說明首頁 artifact、整合與版控 | `docs/MST-SPEC.md`, `docs/PLAN.md`, `docs/HANDOVER.md`, `README.md`, `data/**`（初始版） |
| **Opus-R 研究** | 和弦調整／優化功能表 | `docs/research/chord-features.md` |

共享但唯讀：`data/*.json`（要新增欄位 → 先改 docs/MST-SPEC.md §10 與本檔，再改檔）。

## 10. 里程碑

1. **M1 核心**：Python theory/parser/serializer/validate 通過 4 份譜例 round-trip；`mst parse/validate/transpose/fmt` 可用。
2. **M2 前端**：static/ 可離線跑五種視圖＋三模式；資料走 /api/data。
3. **M3 服務**：Flask API 全部路徑；曲庫；run.bat 一鍵。
4. **M4 AI**：provider 抽象 + 至少 claude_login 跑通 OCR；`mst ocr`、`/api/ocr`、前端讀圖對話框。
5. **M5 和弦**：subst 規則資料化 + research 功能表落地 P0。
6. **M6 交接**：HANDOVER.md、README artifact 首頁、tests 綠燈。

## 11. 資料格式版本與調整器（adjuster）

會跨版本留在使用者那邊的資料，各自帶格式版本；`mst/migrate.py` 的 `MIGRATIONS` 是有序登記表 `(store, from, to, description, fn)`：

| store | 位置 | 版本欄位（缺 = ） | 目前 |
|---|---|---|---|
| `library` | `<paths.library>/index.json` | `"schema"`（1） | 3：每首一個資料夾 `<id>/{manifest.json, content.mst, layouts.json, images/}`（v2→v3 由平面 `<id>.mst`＋`<id>.images/` 轉來）；2：每首有 `sha`、`verified` 統一為 `{at 秒, sha\|null, note?}` |
| 歌曲（資料夾／`.mstz`） | `<id>/manifest.json`、`.mstz` 裡的 `manifest.json` | `"version"`（必填） | 1（MST-SPEC §14.2）；較新版本 → 拒絕匯入 |
| 排版預設 | `<id>/layouts.json` | `"version"`（必填；檔案缺 = 空清單） | 1（MST-SPEC §14.3） |
| `config` | `config.local.json` | `"config_version"`（1）——直接寫在使用者檔案裡（JSON、本來就是使用者的；不另開 sidecar） | 2 |
| browser | localStorage | `mst.schema`（0）；`static/js/migrate.js` 的 `STEPS` | 3（3：移除 `mst.perLine`——「每行」改成每首歌的排版方案；瀏覽器曲庫的列多 `layout_presets`、`active_layout`，缺 = 沒有排版方案，不需轉換） |
| 讀圖佇列 | IndexedDB `musheefact-readqueue`（`kv['queue']` = 佇列狀態，`blobs[<page key>]` = 頁面圖片）；沒有 IndexedDB 時 localStorage `mst.readqueue`（不含圖片）；另有 `mst.rqAutoSave`（`'0'`／`'1'`，缺 = 開） | 狀態物件的 `v`（`static/js/readqueue.js` 的 `QUEUE_V`；不認得的版本 = 空佇列） | 1 |
| `.mst` | 使用者的檔案 | 檔頭 `mst: 2`（沒有 = v1） | 兩版解析器都讀 v1／v2；`mst upgrade` 改寫 |
| 匯出 HTML | `.musheefact.html` | `<meta name="musheefact-standalone">`（舊名 `musheetfact-`／`musheefect-`／`mustisheet-standalone` 永遠認得） | — |

規則：`run_pending()` 先把該 store 的檔案複製到 `<paths.cache>/backups/<UTC 時間>/<store>/`，每一步寫回並蓋上版本；任何一步丟例外就整個 store 從備份還原並回報，不會留下半套資料；紀錄寫 `<paths.cache>/migrations.log`；再跑一次是 no-op。伺服器啟動（`create_app`，`migrate.auto`）、`update.bat` 與 `mst migrate` 都會跑。版本化步驟之前先跑 `relocate_library()`：`paths.library` 是預設值、新位置沒有歌、舊 `data/library/` 有歌 → 複製、核對（檔案清單＋索引條目）、備份舊資料夾、刪原檔、留 `MOVED.txt`；兩邊都有歌 → 什麼都不動，回 `conflict` 通知（CLI 輸出＋`/api/config.notices`，前端顯示一次）；自訂 `paths.library` → 永不搬。

曲庫 v2→v3（每首一個資料夾）：曲庫的備份是**整個曲庫資料夾**（不只 index.json）。每首：複製到暫存資料夾 `<id>.migrating/`（`content.mst` 位元組原樣、圖片照 `source_images` 順序，索引沒列但資料夾裡有的圖片接在後面）→ 寫空的 `layouts.json` 與 `manifest.json`（`verified`、`source_images`→`images`、`created` = 舊 `updated`）→ 核對（sha256、圖片數）→ 改名成 `<id>/` → 刪舊的 `<id>.mst`、`<id>.images/`。用排版工具改過換行的歌分辨不出來，內容照原樣當原稿排版、排版清單空。已經是資料夾（中斷後重跑）→ 只清掉舊檔。任何一首失敗 → 整個曲庫從備份還原。

**之後每一次改資料格式，都要同時加 migration（Python 或 JS）＋用舊資料 fixture 的測試（`tests/test_migrate.py`、`tests/js/frontend.js`）。**
