@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "NO_PAUSE=0"
set "DO_REBUILD=0"
:parse_args
if "%~1"=="" goto :args_done
if /I "%~1"=="--no-pause" set "NO_PAUSE=1"
if /I "%~1"=="--rebuild" set "DO_REBUILD=1"
shift
goto :parse_args
:args_done

echo ================================================
echo   agy-notify (Notify Me) One-Click Install
echo ================================================
echo.

where node >nul 2>&1
if errorlevel 1 goto :need_node

set "NODE_MAJOR="
for /f "tokens=1 delims=." %%A in ('node -v 2^>nul') do set "RAW_VER=%%A"
if defined RAW_VER set "NODE_MAJOR=!RAW_VER:v=!"
if "!NODE_MAJOR!"=="" goto :need_node
for /f "delims=0123456789" %%X in ("!NODE_MAJOR!") do set "NON_NUM=%%X"
if defined NON_NUM goto :need_node
if !NODE_MAJOR! GEQ 22 goto :node_ok

:need_node
echo [!] Node.js 22 or newer is required.
where winget >nul 2>&1
if errorlevel 1 (
  echo [!] winget not found. Please install Node.js LTS from https://nodejs.org/ and retry.
  goto :fail
)
set "DO_INSTALL=Y"
set /p "DO_INSTALL=Install Node.js LTS via winget now? [Y/n]: "
if /I "!DO_INSTALL!"=="n" (
  echo Please install Node.js 22+ from https://nodejs.org/ and retry.
  goto :fail
)
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
if errorlevel 1 goto :fail
echo [!] Node.js installed. Please reopen a terminal or double-click install.bat again.
goto :done

:node_ok
for /f "delims=" %%V in ('node -v 2^>nul') do set "NODE_VER=%%V"
echo [OK] Node.js !NODE_VER!

if "!DO_REBUILD!"=="1" goto :do_build
if not exist "dist\plugin\plugin.json" goto :do_build
goto :after_build

:do_build
if not exist "node_modules" (
  echo [*] Running npm install ...
  call npm install
  if errorlevel 1 goto :fail
)
echo [*] Building plugin bundle (npm run build) ...
call npm run build
if errorlevel 1 goto :fail

:after_build
echo [*] Installing plugin and registering autostart ...
node scripts\install.mjs
if errorlevel 1 goto :fail

echo [*] Running health and audio self-check (with test toast) ...
node scripts\verify.mjs --test-toast
if errorlevel 1 goto :fail

echo.
echo [SUCCESS] Installed and verified! Open "Notify Me" from the Antigravity sidebar.
goto :done

:fail
echo.
echo [ERROR] Installation failed. Please check the output above.
if "!NO_PAUSE!"=="0" pause
exit /b 1

:done
if "!NO_PAUSE!"=="0" pause
exit /b 0
