# 發佈新版本

> 回到 [README](../README.md)

一個版本要讓兩種使用者都看得到：

- **原始碼版**（`git clone` ＋ `run.bat`）：`mst/update.py` 依序看 GitHub 最新 release → tags → 預設分支的 `mst/__init__.py`，所以推上 `main` 就看得到；更新用 `update.bat`。
- **安裝版**（`MuSheefacT-Setup-*.exe`）：同一個檢查，但更新對話框與啟動器把人帶到 **GitHub Releases**，「下載安裝檔」按鈕只認 release 附件 `MuSheefacT-Setup-<版本>.exe`（與同名加 `.sha256`），網址必須在 `https://github.com/ChouYangEn/MuSheefacT/releases/download/` 底下。所以安裝版的新版本**一定要**有一個已發佈（不是草稿、不是預發行）的 release，tag `vX.Y.Z`，附上安裝檔與 `.sha256`。

資料格式有變時另見 [HANDOVER §6.10](HANDOVER.md)（資料調整器：每次改會留在使用者那邊的格式，都要同時寫 migration 與用舊資料 fixture 的測試）。

## 步驟（這裡只描述；工具不會自動打 tag 或建 release）

1. **確認可以發版**：在 `main` 上 `.venv\Scripts\python -m pytest -q` 與 `node tests/js/run.js` 全過。用一份真曲庫的**副本**跑 `mst migrate --dry-run` 再跑 `mst migrate`（用 `MST_PATHS__LIBRARY` 指到副本），確認沒有失敗。
2. **版本號**：改 `mst/__init__.py` 的 `__version__`（唯一來源，`X.Y.Z`；預發行 `X.Y.Z-beta.N`），`pyproject.toml` 的 `version` 跟著改（`tests/test_update.py` 會比對）。
3. **套件有變嗎**：改過 `requirements.txt` 就用 CPython 3.11 重跑 `packaging/lock_requirements.py`（見 [packaging.md](packaging.md#建置安裝檔)），一起 commit。VexFlow／jsPDF 換版本時，`config.default.json` 的 `vendor.*.cdn` 與 `packaging/build.ps1` 的網址＋雜湊一起改。
4. **commit**：`git commit -m "release: vX.Y.Z"`。工作目錄必須是乾淨的（建置時有未提交的修改只會警告）。
5. **建置安裝檔**（Windows PowerShell 5.1）：

   ```powershell
   powershell -ExecutionPolicy Bypass -File packaging\build.ps1
   ```

   產物在 `packaging\dist\`：`MuSheefacT-Setup-X.Y.Z.exe` 與 `MuSheefacT-Setup-X.Y.Z.exe.sha256`（內容 `<sha256> *MuSheefacT-Setup-X.Y.Z.exe`）。另外會複製一份固定檔名的 `MuSheefacT-Setup.exe`（內容相同）。超過 60 MB 建置會失敗。
6. **冒煙測試**：`powershell -ExecutionPolicy Bypass -File packaging\smoke_test.ps1 -Installer packaging\dist\MuSheefacT-Setup-X.Y.Z.exe`（靜默安裝到暫存資料夾 → 啟動器與 API 檢查 → 解除安裝，見 [packaging.md](packaging.md#冒煙測試packagingsmoke_testps1)）。
   另外在一台裝著上一版的電腦上直接執行新安裝檔，確認是**就地升級**：同一個安裝資料夾、曲庫與設定都在、`%LOCALAPPDATA%\MuSheefacT\logs\server.log` 沒有資料調整失敗的訊息。
7. **tag**：`git tag -a vX.Y.Z -m "MuSheefacT vX.Y.Z"`，`git push origin main vX.Y.Z`。
8. **GitHub release**：在 <https://github.com/ChouYangEn/MuSheefacT/releases/new> 選 tag `vX.Y.Z`，標題 `MuSheefacT X.Y.Z`，說明寫這一版改了什麼（會顯示在程式的更新對話框，最多 2000 字），
   上傳 **`MuSheefacT-Setup-X.Y.Z.exe`** 與 **`MuSheefacT-Setup-X.Y.Z.exe.sha256`**（檔名要完全一樣），**再加上固定檔名的 `MuSheefacT-Setup.exe`**（介紹頁與 README 的下載按鈕指向 `releases/latest/download/MuSheefacT-Setup.exe`，漏傳按鈕就會 404），按 **Publish release**（不要勾 pre-release；草稿不會被看到）。
   用 `gh` 也可以：`gh release create vX.Y.Z packaging/dist/MuSheefacT-Setup-X.Y.Z.exe packaging/dist/MuSheefacT-Setup-X.Y.Z.exe.sha256 packaging/dist/MuSheefacT-Setup.exe --title "MuSheefacT X.Y.Z" --notes-file <說明>`。
9. **確認**：在舊版按「檢查更新」（網頁「設定」或啟動器視窗），應該出現新版本；安裝版另有「開啟下載頁」「下載安裝檔」。檢查結果在伺服器快取 24 小時，要立刻看可以按「檢查更新」（強制重查）。

## 預發行

`__version__ = "X.Y.Z-beta.1"`，上傳時勾 **pre-release**。`releases/latest` 不會回傳預發行，所以一般使用者看不到（tags 退路也只在沒有正式 release 時才用）。安裝檔的 Windows 版本資源只取數字部分（`build.ps1` 的 `NumVersion`），檔名仍是 `MuSheefacT-Setup-X.Y.Z-beta.1.exe`。
