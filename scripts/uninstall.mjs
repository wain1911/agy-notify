#!/usr/bin/env node
/**
 * Uninstall agy-notify plugin, stop daemon, and remove autostart registration.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import {
  resolveDataDir,
  resolvePidFilePath,
  resolvePluginInstallDir
} from '../src/shared/paths.mjs';

const purgeData = process.argv.includes('--purge-data');
const dataDir = resolveDataDir();
const pluginDir = resolvePluginInstallDir();
const pidFile = resolvePidFilePath(dataDir);

try {
  if (fs.existsSync(pidFile)) {
    const pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
    if (Number.isInteger(pid) && pid > 0) {
      process.kill(pid, 'SIGTERM');
    }
  }
} catch {}

if (process.platform === 'win32') {
  spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', "Unregister-ScheduledTask -TaskName 'AgyNotifyCdpBridge' -Confirm:$false -ErrorAction SilentlyContinue"],
    { stdio: 'ignore', windowsHide: true }
  );
  spawnSync(
    'reg',
    ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'AgyNotifyCdpBridge', '/f'],
    { stdio: 'ignore', windowsHide: true }
  );
} else if (process.platform === 'darwin') {
  const uid = process.getuid ? process.getuid() : 501;
  const label = 'com.antigravity.agynotify';
  const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
  try {
    execSync(`launchctl bootout gui/${uid}/${label} 2>/dev/null || true`);
  } catch {}
  fs.rmSync(plistPath, { force: true });
} else {
  try {
    execSync('systemctl --user disable --now agy-notify-bridge.service 2>/dev/null || true');
  } catch {}
  fs.rmSync(path.join(os.homedir(), '.config', 'systemd', 'user', 'agy-notify-bridge.service'), {
    force: true
  });
}

fs.rmSync(pluginDir, { recursive: true, force: true });
if (purgeData) {
  fs.rmSync(dataDir, { recursive: true, force: true });
}

console.log(JSON.stringify({ ok: true, removedPlugin: pluginDir, purgedData: purgeData }, null, 2));
