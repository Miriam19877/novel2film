@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if not errorlevel 1 goto run
for /d %%i in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do set "PATH=%%i;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] node not found.
  pause
  exit /b 1
)

:run
node tools\precommit-check.js
echo.
echo --------------------------------------------------
echo  PASS=check passed, FAIL=blocked, MANUAL=check by hand.
echo  Green (no FAIL) means safe to commit.
echo --------------------------------------------------
pause >nul
