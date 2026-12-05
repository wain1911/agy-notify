$ErrorActionPreference = 'Stop'

$Repo = if ($env:AGY_NOTIFY_REPO) { $env:AGY_NOTIFY_REPO } else { 'wain1911/agy-notify' }
$Tag = if ($env:AGY_NOTIFY_TAG) { $env:AGY_NOTIFY_TAG } else { 'latest' }
$AssetUrl = $env:AGY_NOTIFY_ASSET_URL
$NoTestToast = ($env:AGY_NOTIFY_NO_TEST_TOAST -eq '1')

Write-Host ''
Write-Host '================================================' -ForegroundColor Cyan
Write-Host '  agy-notify (Notify Me) Windows One-Click Setup' -ForegroundColor Cyan
Write-Host '================================================' -ForegroundColor Cyan

function Get-NodeMajor {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { return 0 }
  try {
    $ver = (& node -v 2>$null).Trim()
    if ($ver -match '^v?(\d+)\.') {
      return [int]$Matches[1]
    }
  } catch {}
  return 0
}

function Refresh-UserPath {
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machinePath;$userPath"
}

$nodeMajor = Get-NodeMajor
if ($nodeMajor -lt 22) {
  Write-Host "[!] Node.js >= 22 is required (current: $(if ($nodeMajor -gt 0) { "v$nodeMajor" } else { 'not found' }))." -ForegroundColor Yellow
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    $answer = Read-Host 'Install Node.js LTS automatically via winget? [Y/n]'
    if ([string]::IsNullOrWhiteSpace($answer) -or $answer -match '^[Yy]') {
      Write-Host '[*] Installing OpenJS.NodeJS.LTS via winget...' -ForegroundColor Cyan
      & winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
      Refresh-UserPath
      $nodeMajor = Get-NodeMajor
    }
  }
  if ($nodeMajor -lt 22) {
    Write-Host '[!] Please install Node.js >= 22 from https://nodejs.org/ and re-run this installer.' -ForegroundColor Red
    return
  }
}

$nodeExe = (Get-Command node).Source
Write-Host "[OK] Node.js: $(& $nodeExe -v) ($nodeExe)" -ForegroundColor Green

if (-not $AssetUrl) {
  if ($Tag -eq 'latest') {
    $AssetUrl = "https://github.com/$Repo/releases/latest/download/agy-notify.tar.gz"
  } else {
    $AssetUrl = "https://github.com/$Repo/releases/download/$Tag/agy-notify.tar.gz"
  }
}

