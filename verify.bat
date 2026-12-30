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
node verify.js local
echo.
echo --------------------------------------------------
echo  Output saved to data\verify-output.txt
echo  （本模式用本地引擎，秒级跑通主路径；若要测真实模型，
echo    请在终端运行 node verify.js 而不带 local 参数）
echo  Next: close the server window, run start.bat again,
echo  then double-click verify-restart.bat
echo --------------------------------------------------
pause >nul
