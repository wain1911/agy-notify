import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { saveBridgeState } from '../src/shared/config.mjs';
import {
  ensureDaemonRunning,
  resetAutostartCooldownForTest
} from '../src/shared/daemon-autostart.mjs';

test('ensureDaemonRunning skips when AGY_NOTIFY_NO_AUTOSTART=1', async () => {
  const prev = process.env.AGY_NOTIFY_NO_AUTOSTART;
  process.env.AGY_NOTIFY_NO_AUTOSTART = '1';
  try {
    const res = await ensureDaemonRunning({ pluginRoot: process.cwd() });
    assert.equal(res.skipped, true);
  } finally {
    if (prev === undefined) delete process.env.AGY_NOTIFY_NO_AUTOSTART;
    else process.env.AGY_NOTIFY_NO_AUTOSTART = prev;
  }
});

test('ensureDaemonRunning detects healthy bridge and spawns detached daemon when stopped', async () => {
  const prev = process.env.AGY_NOTIFY_NO_AUTOSTART;
  delete process.env.AGY_NOTIFY_NO_AUTOSTART;
  resetAutostartCooldownForTest();

  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-autostart-'));
  const tmpPlugin = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-plug-'));
  fs.mkdirSync(path.join(tmpPlugin, 'daemon'), { recursive: true });
  fs.writeFileSync(path.join(tmpPlugin, 'daemon', 'cdp-bridge.mjs'), '// stub\n', 'utf8');

  const srv = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();

  const spawned = [];
  const fakeSpawn = (execPath, args, opts) => {
    spawned.push({ execPath, args, opts });
    return { pid: 4242, unref() {} };
  };

  try {
    saveBridgeState({ port, token: 'tok' }, tmpData);
    const aliveRes = await ensureDaemonRunning({
      pluginRoot: tmpPlugin,
      dataDir: tmpData,
      spawnImpl: fakeSpawn
    });
    assert.equal(aliveRes.alreadyRunning, true);
    assert.equal(spawned.length, 0);

    await new Promise((r) => srv.close(r));
    fs.rmSync(path.join(tmpData, 'bridge.json'), { force: true });

    const startRes = await ensureDaemonRunning({
      pluginRoot: tmpPlugin,
      dataDir: tmpData,
      spawnImpl: fakeSpawn
    });
    assert.equal(startRes.ok, true);
    assert.equal(startRes.started, true);
    assert.equal(startRes.pid, 4242);
    assert.equal(spawned.length, 1);
    assert.ok(spawned[0].args[0].endsWith(path.join('daemon', 'cdp-bridge.mjs')));
    assert.equal(spawned[0].opts.detached, true);
    assert.equal(spawned[0].opts.windowsHide, true);
  } finally {
    resetAutostartCooldownForTest();
    if (prev !== undefined) process.env.AGY_NOTIFY_NO_AUTOSTART = prev;
    try {
      srv.close();
    } catch {}
    fs.rmSync(tmpData, { recursive: true, force: true });
    fs.rmSync(tmpPlugin, { recursive: true, force: true });
  }
});
