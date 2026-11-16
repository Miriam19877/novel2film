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
node verify.js
echo.
echo --------------------------------------------------
echo  Output saved to data\verify-output.txt
echo  Next: close the server window, run start.bat again,
echo  then double-click verify-restart.bat
echo --------------------------------------------------
pause >nul
