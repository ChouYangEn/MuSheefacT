# 後端實作筆記（Opus-A 後端，2026-12-08）

> 給 HANDOVER 合併用。範圍：`mst/**`、`app.py`、`run.bat`、`requirements*.txt`、`config.default.json`、`schemas/`、`tests/`（不含 tests/js）、`scripts/make_fixtures.py`、`data/subst_rules.json` 的 `alternatives`、`docs/API.md`、`docs/CLI.md`。

## 1. 怎麼跑

```bat
run.bat                                   :: 建 .venv（若無）→ pip install -r requirements.txt → python app.py（自動開瀏覽器）
.venv\Scripts\pip install -e .            :: 取得 mst 指令（console script）；或用 .venv\Scripts\python -m mst
.venv\Scripts\python -m pytest -q         :: 75 個測試，全綠（約 8 秒）
.venv\Scripts\python scripts\make_fixtures.py   :: 重產 tests/fixtures/*.expected.json（前端 JS 對照用）
.venv\Scripts\python app.py --no-browser --port 5010
.venv\Scripts\pip install -r requirements-ai.txt   :: 選用：安裝 AI provider 套件（預設只開 ClaudeLogin 那行）
```

## 2. 做了什麼（模組對照）

| 模組 | 內容 |
|---|---|
| `mst/config.py` | 分層設定 default ← `config.local.json` ← `MST_*`（`MST_SERVER__PORT=5003`、值可為 JSON）← overrides（CLI `--set`、測試）；`path(name)`、`public_subset()`、`current_overrides()` |
| `mst/datafiles.py` | 唯一讀 `data/*.json` 的地方（lru 快取、防目錄跳脫）；`save_json` 只給 `mst data add-chord` 用 |
| `mst/grammar.py` | 格式文法常數（header 鍵、token regex、力度／結構記號清單）——語法不是知識，放這裡集中 |
| `mst/theory.py` | theory.js 完整移植（表格全來自 `data/theory.json`） |
| `mst/parser.py` | parser.js 移植＋v2：`mst:`/v2 header 鍵、段落 `@attrs`、`>> 段名 xN`、`! * ^`、`{g ...}`、`1+3+5_` 疊音、`[(G)]`、`<p>`…`<=80>`、`<breath>`、`wt:`、`v2..v9`/`vNw`、`tab:`、`rh:`/`lh:`/`bass:`、行內 `strum:`/`arp:`、`drum:`/`uke:`（raw）、和弦歌詞行內 `|`、`# @src`/`# @ai` 標籤、`chord: G = 0232 @uke` |
| `mst/serializer.py` | Song → 文字（逐 token 依 `src.a` 排序重建，沒有 src 時改依 tick）；全行註解／空行記在 `song.trivia` 原位放回；`upgrade_v1_to_v2`、`set_header`、`fmt` |
| `mst/validate.py` | 解析器警告（與 JS 同數量）＋和弦可解析、品質、反覆配對、房號、聲部小節數、`>>` 目標、header 值、`# ?`；severity error/warning/info |
| `mst/chords.py` | chords.js voicing（custom > DB > 等音 > 斜線底和弦 > E/A 型產生器）＋指法成本／等級（research §2.6.1）、capo 建議（§2.6.3）、不用橫按的近親（§2.6.4）、簡易按法（autoSimplify 演算法） |
| `mst/patterns.py` | parse_pattern / step_ticks / slice_for_chord / arp_bar_steps / fits / resolve_for_line |
| `mst/subst.py` | subst.js 全部（alternatives、PASS、suggestions、replaceChord、applyPassing、progressions/plan/apply）＋ research P0（見 §4）＋ `apply_ops`、`simplify`、`analyze`、`detect_key`、`clashes` |
| `mst/timeline.py` | practice.js buildTimeline：反覆＋房號、v2 `>>` 展開、段落 xN（段內沒有反覆線時才重複）、D.C./D.S./Fine/To Coda（一次跳躍）、同音延音合併、刷法／分散 slot |
| `mst/midi.py` | 純 Python SMF format 1（tempo/旋律/和弦/節拍器 4 軌；`<=80>` 與段落 `@tempo` 變速；參數在 `config export.midi`） |
| `mst/library.py` | `paths.library/<id>.mst` + `index.json`（+ `<id>.images/` 原圖）；list/get/save/delete/search；id 正規化防跳脫 |
| `mst/export_html.py` | 單檔離線 HTML（與前端 `buildStandaloneHtml` 同結構：`#mst-embedded`、`#mst-data-*`、`#mst-spec`、內嵌 CSS/JS）；PNG/PDF 走 Playwright（選用） |
| `mst/server.py` + `app.py` | Flask：`/` 靜態、`/data/` 唯讀、`/config.default.json`、PLAN §4 全部 `/api` ＋ fmt/timeline/capo/analyze/tools-manifest；JSON 錯誤；`threading.Timer` 開瀏覽器 |
| `mst/jobs.py` | OCR 背景工作（`/api/jobs/<id>` 輪詢；`sync=1` 可同步） |
| `mst/cli/` | click：PLAN §5 全部子命令，皆 `--json`；`mst tools-manifest` |
| `mst/ai/` | `provider.py`（Protocol＋Completion＋例外）、`registry.py`、`providers/*`（7 個，延遲 import）、`prompts.py`、`ocr.py`、`compose.py`、`design.py`、`http.py` |

