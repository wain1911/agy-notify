import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { saveConfig } from '../src/shared/config.mjs';
import {
  createBridgeServer,
  isTargetAppPage,
  syncEmbeddedSoundCache
} from '../src/daemon/cdp-bridge.mjs';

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
    assert.equal(shownToasts[0].expireSeconds, 60);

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
    assert.equal(shownToasts[1].expireSeconds, 10);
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

test('createBridgeServer handles /audio-check, /audio-fix, /cache-sound, independent audio fallback, and foreground non-interactive WinRT toast', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-audio-'));
  saveConfig({ language: 'zh-CN', local: { quietPolicy: 'always', interactiveToast: true } }, tmpDir);

  const shownToasts = [];
  const playCalls = [];
  const fixCalls = [];

  const fakeToastHost = {
    isAvailable: () => true,
    show: async (opts) => {
      shownToasts.push(opts);
      return { ok: true };
    },
    dismiss: async () => ({ ok: true }),
    focus: async () => ({ ok: true }),
    checkAudio: async () => ({
      ok: true,
      platform: 'win32',
      supported: true,
      healthy: true,
      independentAudioReady: true,
      issues: [{ code: 'system_sounds_muted', severity: 'advisory', message: 'muted' }]
    }),
    fixAudio: async (opts) => {
      fixCalls.push(opts);
      return {
        ok: true,
        applied: ['notifications_enabled'],
        status: { ok: true, platform: 'win32', supported: true, healthy: true, independentAudioReady: true, issues: [] }
      };
    },
    playSound: async (opts) => {
      playCalls.push(opts);
      return { ok: true, mode: opts.filePath ? 'cached_mp3' : 'synth_wav' };
    }
  };

  let isFocused = true;
  const { server, token } = createBridgeServer({
    dataDir: tmpDir,
    token: 'tok-audio',
    getCdpSessions: () => [],
    toastHost: fakeToastHost,
    osNotifiers: {
      send: async () => ({ ok: true }),
      dismiss: async () => ({ ok: true }),
      getForeground: () => ({ isFocused, processName: isFocused ? 'Antigravity' : '' }),
      focusWindow: async () => ({ ok: true })
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const checkRes = await fetch(`${base}/audio-check`, {
      headers: { 'x-agy-notify-token': token }
    }).then((r) => r.json());
    assert.equal(checkRes.ok, true);
    assert.equal(checkRes.healthy, true);

    const fixRes = await fetch(`${base}/audio-fix`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({ fixNotifications: true, unmuteSystemSounds: false })
    }).then((r) => r.json());
    assert.equal(fixRes.ok, true);
    assert.equal(fixCalls.length, 1);
    assert.equal(fixCalls[0].unmuteSystemSounds, false);

    // Reject disallowed sound paths
    const badCache = await fetch(`${base}/cache-sound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({ soundFile: '/etc/passwd', base64: Buffer.from('abc').toString('base64') })
    });
    assert.equal(badCache.status, 400);

    // Cache allowed MP3 sound
    const okCache = await fetch(`${base}/cache-sound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({
        soundFile: '/antigravityCascadeDone.mp3',
        base64: Buffer.from('ID3-mock-mp3').toString('base64')
      })
    }).then((r) => r.json());
    assert.equal(okCache.ok, true);
    assert.ok(fs.existsSync(okCache.path));

    // When CDP is absent, toastHost.playSound runs on independent track and toast XML stays silent
    const ev1 = await fetch(`${base}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({
        category: 'reply_finished',
        subtype: 'completed',
        conversationId: 'conv-fg-1',
        summary: 'Reply ready'
      })
    }).then((r) => r.json());
    assert.equal(ev1.ok, true);
    assert.equal(ev1.localResult.transport, 'win32_interactive');
    assert.equal(ev1.localResult.sound, 'independent_audio');
    assert.equal(playCalls.length, 1);
    assert.equal(playCalls[0].filePath, okCache.path);
    assert.ok(shownToasts[0].xml.includes('<audio silent="true"/>'));

    // When interactiveToast is false while Antigravity is focused, use clean foreground WinRT toast
    saveConfig({ language: 'zh-CN', local: { quietPolicy: 'always', interactiveToast: false } }, tmpDir);
    const ev2 = await fetch(`${base}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({
        category: 'needs_you',
        subtype: 'question',
        conversationId: 'conv-fg-2',
        summary: 'Foreground question'
      })
    }).then((r) => r.json());
    assert.equal(ev2.ok, true);
    assert.equal(ev2.localResult.transport, 'win32_foreground_toast');
    assert.equal(ev2.localResult.sound, 'independent_audio');
    assert.equal(shownToasts[1].xml.includes('<input'), false);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createBridgeServer enriches title/isSubagent from CDP getConversationMeta and acks async hook requests immediately', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-enrich-'));
  saveConfig(
    {
      language: 'zh-CN',
      events: { ignoreSubagents: true },
      local: { quietPolicy: 'always', interactiveToast: false },
      external: {
        enabled: true,
        respectQuietPolicy: false,
        events: { needsYou: true, replyFinished: true, error: true },
        webhook: { enabled: true, url: 'https://slow.example.test/hook' }
      }
    },
    tmpDir
  );

  const sentOs = [];
  const metaByConv = {
    'conv-main': { title: 'Real Main Conversation', isSubagent: false },
    'conv-sub': { title: 'Child Research Agent', isSubagent: true }
  };

  const fakeSession = {
    client: {
      closed: false,
      evaluate: async (expr) => {
        if (expr.includes('getWindowState')) {
          return { isFocused: false, visibilityState: 'hidden', activeConversationId: '' };
        }
        if (expr.includes('showNotification')) {
          return null;
        }
        const m = expr.match(/getConversationMeta\?\.\("([^"]+)"\)/);
        if (m) {
          return metaByConv[m[1]] || null;
        }
        return { ok: true };
      }
    }
  };

  const { server, token } = createBridgeServer({
    dataDir: tmpDir,
    token: 'tok-enrich',
    getCdpSessions: () => [fakeSession],
    osNotifiers: {
      send: async (opts) => {
        sentOs.push(opts);
        return { ok: true };
      },
      dismiss: async () => ({ ok: true }),
      getForeground: () => ({ isFocused: false, processName: '' }),
      focusWindow: async () => ({ ok: true })
    },
    fetchImpl: async () => {
      await new Promise((r) => setTimeout(r, 400));
      return { ok: true, status: 200, text: async () => 'ok' };
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Subagent event is filtered out once enriched via CDP getConversationMeta
    const subRes = await fetch(`${base}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({
        category: 'reply_finished',
        subtype: 'completed',
        conversationId: 'conv-sub',
        summary: 'Subagent done'
      })
    }).then((r) => r.json());
    assert.equal(subRes.ok, true);
    assert.equal(subRes.reason, 'subagent_ignored');
    assert.equal(sentOs.length, 0);

    // 2. Async hook request returns accepted immediately (< 150ms) despite 400ms webhook
    const t0 = Date.now();
    const asyncRes = await fetch(`${base}/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-notify-token': token,
        'x-agy-notify-async': '1'
      },
      body: JSON.stringify({
        category: 'reply_finished',
        subtype: 'completed',
        conversationId: 'conv-main',
        summary: 'All finished'
      })
    }).then((r) => r.json());
    const elapsed = Date.now() - t0;
    assert.deepEqual(asyncRes, { ok: true, accepted: true });
    assert.ok(elapsed < 200, `Expected fast async ack, got ${elapsed}ms`);

    // Wait for background dispatch to finish and verify enriched title
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(sentOs.length, 1);
    assert.ok(sentOs[0].title.includes('Real Main Conversation'));
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createBridgeServer handles /update-status and /check-updates with deduplicated alerts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-upd-bridge-'));
  const fakePluginDir = path.join(tmpDir, 'plugin');
  fs.mkdirSync(fakePluginDir, { recursive: true });
  fs.writeFileSync(path.join(fakePluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-notify', version: '1.0.3' }));

  saveConfig(
    {
      language: 'en',
      local: { quietPolicy: 'always', interactiveToast: false },
      autoUpdate: { mode: 'notify', checkOnAntigravityUpdate: true }
    },
    tmpDir
  );

  const sentAlerts = [];
  const { server, token } = createBridgeServer({
    dataDir: tmpDir,
    pluginDir: fakePluginDir,
    antigravityInstallDirs: [path.join(tmpDir, 'nonexistent-ag')],
    token: 'tok-upd',
    getCdpSessions: () => [],
    osNotifiers: {
      send: async (opts) => {
        sentAlerts.push(opts);
        return { ok: true };
      },
      dismiss: async () => ({ ok: true }),
      getForeground: () => ({ isFocused: false, processName: '' }),
      focusWindow: async () => ({ ok: true })
    },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v1.0.4',
        body: 'Release 1.0.4',
        assets: [
          {
            name: 'agy-notify.tar.gz',
            browser_download_url: 'https://github.com/wain1911/agy-notify/releases/download/v1.0.4/agy-notify.tar.gz'
          }
        ]
      })
    })
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const initial = await fetch(`${base}/update-status`, {
      headers: { 'x-agy-notify-token': token }
    }).then((r) => r.json());
    assert.equal(initial.ok, true);
    assert.equal(initial.currentVersion, '1.0.3');

    const check1 = await fetch(`${base}/check-updates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({ deep: false })
    }).then((r) => r.json());
    assert.equal(check1.ok, true);
    assert.equal(check1.release.latestVersion, '1.0.4');
    assert.equal(check1.release.updateAvailable, true);
    assert.equal(sentAlerts.length, 1);
    assert.ok(sentAlerts[0].title.includes('1.0.4'));

    // Second check for the same version must NOT spam another toast
    const check2 = await fetch(`${base}/check-updates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({ deep: false })
    }).then((r) => r.json());
    assert.equal(check2.release.latestVersion, '1.0.4');
    assert.equal(sentAlerts.length, 1);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function buildEmbeddedSoundsBinary(entriesMap) {
  const prefixPad = Buffer.from('PE_STUB_PREFIX');
  const localParts = [];
  const cdParts = [];
  let offsetInZip = 0;
  const entries = Object.entries(entriesMap);

  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(8, 10);
    cdHeader.writeUInt32LE(compBuf.length, 20);
    cdHeader.writeUInt32LE(rawBuf.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offsetInZip, 42);

    localParts.push(localHeader, nameBuf, compBuf);
    cdParts.push(cdHeader, nameBuf);
    offsetInZip += localHeader.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offsetInZip, 16);
  return Buffer.concat([prefixPad, ...localParts, cdBuf, eocd]);
}

