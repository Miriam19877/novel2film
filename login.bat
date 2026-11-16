@echo off
cd /d "%~dp0"

rem fallback: use the node bundled with WorkBuddy if node is not on PATH
where node >nul 2>nul
if not errorlevel 1 goto run
for /d %%i in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do set "PATH=%%i;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] node not found. Open the WorkBuddy terminal and run: npm run login
  pause
  exit /b 1
)

:run
node login-auto.js
echo.
echo Press any key to close this window.
pause >nul
