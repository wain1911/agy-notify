@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"

set "NO_PAUSE=0"
if /I "%~1"=="--no-pause" set "NO_PAUSE=1"

echo ================================================
echo   agy-notify (Notify Me) 一键卸载 / Uninstall
echo ================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] 未找到 Node.js，请手动删除 %USERPROFILE%\.gemini\config\plugins\agy-notify
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)

set /p "PURGE=是否一并删除配置与日志目录 (.gemini\antigravity\agy-notify)? [y/N]: "
if /I "%PURGE%"=="y" (
  node scripts\uninstall.mjs --purge-data
) else (
  node scripts\uninstall.mjs
)

if "%NO_PAUSE%"=="0" pause
exit /b %ERRORLEVEL%
