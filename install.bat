@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"

set "NO_PAUSE=0"
if /I "%~1"=="--no-pause" set "NO_PAUSE=1"

echo ================================================
echo   agy-notify (Notify Me) 一键安装 / One-Click Install
echo ================================================
echo.

where node >nul 2>&1
if errorlevel 1 goto :need_node

for /f "tokens=1 delims=." %%A in ('node -v') do set "RAW_VER=%%A"
set "NODE_MAJOR=%RAW_VER:v=%"
if %NODE_MAJOR% GEQ 22 goto :node_ok

:need_node
echo [!] 需要 Node.js 22 或更高版本 / Node.js ^>= 22 is required.
where winget >nul 2>&1
if errorlevel 1 (
  echo [!] 未检测到 winget，请访问 https://nodejs.org/ 安装 Node.js LTS 后重试。
  goto :fail
)
set /p "DO_INSTALL=是否立即通过 winget 自动安装 Node.js LTS? [Y/n]: "
if /I "%DO_INSTALL%"=="n" (
  echo 请从 https://nodejs.org/ 下载安装 Node.js 22+ 后重试。
  goto :fail
)
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
if errorlevel 1 goto :fail
echo [!] Node.js 安装完成，请重新打开终端或再次双击 install.bat。
goto :done

:node_ok
for /f "delims=" %%V in ('node -v') do set "NODE_VER=%%V"
echo [OK] Node.js %NODE_VER%

if not exist "dist\plugin\plugin.json" (
  if not exist "node_modules" (
    echo [*] 正在安装依赖 npm install ...
    call npm install
    if errorlevel 1 goto :fail
  )
  echo [*] 正在构建插件 npm run build ...
  call npm run build
  if errorlevel 1 goto :fail
)

echo [*] 正在安装并注册开机自启 ...
node scripts\install.mjs
if errorlevel 1 goto :fail

echo [*] 正在执行健康与声音自检（含本地测试通知）...
node scripts\verify.mjs --test-toast
if errorlevel 1 goto :fail

echo.
echo [SUCCESS] 安装与自检全部通过！请在 Antigravity 侧边栏打开 "Notify Me"。
goto :done

:fail
echo.
echo [ERROR] 安装过程中出现错误，请查看上方日志。
if "%NO_PAUSE%"=="0" pause
exit /b 1

:done
if "%NO_PAUSE%"=="0" pause
exit /b 0
