# reference/artifact-src — 原始 Claude artifact「Mustisheet 樂譜工作台」的原始碼快照

來源：https://claude.ai/artifact/CiJsZXoJKYakBd9LpcAWFm （artifact-rev 2026-11-27.18，版本 1795757541-b36a）
取得日：2026-12-08。**唯讀參考**，不要直接 import；MuSheefect 的程式碼是從這裡「移植＋重構」而來。

| 檔案 | 內容 | 移植去向（見 docs/PLAN.md） |
|---|---|---|
| spec/MUSTISHEET-SPEC-v1.md | .mst v1 格式規格（也是 OCR prompt 的一部分） | docs/MST-SPEC.md（v2，向下相容 v1） |
| js/theory.js | 調、級數↔音高、和弦解析／移調／級數、和弦音 | mst/theory.py ＋ static/js/theory.js |
| js/parser.js | .mst → Song model（含字元位置，供就地編輯）、transposeText | mst/parser.py ＋ static/js/parser.js |
| js/chords.js | 吉他和弦指法 DB、E/A 型自動生成、和弦圖 SVG | data/chords.json（資料）＋ mst/chords.py ＋ static/js/chords.js |
| js/patterns.js | 刷法／分散和弦型資料、切片演算法 | data/patterns.json ＋ mst/patterns.py ＋ static/js/patterns.js |
| js/subst.js | 和弦替代、過渡和弦、整段進行替換 | data/subst_rules.json、data/progressions.json ＋ mst/subst.py ＋ static/js/subst.js |
| js/render.js | 版面引擎：A4 SVG 分頁、五線譜（VexFlow）、簡譜、流水和弦譜、和弦總表、伴奏型列 | static/js/render.js |
| js/chart.js | 吉他節拍格譜、吉他分散 TAB 譜（註冊成 view） | static/js/chart.js |
| js/piano.js | 簡易和弦五線譜（大譜表、RH/LH 自動配置） | static/js/piano.js |
| js/svgutil.js | SVG 工具、文字量測、SVG→Canvas 光柵化 | static/js/svgutil.js |
| js/audio.js | Web Audio：Karplus-Strong 吉他、鋼琴音、節拍器 | static/js/audio.js |
| js/practice.js | 練習模式：時間軸（反覆展開）、播放排程、游標定位 | static/js/practice.js |
| js/export-audio.js | OfflineAudioContext → WAV | static/js/export-audio.js |
| js/edit.js | 在譜上點選就地編輯、驗證模式（# ? / # ✓ 鎖定） | static/js/edit.js |
| js/reader.js | 讀圖（圖→.mst）的 prompt 與切條策略；原本走 artifact 的 `claude.use('sample')` | mst/ai/ocr.py（改走使用者自己的 provider 套件）＋ prompt 抽到 data/prompts/ |
| js/app.js | 應用殼：UI 狀態、匯入匯出、曲庫（artifact db / localStorage）、PDF、練習列 | static/js/app.js ＋ Flask /api（曲庫改存本機 data/library/） |
| index.html | 整個 UI（CSS 內嵌） | static/index.html ＋ static/css/style.css |
| examples/*.mst.txt, index.json | 內建譜例（只拿到 4 份；另 10 份在 artifact 內，見 HANDOVER） | data/examples/ |

未複製：`vendor/vexflow.js`（第三方；改由 CDN 或 scripts/fetch_vendor.py 取得）、`js/spec.js` 與 `js/examples.js`（build.py 產生的包裝檔，內容即 spec 與 examples）。
