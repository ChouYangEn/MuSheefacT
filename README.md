<div align="center">

# 🎼 MuSheefacT

**Music Sheet Artifact — 樂譜工作台**

把一張譜拍下來，變成一份能移調、能播放、能印成五線譜／簡譜／吉他譜的純文字 `.mst`。

### 👉 [**看介紹頁（artifact）**](https://claude.ai/artifact/UavQG1rokdGtBg6VzcZRQ5) 👈

[![MuSheefacT 介紹頁](docs/landing/img/readme-cover.jpg)](https://claude.ai/artifact/UavQG1rokdGtBg6VzcZRQ5)

[介紹頁](https://claude.ai/artifact/UavQG1rokdGtBg6VzcZRQ5) · [完整介紹](https://claude.ai/artifact/7MdpF4wvDdC4ZaXW9yj7F7) · [格式規格](docs/MST-SPEC.md) · [CLI](docs/CLI.md) · [HTTP API](docs/API.md) · [交接文件](docs/HANDOVER.md)

</div>

---

## 三步上手

| 1. 讀圖 | 2. 驗證 | 3. 使用 |
|---|---|---|
| 「匯入 → 讀圖」一次拖很多張，依檔名自動分成「一首一張卡片」、頁序清楚；AI 在背景辨識，可以縮小繼續做別的事。 | 左邊 **✅ 驗證** 列出不確定、拍數不合的地方，**🖼 原稿** 對照原圖；看完按「人工檢查通過」，曲庫就知道這首可以放心用。 | 移調、Capo、切換五線譜／簡譜／吉他譜、排版方案（一頁版、大字版…）；播放練習，匯出 PNG／PDF／HTML／`.mst`。 |

## 說明文件（artifact）

| | 用途 | 線上 | 本機備份（可直接用瀏覽器開） |
|---|---|---|---|
| 🏠 **門面** | 30 秒看懂這是什麼、為什麼好用、怎麼開始 | [開啟](https://claude.ai/artifact/UavQG1rokdGtBg6VzcZRQ5) | [`docs/landing/`](docs/landing/index.html)（產生程式在 `docs/landing/src/`） |
| 📘 **使用說明**（封存） | 五步上手、畫面導覽；線上版已下架，只留本機備份 | — | [`docs/site/`](docs/site/index.html) |
| 📚 **完整介紹** | 全部功能與參考：八種譜型、格式速查、CLI 與 AI 流程、文件地圖 | [開啟](https://claude.ai/artifact/7MdpF4wvDdC4ZaXW9yj7F7) | [`docs/overview/`](docs/overview/index.html) |

> 改完本機備份後，用 artifact 工具 `publish_files` 重新發佈到同一個網址，讓兩邊一致。

## 有什麼

- **一份文字，多種譜**：五線譜、簡譜、吉他和弦譜、吉他分散 TAB、簡易和弦五線譜；v2 另有明寫 TAB、鋼琴分譜、低音。
- **一張譜，鋼琴和吉他都能看**：五線譜、簡譜、簡易和弦五線譜的「和弦顯示 → 和弦名＋按法圖」在和弦名上方畫吉他按法圖（跟吉他譜同一套指型，跟著移調、Capo、換指型／實際音高）；每行同一個和弦只畫第一次，太擠的就只留和弦名。
- **本首和弦圖**：勾選「本首和弦圖」，第一頁標題下方多一排整首歌用到的和弦按法圖（每個和弦一張，只畫一次），不必每行都畫、不會把版面撐鬆；五線譜、簡易和弦五線譜、簡譜都能用。
- **讀圖佇列**：多首多頁一起丟；拖曳排頁序、✂ 拆成新的一首、併入上一首；每首有自己的進度與看得懂的錯誤（例如「第 3 張圖超過預算上限 → 調高 `max_budget_usd`」）。
- **編輯／驗證／練習**：任何模式都能改文字；直接點譜上的音、和弦、歌詞修改；手動連／斷符槓（`=` / `;`）。
- **🗂 排版方案（內容和排版分開）**：一首歌的文字（它自己的換行＝「原稿排版」，唯讀、隨時切得回去）＋幾個具名的排版方案（例「一頁版」「大字版」），存在這首歌裡（曲庫自動存、匯出 .mstz 帶著）。排版方案只記哪些小節開新的一行、哪裡換頁、密度、行距、縮到幾頁，**永遠不改文字**。新增時可以從「照原稿的換行」「依段落填滿」「縮成一頁／兩頁」「每行 N 小節」開始；舊歌可以「把目前的換行另存成排版方案」。內容改過會提示「內容改過，排版需要檢查」。
- **📐 排版模式（從譜上調排版方案）**：⤴ 把下一行的小節拉上來、⤵ 推到下一行、⤒ 併到上一行、✂ 從這裡換行、📄 從這裡換頁，照畫面上看到的行操作，段落也能接在同一行（段落標題畫在該小節上方）；在原稿排版上第一次調整會先問要不要建立新的方案。每一步先在畫面外實際排一次：放不下就一鍵「改用緊湊並套用」，排不下就說差多少 px；Ctrl+Z／Ctrl+Y 復原／重做。純享、播放游標、匯出 PNG／PDF、列印都照目前的排版方案。
- **人工檢查通過**：曲庫標示哪些譜已經有人對照原稿確認過；之後改過會提醒重新確認。
- **練習**：播放、節拍器、刷法／分散和弦、循環段落、WAV／MIDI 匯出；和弦替代與過渡和弦。
- **⛶ 純享模式**：練習時一鍵全螢幕，只留譜和一條會自動隱藏的控制列；點哪個小節就從哪裡播，播放時譜自動跟著翻；空白鍵、←/→、+/−、L、Esc 都能操作，手機平板也能用。
- **給 AI 用的工具**：`mst ...` CLI 與 HTTP API；Claude Code 在本專案裡可以直接「把樂譜圖片轉成 .mst」（`.claude/skills/mst-ocr`），再用 `mst validate` / `mst inspect` 逐小節核對。
- **不寫死**：和弦、刷法、替代規則、prompt 都在 `data/`；設定在 `config.default.json` → `config.local.json` → 環境變數 `MST_*`。

## 下載安裝（Windows，不用裝 Python）

1. [**直接下載最新版安裝檔**](https://github.com/ChouYangEn/MuSheefacT/releases/latest/download/MuSheefacT-Setup.exe)（`MuSheefacT-Setup.exe`，約 20–30 MB）。更新說明和帶版本號的檔案在 [Releases](https://github.com/ChouYangEn/MuSheefacT/releases/latest)；想確認檔案沒被改過：同頁的 `.sha256` 是它的 SHA-256。
2. 執行它。安裝檔沒有程式碼簽章，Windows 可能顯示「Windows 已保護您的電腦」：按「其他資訊」→「仍要執行」。不需要系統管理員，裝在 `%LOCALAPPDATA%\Programs\MuSheefacT`。
3. 從開始功能表（或桌面）的 **MuSheefacT** 啟動：會出現一個小視窗並打開瀏覽器。使用期間讓小視窗開著，關掉它就結束 MuSheefacT。

裝好就能離線使用：編輯、驗證、五線譜／簡譜／吉他譜、播放練習、匯出都不需要網路。曲庫在 `文件\MuSheefacT\library`，設定與記錄在 `%LOCALAPPDATA%\MuSheefacT`。
**更新**：小視窗或網頁出現「有新版本」時，下載新的 Setup 直接執行就是就地升級（曲庫與設定保留）。**解除安裝**：Windows「設定 → 應用程式」；曲庫預設保留（會問你）。

**讀圖（AI 把照片轉成 `.mst`）不在安裝檔裡**：它要用你自己的 Claude 帳號，需要先安裝 [Claude Code](https://claude.com/claude-code) 並登入，再把 ClaudeLogin 套件裝到 `%LOCALAPPDATA%\MuSheefacT\ai-packages`（升級時保留）：

```bat
"%LOCALAPPDATA%\Programs\MuSheefacT\python\python.exe" -m pip install --target "%LOCALAPPDATA%\MuSheefacT\ai-packages" https://github.com/ChouYangEn/ClaudeLogin/archive/HEAD.zip
```

裝完重新啟動 MuSheefacT。不做這一步也可以：在 Claude Code 裡用本 repo 的 `mst-ocr` skill 讀圖，再把 `.mst` 匯入。細節見 [docs/packaging.md](docs/packaging.md)。

## 使用前須知

**讀圖（AI）用的是你自己的 Claude 帳號**

- 讀圖是遙控官方的 Claude Code（`claude -p`），帳號、額度、計費都是「那台電腦上 Claude Code 登入的帳號」。每個人要**自己安裝 Claude Code、用自己的帳號登入**；請不要把自己的帳號或 token 交給別人用。
- **會消耗你自己的 Claude 額度。** 讀圖預設用最強的模型（Opus），一張圖就可能花不少。程式有單次預算上限（`ai.providers.claude_login.max_budget_usd`，預設 0.5 美元），超過會失敗並告訴你怎麼調高；想省的話，在讀圖視窗的「模型」改選便宜的。
- **樂譜圖片會送到 Anthropic 處理。** 不想上傳的圖就不要讀；也可以不讀圖，直接手寫或貼 `.mst`、打開內建譜例。其他功能（編輯、排版、練習、匯出）全部在本機，不連網。
- **辨識結果一定要對照原圖。** AI 可能看錯八度點、升降記號、節奏和歌詞位置。左邊「✅ 驗證」和「🖼 原稿」就是為了逐小節核對；看完再按「人工檢查通過」。

**資料放哪裡、怎麼備份**

- 曲庫（你的歌、原稿圖片、排版方案）：`文件\MuSheefacT\library\`，每首歌一個資料夾。備份就複製這個資料夾；換電腦複製過去即可。也可以在曲庫選「匯出 → 歌曲包（.mstz）」，一首歌一個檔。
- 設定與記錄：`%LOCALAPPDATA%\MuSheefacT\`。升級、重裝都不會動到上面兩處。
- 曲庫第一次由舊版升級時會自動轉成新格式（先備份）；**新格式舊版程式讀不了**，所以升級前想留舊版的話，先複製一份曲庫。

**其他**

- 安裝檔沒有數位簽章，Windows 的 SmartScreen 會提醒，按「其他資訊」→「仍要執行」；下載後可用 Release 附的 `.sha256` 核對。
- 樂譜是別人的作品，本工具僅供個人學習使用，請尊重原作者版權；內建譜例只收公版歌曲。

## 安裝與啟動（Windows，原始碼版）

```bat
run.bat
```

第一次會建立 `.venv`、安裝套件，然後開瀏覽器（預設 `http://127.0.0.1:5002`）。

<details>
<summary>手動安裝</summary>

```bat
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\pip install -e .
.venv\Scripts\python app.py
```

</details>

**你的曲庫在程式資料夾外面**：預設 `文件\MuSheefacT\library\`（macOS／Linux：`~/Documents/MuSheefacT/library/`），所以更新、重裝程式都不會動到你的歌。要放別處，在 `config.local.json` 設 `paths.library`。舊版存在程式資料夾 `data/library/` 的歌，第一次啟動新版時會自動搬過去（先備份，原處留一個 `MOVED.txt` 說明）；如果兩邊都已經有歌，程式不會自己合併，會提醒你決定。

## 更新

程式有新版本時，網頁頁尾會出現「有新版本 vX.Y.Z」（也可以在「設定」按「檢查更新」，或執行 `.venv\Scripts\mst update --check`）。要更新：關掉程式，在程式資料夾雙擊

```bat
update.bat
```

它會 `git pull`、重新安裝套件，並執行資料調整器（`mst migrate`）把曲庫與設定調成新版格式——調整前一定先備份，失敗就還原。程式資料夾裡若有你改過、還沒 commit 的檔案，它會停下來告訴你是哪些。舊版的 `.mst` 檔照樣能開；想把檔頭升到目前格式可用 `mst upgrade 歌.mst -i`。不想讓程式連網檢查：`config.local.json` 設 `"update": {"check": false}`。

**AI 讀圖／寫譜**：裝 `requirements-ai.txt` 裡你要的 provider 套件，在 `config.local.json` 設 `ai.provider`（預設 `claude_login`，用你自己的 Claude 登入）。同時辨識幾首：`ai.ocr.concurrency`；單次呼叫預算：`ai.providers.claude_login.max_budget_usd`。

## `.mst` 長什麼樣

```
title: 範例
key: D
time: 4/4

[Verse]
| [D] 1 1_ 2_ 3 - | [A/C#] 2_ 1_ 7,_ 6,_ 5, - |
w: 我 們 一 起 唱 這 首 歌 吧
```

旋律用首調級數（`1`–`7`，`_` 八分、`'` 高八度），和弦寫在落下的音前，歌詞一字一音。完整規格：[docs/MST-SPEC.md](docs/MST-SPEC.md)。

## 專案地圖

| 路徑 | 內容 |
|---|---|
| `mst/` | Python 核心：theory / parser / serializer / validate / chords / patterns / subst / timeline / midi / library / ai / cli |
| `app.py` | Flask：靜態前端 + `/api/*` |
| `static/` | 原生 JS 前端（視圖、三模式、讀圖佇列、播放、匯出） |
| `data/` | 和弦指法、刷法、替代規則、進行模板、prompt、內建譜例（公開版不附有版權的歌；自己的譜放 `data/examples/local/`，不進版控） |
| `docs/site/` | 圖文使用說明（artifact 原始檔＋截圖） |
| `docs/` | [MST-SPEC](docs/MST-SPEC.md)、[PLAN](docs/PLAN.md)（架構契約）、[HANDOVER](docs/HANDOVER.md)（交接）、[API](docs/API.md)、[CLI](docs/CLI.md)、research |
| `schemas/` | Song 模型 JSON Schema（Python 與 JS 共同遵守） |
| `tests/` | `.venv/Scripts/python -m pytest -q` 與 `node tests/js/run.js` |

## 授權與用途

僅供個人學習使用。本 repo 不附任何有版權的歌曲；測試用的歌（`tests/fixtures/songs/`）是為測試自編的。
