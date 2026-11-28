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

test('createBridgeServer handles interactive Win32 toast show, nonce-guarded approve, inline reply, and focus', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-interactive-'));
  saveConfig({ language: 'zh-CN', local: { quietPolicy: 'always', autoDismissSeconds: 10 } }, tmpDir);

  const shownToasts = [];
  const dismissedToasts = [];
  const logEntries = [];
  let toastFocusCount = 0;
  const cdpEvals = [];
  const cdpCommands = [];
  let activeConv = 'conv-other';

  const fakeSession = {
    client: {
      closed: false,
      evaluate: async (expr) => {
        cdpEvals.push(expr);
        if (expr.includes('getWindowState')) {
          return { isFocused: false, visibilityState: 'hidden', activeConversationId: activeConv };
        }
        if (expr.includes('showNotification')) {
          return { ok: true, transport: 'builtin_deferred', sound: 'antigravity_audio', soundFile: '/antigravityActionRequired.mp3' };
        }
        if (expr.includes('focusConversation')) {
          activeConv = 'conv-target';
          return true;
        }
        if (expr.includes('clickApprovalAction')) {
          return { ok: true, clickedText: 'Allow Once' };
        }
        if (expr.includes('focusChatInput')) {
          return { ok: true, tag: 'DIV' };
        }
        return { ok: true };
      },
      send: async (method, params) => {
        cdpCommands.push({ method, params });
        return {};
      }
    }
  };

  const fakeToastHost = {
    isAvailable: () => true,
    show: async (opts) => {
      shownToasts.push(opts);
      return { ok: true };
    },
    dismiss: async (opts) => {
      dismissedToasts.push(opts);
      return { ok: true };
    },
    focus: async () => {
      toastFocusCount += 1;
      return { ok: true };
    }
  };

  const { server, token, handleToastActivated } = createBridgeServer({
    dataDir: tmpDir,
    token: 'tok-interactive',
    getCdpSessions: () => [fakeSession],
    toastHost: fakeToastHost,
    onLog: (entry) => logEntries.push(entry)
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${base}/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-notify-token': token
      },
      body: JSON.stringify({
        category: 'needs_you',
        subtype: 'approval',
        conversationId: 'conv-target',
        conversationTitle: 'Demo',
        summary: 'npm run build'
      })
    }).then((r) => r.json());

    assert.equal(res.ok, true);
    assert.equal(res.localResult.transport, 'win32_interactive');
    assert.equal(res.localResult.sound, 'antigravity_audio');
    assert.equal(shownToasts.length, 1);

    const xml = shownToasts[0].xml;
    assert.ok(xml.includes('<input id="reply"'));
    assert.ok(xml.includes('允许一次'));
    assert.ok(xml.includes('拒绝'));
    assert.ok(xml.includes('<audio silent="true"/>'));
    assert.equal(shownToasts[0].expireSeconds, 10);

    const nonceMatch = xml.match(/nonce=([a-f0-9]+)/);
    assert.ok(nonceMatch);
    const nonce = nonceMatch[1];

    // Approve once succeeds and consumes nonce
    const approveRes = await handleToastActivated({
      tag: shownToasts[0].tag,
      params: new URLSearchParams(`action=approve&decision=allow_once&conv=conv-target&nonce=${nonce}`)
    });
    assert.equal(approveRes.ok, true);
    assert.equal(approveRes.clickedText, 'Allow Once');
    assert.ok(cdpEvals.some((e) => e.includes('clickApprovalAction')));

    // Replaying the same nonce is rejected
    const replayRes = await handleToastActivated({
      tag: shownToasts[0].tag,
      params: new URLSearchParams(`action=approve&decision=allow_once&conv=conv-target&nonce=${nonce}`)
    });
    assert.equal(replayRes.ok, false);
    assert.equal(replayRes.error, 'invalid_or_expired_nonce');

    // Second event tests inline reply via Input.insertText + Enter
    await fetch(`${base}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({
        category: 'reply_finished',
        subtype: 'completed',
        conversationId: 'conv-target',
        summary: 'Done'
      })
    });
    const nonce2 = shownToasts[1].xml.match(/nonce=([a-f0-9]+)/)[1];
    const replyRes = await handleToastActivated({
      tag: shownToasts[1].tag,
      params: new URLSearchParams(`action=reply&conv=conv-target&nonce=${nonce2}`),
      userInput: { reply: '继续执行' }
    });
    assert.equal(replyRes.ok, true);
    assert.equal(replyRes.action, 'replied');
    assert.equal(cdpCommands[0].method, 'Input.insertText');
    assert.equal(cdpCommands[0].params.text, '继续执行');
    assert.equal(cdpCommands[1].method, 'Input.dispatchKeyEvent');
    assert.equal(cdpCommands[1].params.key, 'Enter');

    // Focus activation calls toastHost.focus + focusConversation
    const focusRes = await handleToastActivated({
      tag: 't1',
      params: new URLSearchParams('action=focus&conv=conv-target&nonce=ignored')
    });
    assert.equal(focusRes.ok, true);
    assert.equal(toastFocusCount, 1);
    assert.ok(dismissedToasts.length >= 2);

    const codes = new Set(logEntries.map((e) => e.code));
    assert.ok(codes.has('TOAST_SHOWN'));
    assert.ok(codes.has('APPROVE_CLICKED'));
    assert.ok(codes.has('ERR_APPROVE_NONCE'));
    assert.ok(codes.has('REPLY_SENT'));
    assert.ok(codes.has('TOAST_ACTIVATED'));

    // Disabling local.interactiveToast falls back to CDP builtin_deferred without calling toastHost.show
    saveConfig(
      { language: 'zh-CN', local: { quietPolicy: 'always', interactiveToast: false, autoDismissSeconds: 10 } },
      tmpDir
    );
    const prevToastCount = shownToasts.length;
    const fallbackRes = await fetch(`${base}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({
        category: 'reply_finished',
        subtype: 'completed',
        conversationId: 'conv-other-2',
        summary: 'Fallback check'
      })
    }).then((r) => r.json());
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.localResult.transport, 'cdp:builtin_deferred');
    assert.equal(shownToasts.length, prevToastCount);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
