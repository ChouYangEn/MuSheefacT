@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo [MuSheefecT] creating .venv ...
  python -m venv .venv || goto :err
)
".venv\Scripts\python.exe" -m pip install -q -r requirements.txt || goto :err
".venv\Scripts\python.exe" app.py %*
goto :eof
:err
echo [MuSheefecT] setup failed.
pause
exit /b 1