## 3. Song 模型的決定（前端請對齊；fixtures 已照此產生）

- 與 parser.js **同名同義的欄位一律相同**（已用 node 跑 reference parser 對 4 份譜例逐欄比對：0 差異）。
- `line.voices = {v2: Melody, ...}`（spec §9）——**不再**把 `v2` 掛在 line 上；`lh/rh/bass/tab` 掛在 line 上。
- `note.stacked` 只放**第二個以後**的音（第一個音仍是 note 的 degree/acc/oct）。
- `{g ...}` 裝飾音附在**下一個音**的 `note.grace = [{degree,acc,oct,underscores,src}]`，不佔拍、不進 measure.notes。
- `<8va>`/`<loco>`/`<3/4>` 不進 `directions`，改記在 `measure.marks`（避免畫成文字）；其餘 `<...>` 在 directions 並帶 `kind`（text/dynamic/tempo/breath/structure）與 `src`。
- 新增欄位：`song.format`、`song.headerLines`、`song.trivia`、`song.lineCount`、`section.attrs/src/implicit`、`chord.optional`、`segment.optional`、`line.translations`、`line.strum/arp`（行內覆蓋）、`line.origin`（@src）、`line.ai`（@ai）、`line.comment`（行尾註解原文）、`note.artic`、`note.tieImplied/tieOnExt/slurSrcA/slurEndA/slurOpenPrev`（serializer 用）、`measure.voltaSrc/barStartShared/slurOpen`（行尾的 `(`）。
- `meta.chords['@uke'] = {name: spec}`：帶 `@樂器` 的自訂指法分開存（前端列和弦表時要略過 `@` 開頭的鍵）。
- 位置是 **Python code point**；JS 是 UTF-16。只有 BMP 以外字元（emoji、CJK 擴充 B）會不同。

## 4. research/chord-features.md 的 P0 落地狀況

`data/subst_rules.json` 只新增 `alternatives`（外加更新 `_note` 說明）。它是**有 `kind` 欄位的規則清單**：

| kind | 內容 | 對應 |
|---|---|---|
| `beautify` | subst.js `alternatives()` 每個 `add()` 一條（id `S-A*`，`legacy:true`，why 原文）＋ §2.1.1 大調新增、§2.1.3 小調專屬（`where.basis:"tonic"`、`exclusive:true` 取代通用規則）、§2.1.2 依品質（`context` 依前後和弦） | F-a1 F-a2 F-a4 |
| `functional` | FN-1、FN-2、FN-3 | F-b1 F-b2 |
| `by_quality` | 網站 FLAVOR 備援（`open_only`） | F-a3 |
| `passing` | N1 N2 N3 N5 N7 N8 N10 N17（與頂層 `passing` 同形） | F-c2 |
| `slash_type` / `tone_names` | 斜線和弦分類文字 | F-d3 |
| `function_map` | T/S/D 與「在家／出門／想回家」 | F-j2 |
| `simplify` | §2.8.1/2.8.2 對照、dim 換 V、why 模板 | F-h1 F-h2 F-h3 |
| `playability` / `capo` / `playability_sub` | 指法成本權重與等級、capo 參數、近親替代 | F-f1 F-f4 F-f6 |
| `key_detect` / `clash` | 調性偵測權重、旋律衝突表 | F-i1 F-i3 |
| `known_set` | c_6p2 g_6p2 open8 g_family learn_c | F-h3 預設組 |

已實作：F-a1/a2/a3/a4/a6（調內檢查只檢查「新增的音」，小調允許 ♯6 ♯7）、F-b1/b2、F-c1/c2/c8（`fit` 計數，不隱藏）、F-d3、F-e2（positions 模式）、F-f1/f4/f6、F-f7（只有演算法）、F-h1/h2/h3、F-i1/i3/i4、F-j1（roman/nashville/jianpu＋副屬/借用/經過減和弦標記）/j2。
未做：F-e1（合併網站模板＝改 progressions.json，屬 Fable）、F-g2（鋼琴聲部在前端）、F-f7 的 EASY_CURATED 資料、F-b1 的旋律強拍避音條件、F-c2 的 N9（插兩個）與 N11–N16、F-i3 的級進經過音豁免（目前用「短音 ×0.2」近似）。
**建議**：PLAN／SPEC §10 更新後，把這些 kind 拆成 research §3.1 的頂層鍵；`mst/subst.py` 只需改 `alt_rules()`／`table()` 兩個讀取函式。

## 5. AI provider 狀態（本機實測 `mst ai providers`，未安裝任何 provider 套件）

