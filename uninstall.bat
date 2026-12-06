@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "NO_PAUSE=0"
:parse_args
if "%~1"=="" goto :args_done
if /I "%~1"=="--no-pause" set "NO_PAUSE=1"
shift
goto :parse_args
:args_done

echo ================================================
echo   agy-notify (Notify Me) Uninstall
echo ================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please manually remove %USERPROFILE%\.gemini\config\plugins\agy-notify
  if "!NO_PAUSE!"=="0" pause
  exit /b 1
)

set "PURGE=N"
set /p "PURGE=Also remove config and logs (.gemini\antigravity\agy-notify)? [y/N]: "
if /I "!PURGE!"=="y" (
  node scripts\uninstall.mjs --purge-data
) else (
  node scripts\uninstall.mjs
)
set "EXIT_CODE=!ERRORLEVEL!"

if "!NO_PAUSE!"=="0" pause
exit /b !EXIT_CODE!
