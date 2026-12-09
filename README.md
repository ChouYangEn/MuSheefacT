# MuSheefecT — Music Sheet Artifact 樂譜工作台

> **說明首頁（artifact）**：<https://claude.ai/artifact/4kAEcTy6goQHBQRAEdQ8wh>
> 一頁看懂這個專案：格式速查、五種譜型、架構、快速開始、CLI、AI 流程。原始檔在 `docs/site/index.html`，改完用 `publish_files` 重新發佈。

把一張譜拍下來，變成一份能移調、能播放、能印五種版本的純文字 `.mst`。

- **MST（Music Sheet Artifact）** 格式 v2：旋律用首調級數、和弦寫在落下的音前、歌詞一字一音；向下相容原 Mustisheet v1。規格：[docs/MST-SPEC.md](docs/MST-SPEC.md)
- 一份文字 → 五線譜／簡譜／吉他和弦譜／吉他分散 TAB／簡易和弦五線譜（＋v2：明寫 TAB、鋼琴分譜、低音）
- 編輯／驗證／練習三模式；移調、Capo、級數顯示；播放與 WAV／MIDI 匯出；和弦替代與過渡和弦
- **CLI 工具組** `mst ...` 與 **HTTP API**，每個功能都能被 AI agent 呼叫；AI 讀圖（OCR）與寫譜透過可替換的 provider 層接你自己的登入套件
- 所有知識性資料在 `data/*.json`，設定在 `config.default.json` → `config.local.json` → 環境變數 `MST_*`，程式碼不寫死

## 快速開始（Windows）

```bat
run.bat
```

第一次會建立 `.venv`、安裝 `requirements.txt`，然後啟動 Flask 並開瀏覽器（預設 `http://127.0.0.1:5002`，連接埠在 config）。

手動：

```bat
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\pip install -e .
.venv\Scripts\python app.py
```

要用 AI 讀圖／寫譜：裝 `requirements-ai.txt` 裡你要的 provider 套件，在 `config.local.json` 設 `ai.provider`。詳見 [docs/CLI.md](docs/CLI.md) 與 [docs/API.md](docs/API.md)。

## 專案地圖

| 路徑 | 內容 |
|---|---|
| `mst/` | Python 核心：theory / parser / serializer / validate / chords / patterns / subst / timeline / midi / library / ai / cli |
| `app.py` | Flask：靜態前端 + `/api/*` |
| `static/` | 原生 JS 前端（五種視圖、三模式、播放、匯出） |
| `data/` | 和弦指法、刷法、替代規則、進行模板、prompt、內建譜例 |
| `schemas/` | Song 模型 JSON Schema（Python 與 JS 共同遵守） |
| `docs/` | [MST-SPEC](docs/MST-SPEC.md)、[PLAN](docs/PLAN.md)（架構契約）、[HANDOVER](docs/HANDOVER.md)（交接）、API、CLI、research |
| `reference/artifact-src/` | 原始 Claude artifact 原始碼快照（唯讀） |
| `tests/` | pytest + node 測試 |

## 文件

- 交接文件：[docs/HANDOVER.md](docs/HANDOVER.md)
- 架構契約：[docs/PLAN.md](docs/PLAN.md)
- 格式規格：[docs/MST-SPEC.md](docs/MST-SPEC.md)
- 和弦調整／優化功能表：[docs/research/chord-features.md](docs/research/chord-features.md)

## 授權與用途

僅供個人學習使用；內建譜例版權屬原作者。
