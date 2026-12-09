@echo off
rem MuSheefacT updater: git pull (fast-forward only) + reinstall packages + migrate user data.
rem Safe to re-run. Your library lives outside this folder (Documents\MuSheefacT\library by default).
setlocal
cd /d "%~dp0"

where git >nul 2>nul
if errorlevel 1 (
  echo [MuSheefacT] git was not found. Install Git for Windows, or download the new version from GitHub.
  goto :err
)
if not exist ".git" (
  echo [MuSheefacT] This folder is not a git checkout; download the new version from GitHub instead.
  goto :err
)

rem refuse when tracked files have local changes (a pull could conflict with them)
git diff --quiet
if errorlevel 1 goto :dirty
git diff --cached --quiet
if errorlevel 1 goto :dirty

set "OLDVER=?"
if exist ".venv\Scripts\python.exe" for /f "delims=" %%v in ('".venv\Scripts\python.exe" -c "import mst;print(mst.__version__)" 2^>nul') do set "OLDVER=%%v"

echo [MuSheefacT] git pull --ff-only ...
git pull --ff-only
if errorlevel 1 (
  echo [MuSheefacT] git pull failed. If it says "not possible to fast-forward", your local branch has its own
  echo              commits: resolve that yourself, then run update.bat again. Nothing else was changed.
  goto :err
)

if not exist ".venv\Scripts\python.exe" (
  echo [MuSheefacT] creating .venv ...
  python -m venv .venv
  if errorlevel 1 goto :err
)
echo [MuSheefacT] installing packages ...
".venv\Scripts\python.exe" -m pip install -q -r requirements.txt
if errorlevel 1 goto :err
".venv\Scripts\python.exe" -m pip install -q -e .
if errorlevel 1 goto :err

echo [MuSheefacT] adjusting your data to the new version (mst migrate) ...
".venv\Scripts\python.exe" -m mst migrate
if errorlevel 1 (
  echo [MuSheefacT] the data adjuster reported a problem; your data was restored from the backup shown above.
  goto :err
)

set "NEWVER=?"
for /f "delims=" %%v in ('".venv\Scripts\python.exe" -c "import mst;print(mst.__version__)" 2^>nul') do set "NEWVER=%%v"
echo.
echo [MuSheefacT] update finished: %OLDVER% -^> %NEWVER%
echo              start the app with run.bat
endlocal
exit /b 0

:dirty
echo [MuSheefacT] Not updating: tracked files in this folder have local changes:
git status --short --untracked-files=no
echo              Commit them, or undo them (git checkout -- FILE), then run update.bat again.
echo              (config.local.json and your library are not affected by this check.)
goto :err

:err
echo [MuSheefacT] update stopped.
pause
exit /b 1