test('syncEmbeddedSoundCache lazily extracts sounds on fallback notification and surfaces soundMode/soundFallbackReason', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-sync-sounds-'));
  const installDir = path.join(tmpDir, 'antigravity-install');
  const binDir = path.join(installDir, 'resources', 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const binName = process.platform === 'win32' ? 'language_server.exe' : 'language_server';
  const actionBytes = Buffer.from('ID3-fake-action-required');
  const doneBytes = Buffer.from('ID3-fake-cascade-done');
  fs.writeFileSync(
    path.join(binDir, binName),
    buildEmbeddedSoundsBinary({
      'antigravityActionRequired.mp3': actionBytes,
      'antigravityCascadeDone.mp3': doneBytes
    })
  );

  const dataDir = path.join(tmpDir, 'data');
  saveConfig({ language: 'en', local: { quietPolicy: 'always', interactiveToast: true } }, dataDir);

  const playCalls = [];
  const logEntries = [];
  const fakeToastHost = {
    isAvailable: () => true,
    show: async () => ({ ok: true, aumid: 'Antigravity.NotifyMe' }),
    dismiss: async () => ({ ok: true }),
    focus: async () => ({ ok: true }),
    playSound: async (opts) => {
      playCalls.push(opts);
      return { ok: true, mode: 'cached_mp3' };
    }
  };

  const { server, token } = createBridgeServer({
    dataDir,
    antigravityInstallDirs: [installDir],
    autoSyncEmbeddedSounds: true,
    token: 'tok-sync',
    getCdpSessions: () => [],
    toastHost: fakeToastHost,
    onLog: (entry) => logEntries.push(entry),
    osNotifiers: {
      send: async () => ({ ok: true }),
      dismiss: async () => ({ ok: true }),
      getForeground: () => ({ isFocused: true, processName: 'Antigravity' }),
      focusWindow: async () => ({ ok: true })
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const evRes = await fetch(`${base}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agy-notify-token': token },
      body: JSON.stringify({
        category: 'reply_finished',
        subtype: 'completed',
        conversationId: 'conv-sync-1',
        summary: 'Synced sound test'
      })
    }).then((r) => r.json());

    assert.equal(evRes.ok, true);
    assert.equal(evRes.localResult.sound, 'independent_audio');
    assert.equal(evRes.localResult.soundMode, 'cached_mp3');
    assert.equal(playCalls.length, 1);
    assert.ok(playCalls[0].filePath.endsWith('antigravityCascadeDone.mp3'));
    assert.ok(fs.readFileSync(playCalls[0].filePath).equals(doneBytes));

    const toastLog = logEntries.find((e) => e.code === 'TOAST_SHOWN');
    assert.ok(toastLog);
    assert.equal(toastLog.details.soundMode, 'cached_mp3');

    // Second sync with unchanged files should skip rewriting
    const secondSync = await syncEmbeddedSoundCache(dataDir, { installDirs: [installDir], force: false });
    assert.equal(secondSync.ok, true);
    assert.equal(secondSync.skipped, true);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isTargetAppPage accepts HTTP/HTTPS localhost targets and rejects non-app targets', () => {
  assert.equal(
    isTargetAppPage({
      type: 'page',
      title: 'Antigravity',
      url: 'http://127.0.0.1:50479/c/abc-123',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1'
    }),
    true
  );
  assert.equal(
    isTargetAppPage({
      type: 'page',
      title: 'Antigravity',
      url: 'https://localhost:43210/c/abc-123',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/2'
    }),
    true
  );
  assert.equal(
    isTargetAppPage({
      type: 'page',
      title: 'Launchpad',
      url: 'http://127.0.0.1:50479/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/3'
    }),
    false
  );
  assert.equal(
    isTargetAppPage({
      type: 'page',
      title: 'Blank',
      url: 'data:text/html,<html></html>',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/4'
    }),
    false
  );
  assert.equal(
    isTargetAppPage({
      type: 'iframe',
      title: 'Plugin',
      url: 'plugin://agy-market/?token=1',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/5'
    }),
    false
  );
  assert.equal(
    isTargetAppPage({
      type: 'page',
      title: 'External',
      url: 'https://example.com/c/abc',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/6'
    }),
    false
  );
  assert.equal(
    isTargetAppPage({
      type: 'page',
      title: 'No WS',
      url: 'http://127.0.0.1:50479/c/abc-123'
    }),
    false
  );
});
