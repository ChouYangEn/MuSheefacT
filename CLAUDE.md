# MuSheefacT — 給 Claude 的專案說明

MST（Music Sheet Artifact，`.mst`）純文字樂譜工具：Python 核心 `mst/` + CLI `mst` + Flask `app.py` + 原生 JS `static/`。
交接與現況看 `docs/HANDOVER.md`；格式規格看 `docs/MST-SPEC.md`。

## 把樂譜圖片轉成 .mst

使用者給你樂譜圖片（或說「把圖片轉成 mst」「讀這張譜」）時，**先讀並完全照著 `.claude/skills/mst-ocr/SKILL.md` 做**：
自己看圖寫 `.mst`，存到 `transcriptions/`，再用 `mst validate` 與 `mst inspect` 逐小節核對拍子、歌詞、和弦，全部通過才回報。

## 慣例

- 環境：`.venv` + pip；CLI 是 `.venv/Scripts/mst`（Windows）。測試：`.venv/Scripts/python -m pytest -q` 與 `node tests/js/run.js`。
- Python 與 JS 有兩份解析器（`mst/parser.py`、`static/js/parser.js`），改一邊要同步另一邊，測試會比對。
- 知識性資料（和弦、刷法、替代規則、prompt）放 `data/*.json`、`data/prompts/`，設定放 `config.default.json`，不要寫死在程式裡。
- 改任何會留在使用者那邊的資料格式（曲庫 index.json、config.local.json、localStorage、.mst、匯出 HTML）就要同時寫 migration（`mst/migrate.py` 或 `static/js/migrate.js`）＋用舊資料 fixture 的測試。
- 小而有邏輯的 commit。`config.local.json`、`transcriptions/`、`data/library/` 不進版控（曲庫預設在「文件\MuSheefacT\library」，不在 repo 裡）。
