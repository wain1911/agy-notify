import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveConfig } from '../src/shared/config.mjs';
import { createBridgeServer } from '../src/daemon/cdp-bridge.mjs';

test('createBridgeServer handles /health, auth, /event, /dismiss, and /test-local', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-bridge-'));
  const sentOs = [];
  let dismissedCount = 0;
  let focusedCount = 0;

  saveConfig({ language: 'en', local: { quietPolicy: 'always' } }, tmpDir);

  const { server, token, handleFocus } = createBridgeServer({
    dataDir: tmpDir,
    token: 'test-token-123',
    osNotifiers: {
      send: async (opts) => {
        sentOs.push(opts);
        return { ok: true };
      },
      dismiss: async () => {
        dismissedCount += 1;
        return { ok: true };
      },
      getForeground: () => ({ isFocused: false, processName: '' }),
      focusWindow: async () => {
        focusedCount += 1;
        return { ok: true };
      }
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'hooks-fallback');

    const unauth = await fetch(`${base}/event`, { method: 'POST', body: '{}' });
    assert.equal(unauth.status, 401);

    const evRes = await fetch(`${base}/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-notify-token': token
      },
      body: JSON.stringify({
        category: 'needs_you',
        subtype: 'question',
        conversationId: 'conv-abc',
        conversationTitle: 'Demo',
        summary: 'Confirm migration?'
      })
    }).then((r) => r.json());

    assert.equal(evRes.ok, true);
    assert.equal(evRes.shouldNotifyLocal, true);
    assert.equal(sentOs.length, 1);
    assert.equal(sentOs[0].silent, false);

    await fetch(`${base}/test-local`, {
      method: 'POST',
      headers: { 'x-agy-notify-token': token }
    });
    assert.equal(sentOs.length, 2);

    await fetch(`${base}/dismiss`, {
      method: 'POST',
      headers: { 'x-agy-notify-token': token }
    });
    assert.equal(dismissedCount, 1);

    const optAllowed = await fetch(`${base}/event`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://127.0.0.1:43210' }
    });
    assert.equal(optAllowed.status, 204);
    assert.equal(optAllowed.headers.get('access-control-allow-origin'), 'https://127.0.0.1:43210');
    assert.equal(optAllowed.headers.get('access-control-allow-private-network'), 'true');
    assert.match(optAllowed.headers.get('access-control-allow-headers') || '', /x-agy-notify-token/i);

    const optDenied = await fetch(`${base}/event`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' }
    });
    assert.equal(optDenied.status, 403);
    assert.equal(optDenied.headers.get('access-control-allow-origin'), null);

    await handleFocus({});
    assert.equal(focusedCount, 1);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
