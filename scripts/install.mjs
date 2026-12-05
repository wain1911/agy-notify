#!/usr/bin/env node
/**
 * Install agy-notify plugin to ~/.gemini/config/plugins/agy-notify
 * and register/start the background CDP bridge daemon.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync, spawn, spawnSync } from 'node:child_process';
import {
  resolveDataDir,
  resolvePidFilePath,
  resolvePluginInstallDir
} from '../src/shared/paths.mjs';
import { loadConfig, saveConfig } from '../src/shared/config.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_PLUGIN = path.join(ROOT, 'dist', 'plugin');

function syncDirInPlace(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  const srcEntries = fs.readdirSync(src, { withFileTypes: true });
  const expected = new Set(srcEntries.map((e) => e.name));

  for (const entry of srcEntries) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      syncDirInPlace(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }

  for (const entry of fs.readdirSync(dst, { withFileTypes: true })) {
    if (!expected.has(entry.name)) {
      try {
        fs.rmSync(path.join(dst, entry.name), { recursive: true, force: true });
      } catch {
        // Ignore locked stale entries on Windows
      }
    }
  }
}

function stopExistingDaemon(dataDir, pluginDir = '') {
  const pidFile = resolvePidFilePath(dataDir);
  try {
    if (fs.existsSync(pidFile)) {
      const oldPid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
      if (Number.isInteger(oldPid) && oldPid > 0 && oldPid !== process.pid) {
        let shouldKill = true;
        if (process.platform === 'win32') {
          const probe = spawnSync(
            'powershell.exe',
            ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId = ${oldPid}").CommandLine`],
            { encoding: 'utf8', windowsHide: true, timeout: 4000 }
          );
          shouldKill = String(probe.stdout || '').includes('cdp-bridge');
        }
        if (shouldKill) {
          process.kill(oldPid, 'SIGTERM');
          const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
          for (let i = 0; i < 15; i++) {
            try {
              process.kill(oldPid, 0);
              Atomics.wait(sleepBuf, 0, 0, 100);
            } catch {
              break;
            }
          }
        }
      }
    }
  } catch {
    // Ignore stop errors
  }

  if (process.platform === 'win32' && pluginDir) {
    try {
      const safeDir = pluginDir.replace(/'/g, "''");
      spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Get-CimInstance Win32_Process -Filter "Name = 'win32-toast-host.exe'" | Where-Object { $_.ExecutablePath -like '${safeDir}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 4000 }
      );
    } catch {
      // Ignore stray toast host stop error
    }
  }
}

function registerAutostartAndStart(daemonPath, dataDir) {
  if (process.platform === 'win32') {
    const vbsPath = path.join(dataDir, 'AgyNotifyCdpBridge.vbs');
    const cmd = `""${process.execPath}"" ""${daemonPath}""`;
    const vbsBody = `\uFEFFSet WshShell = CreateObject("WScript.Shell")\r\nWshShell.Run "${cmd}", 0, False\r\n`;
    fs.writeFileSync(vbsPath, vbsBody, 'utf16le');

    const safeVbs = vbsPath.replace(/'/g, "''");
    const taskName = 'AgyNotifyCdpBridge';
    const psRegister = `
$ErrorActionPreference = 'Stop'
$vbs = '${safeVbs}'
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('//B //NoLogo "' + $vbs + '"')
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName '${taskName}' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName '${taskName}'
`;
    const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', psRegister], {
      encoding: 'utf8',
      windowsHide: true
    });
    if (res.status === 0) {
      return { method: 'scheduled-task', ok: true };
    }
    // Fallback to HKCU Run + detached spawn
    spawnSync(
      'reg',
      [
        'add',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
        '/v',
        taskName,
        '/t',
        'REG_SZ',
        '/d',
        `wscript.exe //B //NoLogo "${vbsPath}"`,
        '/f'
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    const child = spawn(process.execPath, [daemonPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
    return { method: 'hkcu-run', ok: true, warning: String(res.stderr || '').trim() };
  }

  if (process.platform === 'darwin') {
    const uid = process.getuid ? process.getuid() : 501;
    const label = 'com.antigravity.agynotify';
    const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
    fs.mkdirSync(path.dirname(plistPath), { recursive: true });
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${process.execPath}</string>
    <string>${daemonPath}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
`;
    fs.writeFileSync(plistPath, plist, 'utf8');
    execSync(`launchctl bootout gui/${uid}/${label} 2>/dev/null || true`);
    execSync(`launchctl bootstrap gui/${uid} "${plistPath}" 2>/dev/null || launchctl load -w "${plistPath}" 2>/dev/null || true`);
    execSync(`launchctl kickstart -k gui/${uid}/${label} 2>/dev/null || true`);
    return { method: 'launchd', ok: true };
  }

  const unitDir = path.join(os.homedir(), '.config', 'systemd', 'user');
  fs.mkdirSync(unitDir, { recursive: true });
  const unitPath = path.join(unitDir, 'agy-notify-bridge.service');
  fs.writeFileSync(
    unitPath,
    `[Unit]
Description=Antigravity Notify Me CDP Bridge
After=default.target

[Service]
ExecStart="${process.execPath}" "${daemonPath}"
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
`,
    'utf8'
  );
  execSync('systemctl --user daemon-reload && systemctl --user enable --now agy-notify-bridge.service 2>/dev/null || true');
  return { method: 'systemd-user', ok: true };
}

async function main() {
  const major = Number.parseInt(process.versions.node.split('.')[0], 10);
  if (major < 22) {
    throw new Error(`Node.js >= 22 required (current: ${process.version})`);
  }

  if (process.argv.includes('--rebuild') || !fs.existsSync(path.join(DIST_PLUGIN, 'plugin.json'))) {
    const buildRes = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs')], {
      stdio: 'inherit',
      windowsHide: true
    });
    if (buildRes.status !== 0) {
      throw new Error('Build failed');
    }
  }

  const dataDir = resolveDataDir();
  const pluginDir = resolvePluginInstallDir();
  fs.mkdirSync(dataDir, { recursive: true });

  // Ensure default config exists on disk without clobbering existing user choices
  const existingCfg = loadConfig(dataDir);
  saveConfig(existingCfg, dataDir);

  stopExistingDaemon(dataDir, pluginDir);
  syncDirInPlace(DIST_PLUGIN, pluginDir);

  const daemonPath = path.join(pluginDir, 'daemon', 'cdp-bridge.mjs');
  const autostart = registerAutostartAndStart(daemonPath, dataDir);

  let audioCheck = null;
  try {
    const deadline = Date.now() + 3500;
    const bridgePath = path.join(dataDir, 'bridge.json');
    while (Date.now() < deadline) {
      if (fs.existsSync(bridgePath)) {
        const bridge = JSON.parse(fs.readFileSync(bridgePath, 'utf8'));
        if (bridge?.port && bridge?.token) {
          const healthRes = await fetch(`http://127.0.0.1:${bridge.port}/health`).catch(() => null);
          if (healthRes?.ok) {
            const fixRes = await fetch(`http://127.0.0.1:${bridge.port}/audio-fix`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-agy-notify-token': bridge.token
              },
              body: JSON.stringify({
                fixNotifications: true,
                unmuteAntigravity: true,
                unmuteSystemSounds: false,
                unmuteMaster: false
              })
            }).catch(() => null);
            if (fixRes?.ok) {
              const fixJson = await fixRes.json();
              audioCheck = fixJson?.status || fixJson;
            }
            break;
          }
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch {
    // Best-effort audio self-check on install
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        pluginDir,
        dataDir,
        autostart,
        ...(audioCheck ? { audioCheck } : {})
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('[install ERROR]', err?.message || err);
  process.exit(1);
});