| provider | 可用 | 圖片 | 實作依據 | 測試狀態 |
|---|---|---|---|---|
| `claude_login` | 否（未安裝） | ✓（存 `.cache/ocr/*.png` → `tools="Read"`＋絕對路徑） | clone 的 ClaudeLogin v0.5.1 `ask()`；也相容本機 v0.2.1（少 kwargs 時自動退回） | **untested**（未實際呼叫 claude CLI，避免花用訂閱額度） |
| `ntu_easy_llm` | 否（未安裝） | ✓（`ImagePart` bytes） | `ntu_easy_llm.agent.chat`；backend 與 key 環境變數來自 config | **untested** |
| `copilot_login` | 否（未安裝） | ✗ | `github_copilot_login.ask()`、`find_copilot()` | **untested**（套件本身也標示未對真 CLI 測試） |
| `chatgpt_login` | 否（未安裝） | ✗ | `chatgpt_login.ask()`、`find_codex()` | **untested**（同上） |
| `local_outsider` | 否（127.0.0.1:11434 沒回應） | ✓（OpenAI `image_url` data URL） | LocalLLMOutsiderProvider 是**伺服器**（`llmop serve`，OpenAI 相容 `/v1`）：直接 urllib 呼叫，不需套件；也可指向 ollama | **untested** |
| `anthropic_api` | 否（沒有 `ANTHROPIC_API_KEY`） | ✓ | Messages API（urllib；base_url／版本／max_tokens 在 config） | **untested** |
| `echo` | ✓ | ✓ | 測試用：回傳固定 v2 小曲；prompt 含 ```mst 區塊時原樣回傳 | 全部 AI 路徑的測試都走它 |

provider 套件以 `git clone --depth 1` 讀過原始碼（`.cache/providers/`，已 gitignore），**沒有**複製進 repo。要讓 claude_login 用本機資料夾：`config.local.json` 設 `{"ai":{"providers":{"claude_login":{"path":"C:/.../ClaudeLogin"}}}}`。

## 6. 與 JS 版的差異（刻意的）

- `insertPassing`：JS 用 `replace(/#.*$/)` 去註解，會把 `[A/C#]` 之後整行砍掉，導致含升記號和弦的行插不進過渡和弦；Python 版用正確的註解切法（in-christ-staff 會多插 2 處）。
- 反覆展開：同一個 `:|` 只跳一次（避免 `>> Chorus` 重用含 `:|` 的小節時無限循環）；`>>` 引用的第一小節是新的反覆起點。
- serializer 會正規化：`(`／`)` 放在音符旁、`}` 黏前一個 token、`[段名 X2]`→`x2`、行首縮排去掉。4 份譜例＋v2 範例都逐位元組 round-trip（測試）。
- 段落 `[X x2]` 在播放時重複（段內已有 `|: :|` 時不重複）——JS 版完全忽略段落 xN。

## 7. 已知缺口（依重要度）

1. **AI provider 全部未實測**（只有 echo 跑過端到端）。第一個要驗的是 `claude_login` + `mst ocr`；`tools="Read"` 不需 `permission_mode` 是依 README 推論。
2. compose／fix 與 OCR 分步驟（strips、修正重試）的 prompt 沒有 data 檔：目前用 `mst/ai/prompts.py` 的 `FALLBACKS`；在 `data/prompts/` 放同名 `.md`（`compose.md`、`fix.md`、`ocr_fix.md`、`ocr_strip_header.md`、`ocr_strip_line.md`…）就會自動覆蓋。
3. 和弦知識表擠在 `subst_rules.json.alternatives`（見 §4 建議）；指法 DB 沒有 fingers 的和弦，橫按偵測會偏樂觀（例 Bm `x24432` 不算橫按）。
4. `mst render` 出 PNG/PDF 需要 Playwright（未安裝、未測）；WAV 只能在瀏覽器匯出。
5. `--style`（worship/pop/jazz/folk）只記錄不加權；規則還沒有 `styles` 欄位。
6. 其他：`reflow lyrics` 之類的文字重排工具沒做；`tab:` 的 `+` 多弦只支援同時值；`uke`／`bass` 樂器沒有內建指法 DB（只有 `chord: X = .... @uke` 自訂）；`/api/ocr` 工作只存在記憶體（重啟就消失）。

## 8. 設定鍵（PLAN §3 以外新增的）

`paths.static/schemas/docs/fixtures`、`ai.timeout_s`、`ai.prompt_spec_sections`（注入 prompt 的 MST-SPEC 章節）、`ai.compose.annotate_changes`、`ai.jobs.max_jobs`、`ai.providers.claude_login.path/system`、`ai.providers.ntu_easy_llm.backend/env_key`、`ai.providers.local_outsider.env_key/default_model/probe_timeout_s`、`ai.providers.anthropic_api.base_url/api_version/max_tokens`、`ai.providers.echo`、`export.midi.*`、`library.index_file`、`vendor.jspdf`（前端 PDF 匯出要用）、`render.playwright_timeout_ms`、`server.max_upload_mb`。
