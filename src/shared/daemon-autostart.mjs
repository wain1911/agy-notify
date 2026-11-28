import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadBridgeState } from './config.mjs';
import { resolveDataDir, resolvePidFilePath } from './paths.mjs';

let lastSpawnAt = 0;
const SPAWN_COOLDOWN_MS = 5000;

/**
 * Lazily start the background CDP bridge daemon if it is not already running.
 * Designed for AGY Market / archive installs that skip scripts/install.mjs.
 */
export async function ensureDaemonRunning({
  pluginRoot,
  dataDir,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  now = Date.now()
} = {}) {
  if (process.env.AGY_NOTIFY_NO_AUTOSTART === '1') {
    return { ok: false, skipped: true, reason: 'autostart_disabled' };
  }

  const resolvedDataDir = resolveDataDir(dataDir);
  const bridge = loadBridgeState(resolvedDataDir);
  if (bridge && bridge.port && typeof fetchImpl === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300);
    try {
      const res = await fetchImpl(`http://127.0.0.1:${bridge.port}/health`, {
        signal: controller.signal
      });
      if (res && res.ok) {
        return { ok: true, started: false, alreadyRunning: true };
      }
    } catch {
      // Stale bridge.json; continue to PID / spawn check
    } finally {
      clearTimeout(timer);
    }
  }

  const pidFile = resolvePidFilePath(resolvedDataDir);
  try {
    if (fs.existsSync(pidFile)) {
      const pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
          return { ok: true, started: false, alreadyStarting: true };
        } catch {
          // Stale PID file
        }
      }
    }
  } catch {
    // Ignore PID probe error
  }

  if (!pluginRoot) {
    return { ok: false, started: false, reason: 'missing_plugin_root' };
  }
  const daemonPath = path.resolve(pluginRoot, 'daemon', 'cdp-bridge.mjs');
  if (!fs.existsSync(daemonPath)) {
    return { ok: false, started: false, reason: 'daemon_not_found' };
  }

  if (now - lastSpawnAt < SPAWN_COOLDOWN_MS) {
    return { ok: true, started: false, cooldown: true };
  }
  lastSpawnAt = now;

  try {
    const child = spawnImpl(process.execPath, [daemonPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        ...(dataDir ? { AGY_NOTIFY_DATA_DIR: resolvedDataDir } : {})
      }
    });
    child?.unref?.();
    return { ok: true, started: true, pid: child?.pid || null };
  } catch (err) {
    return { ok: false, started: false, error: err?.message || String(err) };
  }
}

export function resetAutostartCooldownForTest() {
  lastSpawnAt = 0;
}
