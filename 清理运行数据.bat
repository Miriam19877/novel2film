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
echo Default: preview only, keep latest 10. Nothing is deleted in preview mode.
echo.
node tools\cleanup.js
echo.
echo To actually delete, run in a terminal:
echo   node tools\cleanup.js --keep 10 --apply
echo (Deleted job IDs will return 404 NO_JOB, as documented.)
pause >nul