$pluginDir = Join-Path $HOME '.gemini\config\plugins\agy-notify'
$dataDir = if ($env:AGY_NOTIFY_DATA_DIR) { $env:AGY_NOTIFY_DATA_DIR } else { Join-Path $HOME '.gemini\antigravity\agy-notify' }
$tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("agy-notify-setup-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$archivePath = Join-Path $tmpRoot 'agy-notify.tar.gz'
$stageDir = Join-Path $tmpRoot 'stage'

New-Item -ItemType Directory -Path $stageDir -Force | Out-Null
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null

try {
  Write-Host "[*] Downloading release package: $AssetUrl" -ForegroundColor Cyan
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri $AssetUrl -OutFile $archivePath -UseBasicParsing

  Write-Host '[*] Extracting package...' -ForegroundColor Cyan
  & tar -xzf $archivePath -C $stageDir
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $stageDir 'plugin.json'))) {
    throw 'Release archive verification failed (plugin.json missing).'
  }

  # Stop running daemon & toast host before updating files
  $pidFile = Join-Path $dataDir 'daemon.pid'
  if (Test-Path $pidFile) {
    $oldPid = 0
    if ([int]::TryParse((Get-Content $pidFile -Raw).Trim(), [ref]$oldPid) -and $oldPid -gt 0) {
      $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $oldPid" -ErrorAction SilentlyContinue
      if ($proc -and $proc.CommandLine -like '*cdp-bridge*') {
        Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 300
      }
    }
  }
  Get-CimInstance Win32_Process -Filter "Name = 'win32-toast-host.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ExecutablePath -like "$pluginDir*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  New-Item -ItemType Directory -Path $pluginDir -Force | Out-Null
  Copy-Item -Path (Join-Path $stageDir '*') -Destination $pluginDir -Recurse -Force

  # Initialize default config if absent (preserve existing user settings)
  $cfgPath = Join-Path $dataDir 'config.json'
  if (-not (Test-Path $cfgPath)) {
    $initScript = "import { loadConfig, saveConfig } from './shared/config.mjs'; saveConfig(loadConfig());"
    Push-Location $pluginDir
    try {
      & $nodeExe --input-type=module -e $initScript | Out-Null
    } finally {
      Pop-Location
    }
  }

  # Register logon Scheduled Task (fallback to HKCU Run)
  $daemonPath = Join-Path $pluginDir 'daemon\cdp-bridge.mjs'
  $vbsPath = Join-Path $dataDir 'AgyNotifyCdpBridge.vbs'
  $vbsCmd = '""' + $nodeExe + '"" ""' + $daemonPath + '""'
  $vbsBody = "Set WshShell = CreateObject(""WScript.Shell"")`r`nWshShell.Run ""$vbsCmd"", 0, False`r`n"
  [System.IO.File]::WriteAllText($vbsPath, $vbsBody, [System.Text.Encoding]::Unicode)

  $taskName = 'AgyNotifyCdpBridge'
  $autostartMethod = 'scheduled-task'
  try {
    $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ("//B //NoLogo `"" + $vbsPath + "`"")
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
  } catch {
    $autostartMethod = 'hkcu-run'
    reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v $taskName /t REG_SZ /d "wscript.exe //B //NoLogo `"$vbsPath`"" /f | Out-Null
    Start-Process -FilePath $nodeExe -ArgumentList "`"$daemonPath`"" -WindowStyle Hidden
  }

  # Wait for daemon /health and run safe audio-fix + audio-check
  $bridgePath = Join-Path $dataDir 'bridge.json'
  $health = $null
  $bridge = $null
  $deadline = (Get-Date).AddSeconds(6)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $bridgePath) {
      try {
        $bridge = Get-Content $bridgePath -Raw | ConvertFrom-Json
        if ($bridge.port) {
          $health = Invoke-RestMethod -Uri "http://127.0.0.1:$($bridge.port)/health" -TimeoutSec 2 -ErrorAction SilentlyContinue
          if ($health.ok) { break }
        }
      } catch {}
    }
    Start-Sleep -Milliseconds 300
  }

  $audioStatus = $null
  if ($health.ok -and $bridge.token) {
    $headers = @{ 'x-agy-notify-token' = $bridge.token; 'Content-Type' = 'application/json' }
    try {
      $fixRes = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($bridge.port)/audio-fix" -Headers $headers -Body '{"fixNotifications":true,"unmuteAntigravity":true,"unmuteSystemSounds":false,"unmuteMaster":false}' -TimeoutSec 4
      $audioStatus = $fixRes.status
    } catch {}

    if (-not $NoTestToast) {
      try {
        Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($bridge.port)/test-local" -Headers $headers -Body '{}' -TimeoutSec 5 | Out-Null
      } catch {}
    }
  }

  $manifest = Get-Content (Join-Path $pluginDir 'plugin.json') -Raw | ConvertFrom-Json
  Write-Host ''
  Write-Host "[SUCCESS] Installed agy-notify v$($manifest.version) -> $pluginDir" -ForegroundColor Green
  Write-Host "  Autostart : $autostartMethod"
  Write-Host "  Daemon    : $(if ($health.ok) { "healthy (port $($bridge.port), mode $($health.mode))" } else { 'starting (lazy autostart active)' })"
  if ($audioStatus) {
    Write-Host "  AudioCheck: healthy=$($audioStatus.healthy), independentAudio=$($audioStatus.independentAudioReady)"
  }
  Write-Host ''
  Write-Host 'Restart or reload Antigravity plugins if needed, then open "Notify Me" from the sidebar.' -ForegroundColor Cyan
} finally {
  Remove-Item -Path $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
}
