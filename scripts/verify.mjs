#!/usr/bin/env node
/**
 * Verify installed agy-notify bundle, daemon /health, CDP status, and optional test toast.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadBridgeState } from '../src/shared/config.mjs';
import { resolveDataDir, resolveEventLogPath, resolvePluginInstallDir } from '../src/shared/paths.mjs';

const skipCdp = process.argv.includes('--skip-cdp');
const sendTestToast = process.argv.includes('--test-toast');

async function main() {
  const pluginDir = resolvePluginInstallDir();
  const dataDir = resolveDataDir();

  const requiredFiles = [
    'plugin.json',
    'hooks.json',
    'mcp_config.json',
    path.join('mcp', 'server.mjs'),
    path.join('ui', 'settings.html'),
    path.join('daemon', 'cdp-bridge.mjs'),
    path.join('daemon', 'renderer-probe.js'),
    path.join('hooks', 'dispatch.mjs')
  ];

  const missing = requiredFiles.filter((rel) => !fs.existsSync(path.join(pluginDir, rel)));
  if (missing.length > 0) {
    console.error(JSON.stringify({ ok: false, error: 'Missing installed files', missing }, null, 2));
    process.exit(1);
  }

  let health = null;
  let audioCheck = null;
  const bridge = loadBridgeState(dataDir);
  if (bridge) {
    try {
      const res = await fetch(`http://127.0.0.1:${bridge.port}/health`);
      if (res.ok) health = await res.json();
    } catch {
      health = null;
    }
    if (health?.ok) {
      try {
        const audioRes = await fetch(`http://127.0.0.1:${bridge.port}/audio-check`, {
          headers: { 'x-agy-notify-token': bridge.token }
        });
        if (audioRes.ok) audioCheck = await audioRes.json();
      } catch {
        audioCheck = null;
      }
    }
  }

  let testToastResult = null;
  if (sendTestToast && bridge && health?.ok) {
    try {
      const res = await fetch(`http://127.0.0.1:${bridge.port}/test-local`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-agy-notify-token': bridge.token
        },
        body: '{}'
      });
      testToastResult = await res.json();
    } catch (err) {
      testToastResult = { ok: false, error: err?.message || String(err) };
    }
  }

  const report = {
    ok: Boolean(missing.length === 0 && health?.ok),
    pluginDir,
    dataDir,
    logFile: resolveEventLogPath(dataDir),
    bridgePort: bridge?.port || null,
    health,
    ...(audioCheck ? { audioCheck } : {}),
    cdpNote:
      !skipCdp && health && !health.cdpConnected
        ? 'Daemon healthy in hooks-fallback mode (Antigravity not launched with --remote-debugging-port).'
        : undefined,
    ...(testToastResult ? { testToastResult } : {})
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

main().catch((err) => {
  console.error('[verify ERROR]', err?.message || err);
  process.exit(1);
});
