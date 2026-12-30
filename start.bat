@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem ===== 1. 找到 node =====
where node >nul 2>nul
if not errorlevel 1 goto :have_node
for /d %%i in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do set "PATH=%%i;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 没有找到 Node.js。
    echo 请先安装 Node.js（https://nodejs.org 下载 LTS 版），或在 WorkBuddy 里运行。
    echo.
    pause
    exit /b 1
)

:have_node
rem ===== 2. 检查关键文件是否齐全 =====
if not exist "server.js" (
    echo [错误] 当前文件夹里找不到 server.js。
    echo 请确保整个项目文件夹完整，start.bat 要和 server.js、public、node_modules 放在一起。
    pause
    exit /b 1
)
if not exist "node_modules" (
    echo [错误] 找不到 node_modules 文件夹，依赖不完整。
    echo 请用压缩包 zip 完整解压，不要只复制单个文件。
    pause
    exit /b 1
)

rem ===== 3. 启动服务（后台），等服务起来再开浏览器 =====
echo 正在启动服务，请稍候...
start "novel2film-server" /min cmd /c "node server.js"

rem 等待最多 15 秒，探测服务是否就绪
set /a tries=0
:wait_loop
timeout /t 1 /nobreak >nul
set /a tries+=1
powershell -NoProfile -Command "try{$r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 2; exit 0}catch{exit 1}" >nul 2>nul
if %errorlevel%==0 goto :ready
if %tries% geq 15 goto :fail
goto :wait_loop

:ready
echo 服务已启动，正在打开浏览器...
start "" http://localhost:3000
echo.
echo ============================================
echo  服务运行中： http://localhost:3000
echo  关闭方法：关掉「novel2film-server」这个窗口，
echo  或在本窗口按 Ctrl+C
echo ============================================
pause
exit /b 0

:fail
echo.
echo [提示] 服务启动后 15 秒内没有响应，可能是端口被占用或启动报错。
echo 请手动运行「node server.js」查看具体报错信息。
echo.
pause
exit /b 1
