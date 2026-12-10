# Windows 安裝包

> 回到 [README](../README.md#下載安裝windows不用裝-python)

給不想裝 Python 的使用者用的 `MuSheefacT-Setup-<版本>.exe`。做法照擁有者另一個專案 KaraStrum（Auto-Strum）的安裝包：**不用 PyInstaller**，而是帶一份可攜式 CPython 3.11（python-build-standalone 的 `install_only`），用 Inno Setup 包成「目前使用者」安裝檔。
和 KaraStrum 不同的是 MuSheefacT 的執行期套件很小（Flask、Pillow、jsonschema 與它們的依賴，共 13 個），所以**建置時就裝進內附的 Python**，安裝完馬上能離線使用，沒有首次設定、不會在使用者電腦上跑 pip。
相關程式：`packaging/`（建置、啟動器、圖示）、`mst/desktop.py`（啟動器用的小工具，有單元測試）、`mst/config.py`（安裝版路徑）、`mst/update.py`（安裝版的檢查更新）。

## 建置安裝檔

**前置需求**：Windows 10／11 x64、Windows PowerShell 5.1、網路（github.com、raw.githubusercontent.com、pypi.org／files.pythonhosted.org、unpkg.com、cdn.jsdelivr.net）。不需要事先裝 Python 或 Inno Setup：建置用的是下載回來的 CPython；找不到 `ISCC.exe`（`-Iscc`、PATH、登錄的安裝位置）時會下載 Inno Setup 6.7.4，核對 SHA-256 與 Authenticode 簽章後以 portable 模式解到 `-WorkDir`（不寫登錄、不建捷徑）。所有下載都固定網址＋SHA-256，不會在這台電腦安裝任何東西。

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build.ps1
powershell -ExecutionPolicy Bypass -File packaging\build.ps1 -WorkDir D:\tmp\mst-build -OutDir D:\tmp\mst-dist
```

| 參數 | 預設 | 說明 |
|---|---|---|
| `-Version` | `mst/__init__.py` 的 `__version__` | 安裝檔版本（`X.Y.Z-beta.N` 也可以：Windows 版本資源只取 `X.Y.Z`） |
| `-WorkDir` | `packaging\_build` | 下載、暫存（stage）、pip 快取、portable Inno Setup |
| `-OutDir` | `packaging\dist` | 產物 |
| `-Iscc` | 自動尋找 | 指定 `ISCC.exe` |
| `-MaxMB` | 60 | 安裝檔超過就讓建置失敗 |
| `-StageOnly` | | 做到第 4 步就停（不編譯安裝檔），可直接用 `smoke_test.ps1 -Stage` 測 |

**步驟**

1. 下載 CPython 3.11（`cpython-3.11.18+20261110`，和 KaraStrum 同一個固定版本與雜湊），解壓，刪掉 `*.pdb`、`include\`、`libs\` 與 CPython 自己的測試，確認 `tkinter`、`ssl`、`sqlite3` 能 import。
2. 用它的 pip 把 `packaging/requirements-installer.txt` 裝進它自己的 `Lib\site-packages`：`--require-hashes --no-deps --only-binary :all:`，只會裝到檔案雜湊相符的 wheel；接著 `pip check` 確認沒有缺依賴。
3. 複製程式：`app.py`、`config.default.json`、`launcher.pyw`（來自 `packaging/`）、`mst\`、`schemas\`、`data\`（不含 `data\library\` 與擁有者的 `data\examples\local\`）、`static\`（不含工作目錄裡的 `static\vendor\*.js`）、`docs\MST-SPEC.md`、圖示。再下載固定版本的 VexFlow 4.2.3 與 jsPDF 2.5.1（＋各自的 LICENSE）放進 `app\static\vendor\`；這兩個網址必須和 `config.default.json` 的 `vendor.*.cdn` 一字不差，否則建置失敗（改版本時兩邊一起改，並更新雜湊）。工作目錄有未提交的修改時只警告。
4. `packaging/make_notices.py` 產生 `THIRD-PARTY-NOTICES.txt`：VexFlow／jsPDF 授權、CPython 的 `LICENSE.txt`、編進 CPython 的 OpenSSL／SQLite／zlib／libffi／XZ／mpdecimal／Expat、Tcl/Tk，以及 `site-packages` 裡**每個** `*.dist-info` 的授權檔（含 pip；哪個套件沒有授權檔就建置失敗）。最後 `compileall` 檢查所有要出貨的 `.py` 都能編譯。
5. 用 `ISCC.exe` 編譯 `packaging/musheefact.iss`（先轉成 UTF-8 BOM＋CRLF 的副本；繁中介面訊息檔 `ChineseTraditional.isl` 同樣固定版本與雜湊）。
6. 寫出 `<安裝檔>.sha256`（內容 `<sha256> *MuSheefacT-Setup-X.Y.Z.exe`），檢查大小上限。

**產物**：`packaging\dist\MuSheefacT-Setup-<版本>.exe` 與 `.exe.sha256`；中間檔在 `packaging\_build\`。兩者都在 `packaging/.gitignore` 裡，不進版控。

**改了 `requirements.txt` 之後**：執行 `.venv\Scripts\python packaging\lock_requirements.py`，它用 `pip download --platform win_amd64 --python-version 3.11` 解出完整依賴（含只有 Python 3.11 才需要的），把每個 wheel 的 SHA-256 寫進 `packaging/requirements-installer.txt`，一起 commit。`tests/test_installed.py` 會檢查 lock 檔和 `requirements.txt` 的版本一致（`pytest` 只是開發用，不進安裝檔）。

**圖示**：`packaging/musheefact.ico`（五線譜＋八分音符，酒紅 `#8a2a1a`），由 `packaging/make_icon.py` 用 Pillow 畫的；要改設計就改程式重跑，把 `.ico` 一起 commit。

## 安裝後的資料夾

安裝檔是「目前使用者」安裝（`PrivilegesRequired=lowest`），不需要系統管理員、不寫 HKLM，只有 Windows 一般的解除安裝登錄（HKCU）與開始功能表／（勾選時）桌面捷徑。

| 位置 | 內容 |
|---|---|
| `%LOCALAPPDATA%\Programs\MuSheefacT\` | 程式：`python\`（CPython＋執行期套件）、`app\`（MuSheefacT、`launcher.pyw`、`static\vendor\` 的 VexFlow／jsPDF）、`THIRD-PARTY-NOTICES.txt`、`unins000.exe`。**升級時 `app\`、`python\` 整個換掉** |
| `%LOCALAPPDATA%\MuSheefacT\config.local.json` | 使用者設定（安裝版不放在程式資料夾，升級才不會不見）；資料調整器（`mst/migrate.py`）照常管它的格式版本 |
| `…\MuSheefacT\cache\` | `paths.cache`：檢查更新的快取、`migrations.log`、資料調整前的備份 `backups\` |
| `…\MuSheefacT\exports\` | `paths.exports` |
| `…\MuSheefacT\logs\` | `launcher.log`（啟動器自己的錯誤；`pythonw.exe` 沒有主控台）、`server.log`（伺服器輸出，超過 2 MB 改名 `server.prev.log`） |
| `…\MuSheefacT\run\launcher.json` | 執行中的埠、PID 與結束用的 token（`launcher.pyw --stop`、安裝與解除安裝程式用） |
| `…\MuSheefacT\ai-packages\` | （選用）使用者自己裝的讀圖元件，見下面「讀圖（AI）」 |
| `文件\MuSheefacT\library\` | 曲庫（和原始碼版同一個預設位置；Windows 的「文件」已知資料夾，搬到 OneDrive 或 D: 也跟著走） |

**怎麼做到的**（`mst/config.py`）：啟動器設 `MUSHEEFACT_MODE=installed`。安裝版模式下 `config.local.json` 改讀 `local_dir()`（`%LOCALAPPDATA%\MuSheefacT`，`MUSHEEFACT_LOCAL` 可覆寫），並把 `config.default.json` 的 `installed` 區塊疊在預設值上：`paths.cache`、`paths.exports` 改到 `{local}`，`vendor.vexflow.mode`、`vendor.jspdf.mode` 改成 `local`。順序是 `config.default.json` ← `installed` 區塊 ← `config.local.json` ← `MST_*` ← 指令列，所以使用者還是能在 `config.local.json` 改任何設定。原始碼版（沒有 `MUSHEEFACT_MODE`）完全不變。路徑可以用新的 `{local}` 開頭（任何模式都認得）。

**可覆寫的環境變數**（安裝與解除安裝程式也認得）：`MUSHEEFACT_LOCAL`（取代 `%LOCALAPPDATA%\MuSheefacT`）、`MST_DOCUMENTS_DIR`（取代「文件」）。

**解除安裝**：先請執行中的 MuSheefacT 結束（`launcher.pyw --stop`），刪掉程式資料夾；`%LOCALAPPDATA%\MuSheefacT` 只刪 MuSheefacT 自己建的東西（`cache`、`logs`、`run`、`ai-packages`、`config.local.json`、空的 `exports`），而且資料夾名稱必須是 `MuSheefacT`。曲庫（`文件\MuSheefacT\library`）會問要不要刪（預設「否」）；選保留時 `cache\backups\`（資料調整前的曲庫索引／設定備份）也留著。靜默解除安裝一律保留曲庫。自訂在別處的曲庫（`paths.library`）不會問、也不會動。

## 啟動器（launcher.pyw）

開始功能表的 **MuSheefacT** 以 `pythonw.exe app\launcher.pyw` 啟動一個小視窗：

- 用內附的 `python\python.exe` 以安裝版模式執行 `app.py --no-browser --host 127.0.0.1 --port N`：只綁 127.0.0.1，`N` 是從 **5002** 起第一個空的埠（試 200 個；都被占用時由系統指定）。**8765–8799 永遠不用**：那是 KaraStrum 的範圍，兩個程式可能同時在這台電腦上跑（`mst/desktop.py`，有測試）。
- 給伺服器一組隨機 token（`MUSHEEFACT_CONTROL_TOKEN`，伺服器讀完就從環境變數移除，AI 子行程看不到），只有帶著它（`X-MuSheefacT-Control` 標頭）的 `POST /api/quit` 才能結束伺服器；不是啟動器啟動的伺服器沒有這個端點（404）。啟動器用 `GET /api/ping`（`{"app": "MuSheefacT", …}`）確認那個埠上真的是 MuSheefacT。
- 同一個資料夾只會有一份（具名 mutex `Local\MuSheefacT-<資料夾雜湊>`）；再按一次捷徑只會打開瀏覽器。
- 按鈕：**開啟 MuSheefacT**（瀏覽器）、**開啟曲庫資料夾**、**檢查更新**、**開啟記錄檔**（`server.log`）、**關於與授權**（版本、資料夾位置，可開 `THIRD-PARTY-NOTICES.txt`）、**結束 MuSheefacT**。關閉視窗＝結束。伺服器意外停止時視窗顯示 `server.log` 最後一行錯誤並提供「重新啟動」。
- 新版本：伺服器啟動後讀 `/api/update`（伺服器每天最多連 GitHub 一次，離線時什麼都不顯示）；有新版本時視窗下方多一列說明與「開啟下載頁」「下載安裝檔」（用預設瀏覽器開，只接受 `https://github.com/ChouYangEn/MuSheefacT/releases/…` 底下的連結；不會自動下載或安裝）。網頁的更新對話框在安裝版也改成「下載新 Setup 執行」的步驟。
- `python.exe -I launcher.pyw --stop`：照 `run\launcher.json` 請伺服器結束；超時才用 PID 結束，而且只結束執行檔確實在內附 `python\` 資料夾裡的行程（防 PID 重用）。安裝（升級前）與解除安裝程式用這個。

**第一次啟動**：沒有首次設定。直接啟動伺服器、打開瀏覽器；`%LOCALAPPDATA%\MuSheefacT` 與「文件\MuSheefacT\library」在第一次用到時建立。資料調整器照常在伺服器啟動時跑（升級後把曲庫索引、設定調成新格式，先備份）。

## 升級

新版 Setup 用同一個 AppId：直接執行就是就地升級（沿用原安裝資料夾）。安裝前先 `launcher.pyw --stop` 結束執行中的舊版，`[InstallDelete]` 把 `app\`、`python\` 整個換掉；`%LOCALAPPDATA%\MuSheefacT` 與曲庫不動，下次啟動時資料調整器（[HANDOVER §6.10](HANDOVER.md)）自動升級資料格式。發版流程見 [release.md](release.md)。

## 讀圖（AI）

讀圖用的 provider `claude_login`（ClaudeLogin 套件，驅動官方 `claude` CLI）**不放進安裝檔**：它要使用者自己的 Claude 帳號（Claude Code 安裝並登入），而且套件在 GitHub 上、沒有固定版本。其他功能完全不受影響。

想在安裝版讀圖：

1. 安裝 [Claude Code](https://claude.com/claude-code) 並登入（`claude` 指令要在 PATH 上）。
2. 用內附的 Python 把 ClaudeLogin 裝到 `%LOCALAPPDATA%\MuSheefacT\ai-packages`（不需要 git；升級 MuSheefacT 時保留，解除安裝時刪掉）：

   ```bat
   "%LOCALAPPDATA%\Programs\MuSheefacT\python\python.exe" -m pip install --target "%LOCALAPPDATA%\MuSheefacT\ai-packages" https://github.com/ChouYangEn/ClaudeLogin/archive/HEAD.zip
   ```

3. 重新啟動 MuSheefacT（`app.py` 在安裝版模式下把 `ai-packages` 加進 `sys.path`）。

沒裝時，讀圖對話框顯示的提示（`mst/ai/provider.py install_hint`）在安裝版會指向這個資料夾與 README，而不是 `pip install`。另一條路是在 Claude Code 裡用本 repo 的 `mst-ocr` skill 讀圖，再把 `.mst` 匯入。

## 會連到哪些網址

| 時機 | 網址 | 內容 |
|---|---|---|
| 檢查更新（啟動後背景、每天最多一次；`update.check` 可關） | api.github.com/repos/ChouYangEn/MuSheefacT/releases/latest（沒有 release 時退回 tags、raw.githubusercontent.com 的 `mst/__init__.py`） | 最新版本號與 Setup 下載連結，不送出任何使用者資料 |
| 平常使用 | 不連網（VexFlow、jsPDF 已在安裝包裡；`config.local.json` 把 `vendor.*.mode` 改回 `cdn` 才會用 CDN） | |
| 讀圖（裝了 ClaudeLogin 時） | 由 `claude` CLI 連 Anthropic | |
| 建置時 | github.com（CPython、Inno Setup）、raw.githubusercontent.com（繁中訊息檔）、pypi.org／files.pythonhosted.org（套件）、unpkg.com／cdn.jsdelivr.net（VexFlow、jsPDF） | 都固定網址＋SHA-256 |

## 冒煙測試（packaging/smoke_test.ps1）

```powershell
powershell -ExecutionPolicy Bypass -File packaging\smoke_test.ps1 -Stage packaging\_build\stage -WorkDir D:\tmp\mst-smoke
powershell -ExecutionPolicy Bypass -File packaging\smoke_test.ps1 -Installer packaging\dist\MuSheefacT-Setup-0.2.0.exe
```

全部在 `-WorkDir`（預設 `%TEMP%\musheefact-smoke`）下**含中文與空格**的資料夾進行（`MUSHEEFACT_LOCAL`、`MST_DOCUMENTS_DIR` 都指到那裡，不碰真正的「文件」與 `%LOCALAPPDATA%`）。

- `-Stage`：直接從 stage 資料夾跑 `launcher.pyw --hidden --no-browser` → 檢查 `/`、`/api/ping`（安裝版模式）、`/api/config`（vendor 是 local、曲庫在測試用「文件」）、`/vendor/vexflow.js`、`/vendor/jspdf.umd.min.js`、`/api/update`、`/api/quit` 沒有或錯的 token 回 403、設定沒有寫進程式資料夾、第二次啟動不會多開一份 → `launcher.pyw --stop` → 確認內附 Python 的行程都結束、run 檔刪掉、埠放掉。
- `-Installer`：靜默安裝到測試資料夾（`/CURRENTUSER /NOSHORTCUTS /TASKS=""`：不建開始功能表與桌面捷徑）→ 同上的檢查 → 靜默解除安裝 → 確認程式資料夾、測試用本機資料與解除安裝登錄（HKCU `…\Uninstall\{ECDCC1D8-…}_is1`）都清掉、曲庫還在。這台電腦真的裝了 MuSheefacT 時會拒絕執行（同一個 AppId）。

結束碼＝失敗項目數，全過印 `ALL PASS`。不需要安裝檔的部分由 `tests/test_installed.py` 涵蓋。

## 已知限制

- **安裝檔沒有程式碼簽章**：下載與執行時 Windows SmartScreen 會顯示「Windows 已保護您的電腦」，要按「其他資訊」→「仍要執行」。
- **讀圖要另外裝**（見上）。
- 只支援 Windows 10／11 x64；內附 CPython 3.11，`requirements.txt` 的套件要有 Windows x64／CPython 3.11 的 wheel 才建得出來。
- `mst` CLI 沒有放進 PATH；要用 CLI 的人請用原始碼版（或 `python\python.exe -m mst`，工作目錄設在 `app\`）。
