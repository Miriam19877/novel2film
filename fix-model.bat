@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem Locate node: prefer PATH, then WorkBuddy bundled node
where node >nul 2>nul
if not errorlevel 1 goto run
for /d %%i in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do set "PATH=%%i;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] node not found. Run manually in WorkBuddy terminal: node tools\pick-model.js
  pause
  exit /b 1
)

:run
echo.
echo ============================================
echo   Detecting available model for this account
echo   Endpoint: www.workbuddy.ai/v2
echo ============================================
echo.
node tools\pick-model.js
echo.
echo Press any key to close this window.
pause >nul
