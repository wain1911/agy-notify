import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROBE_PATH = path.resolve(__dirname, '..', 'src', 'daemon', 'renderer-probe.js');

function createProbeHarness({
  buttons = [],
  nodesBySelector = {},
  Notification = undefined,
  Audio = undefined,
  URL = undefined,
  fetchImpl = undefined,
  freezeNativeNotifications = false,
  nativeSendImpl = undefined,
  omitNativeSend = false
} = {}) {
  const bridgeCalls = [];
  const fetchCalls = [];
  const nativeCalls = [];
  const windowListeners = new Map();
  const docListeners = new Map();
  let observerCallback = null;
  let currentButtons = buttons;

  class MockMutationObserver {
    constructor(cb) {
      observerCallback = cb;
    }
    observe() {}
    disconnect() {}
  }

  const document = {
    title: 'Demo Session - Antigravity',
    visibilityState: 'hidden',
    body: {},
    documentElement: {},
    hasFocus: () => false,
    querySelector: (sel) => {
      if (sel === 'title') return null;
      return nodesBySelector[sel] || null;
    },
    querySelectorAll: (sel) => {
      if (sel === 'button, [role="button"]' || sel === 'button') {
        return currentButtons;
      }
      return [];
    },
    addEventListener: (ev, fn) => {
      docListeners.set(ev, fn);
    },
    removeEventListener: (ev) => {
      docListeners.delete(ev);
    }
  };

  const fetchFn = async (...args) => {
    fetchCalls.push(args);
    if (fetchImpl) return fetchImpl(...args);
    return { ok: true, blob: async () => ({ size: 100 }) };
  };

  const nativeNotifications = omitNativeSend
    ? {}
    : {
        send: async (opts) => {
          nativeCalls.push(opts);
          if (nativeSendImpl) return nativeSendImpl(opts);
        }
      };
  if (freezeNativeNotifications) {
    Object.freeze(nativeNotifications);
  }

  const window = {
    nativeNotifications,
    fetch: fetchFn,
    __agyNotifyBridgeSend: (payload) => {
      bridgeCalls.push(JSON.parse(payload));
    },
    focus: () => {},
    addEventListener: (ev, fn) => {
      windowListeners.set(ev, fn);
    },
    removeEventListener: (ev) => {
      windowListeners.delete(ev);
    }
  };

  const timers = [];
  const context = {
    window,
    document,
    location: {
      pathname: '/session/11111111-2222-3333-4444-555555555555',
      search: '',
      hash: '',
      href: 'https://127.0.0.1:1234/session/11111111-2222-3333-4444-555555555555'
    },
    MutationObserver: MockMutationObserver,
    getComputedStyle: (el) => el._style || { display: 'flex', visibility: 'visible', opacity: '1' },
    ...(Notification ? { Notification } : {}),
    ...(Audio ? { Audio } : {}),
    ...(URL ? { URL } : {}),
    ...(typeof Response === 'function' ? { Response } : {}),
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    fetch: fetchFn,
    setTimeout: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimeout: () => {}
  };

  const source = fs.readFileSync(PROBE_PATH, 'utf8');
  vm.runInNewContext(source, context);
  window.__agyNotifyProbe.configure({
    bridgeUrl: 'http://127.0.0.1:50000',
    bridgeToken: 'tok',
    config: {
      enabled: true,
      local: {
        enabled: true,
        dismissOnFocus: true,
        autoDismissMode: 'both',
        autoDismissSeconds: 10,
        titleBadge: true,
        suppressBuiltinDuplicates: true
      }
    }
  });

  return {
    window,
    document,
    bridgeCalls,
    fetchCalls,
    nativeCalls,
    setButtons(next) {
      currentButtons = next;
    },
    triggerScan() {
      observerCallback?.();
      const fn = timers.pop();
      if (fn) fn();
    },
    triggerFocus() {
      const fn = windowListeners.get('focus');
      if (fn) fn();
    }
  };
}

function makeButton({ text, offsetParent = null, rect = { width: 80, height: 28 }, parentElement = null } = {}) {
  return {
    textContent: text,
    offsetParent,
    parentElement,
    getBoundingClientRect: () => rect
  };
}

test('renderer-probe detects fixed-position Always Allow via CDP binding without fetch', () => {
  const container = {
    parentElement: null,
    querySelectorAll: (sel) => {
      if (sel.includes('code')) {
        return [{ textContent: 'npm run build' }];
      }
      return container._buttons || [];
    }
  };
  const btn = makeButton({ text: 'Always Allow', offsetParent: null, parentElement: container });
  container._buttons = [btn];

  const harness = createProbeHarness({ buttons: [btn] });
  harness.triggerScan();

  assert.equal(harness.fetchCalls.length, 0);
  assert.equal(harness.bridgeCalls.length, 1);
  assert.equal(harness.bridgeCalls[0].route, '/event');
  assert.equal(harness.bridgeCalls[0].body.category, 'needs_you');
  assert.equal(harness.bridgeCalls[0].body.subtype, 'approval');
  assert.equal(harness.bridgeCalls[0].body.conversationId, '11111111-2222-3333-4444-555555555555');
  assert.equal(harness.bridgeCalls[0].body.summary, 'npm run build');

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe ignores standalone Run button without reject sibling, triggers when paired with Reject', () => {
  const loneParent = {
    parentElement: null,
    querySelectorAll: () => []
  };
  const loneRun = makeButton({ text: 'Run', parentElement: loneParent });
  loneParent.querySelectorAll = (sel) => (sel.includes('button') ? [loneRun] : []);

  const harness = createProbeHarness({ buttons: [loneRun] });
  harness.triggerScan();
  assert.equal(harness.bridgeCalls.length, 0);

  const card = {
    parentElement: null,
    querySelectorAll: () => []
  };
  const pairedRun = makeButton({ text: 'Run', parentElement: card });
  const rejectBtn = makeButton({ text: 'Reject', parentElement: card });
  card.querySelectorAll = (sel) => {
    if (sel.includes('code')) return [{ textContent: 'git status' }];
    return [pairedRun, rejectBtn];
  };

  harness.setButtons([pairedRun, rejectBtn]);
  harness.triggerScan();

  assert.equal(harness.bridgeCalls.length, 1);
  assert.equal(harness.bridgeCalls[0].route, '/event');
  assert.equal(harness.bridgeCalls[0].body.subtype, 'approval');
  assert.equal(harness.bridgeCalls[0].body.summary, 'git status');

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe posts /dismiss via CDP binding on window focus', () => {
  const harness = createProbeHarness();
  harness.triggerFocus();

  assert.equal(harness.fetchCalls.length, 0);
  assert.equal(harness.bridgeCalls.length, 1);
  assert.equal(harness.bridgeCalls[0].route, '/dismiss');
  assert.equal(harness.bridgeCalls[0].body.reason, 'window_focus');

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe plays Antigravity MP3 and mutes OS Notification for reply_finished and needs_you', async () => {
  const createdNotifs = [];
  const playedAudio = [];
  const revokedUrls = [];

  class MockNotification {
    static permission = 'granted';
    constructor(title, opts) {
      createdNotifs.push({ title, opts });
    }
    close() {}
  }

  class MockAudio {
    constructor(src) {
      this.src = src;
      this.volume = 1;
      this.listeners = {};
    }
    addEventListener(ev, fn) {
      this.listeners[ev] = fn;
    }
    async play() {
      playedAudio.push({ src: this.src, volume: this.volume });
      this.listeners.ended?.();
    }
  }

  let seq = 0;
  const harness = createProbeHarness({
    Notification: MockNotification,
    Audio: MockAudio,
    URL: {
      createObjectURL: (blob) => `blob:mock-${++seq}-${blob.tag}`,
      revokeObjectURL: (u) => revokedUrls.push(u)
    },
    fetchImpl: async (url) => ({
      ok: true,
      blob: async () => ({ tag: url })
    })
  });

  const r1 = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Test',
    body: 'Done',
    silent: false,
    conversationId: 'conv-1',
    category: 'reply_finished'
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.transport, 'electron_native');
  assert.equal(r1.sound, 'antigravity_audio');
  assert.equal(r1.soundFile, '/antigravityCascadeDone.mp3');
  assert.equal(harness.nativeCalls[0].silent, true);
  assert.equal(harness.nativeCalls[0].payload.cascadeId, 'conv-1');
  assert.equal(createdNotifs.length, 0);
  assert.equal(harness.fetchCalls[0][0], '/antigravityCascadeDone.mp3');
  assert.equal(playedAudio.length, 1);
  assert.equal(revokedUrls.length, 1);

  const r2 = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Approval',
    body: 'Run?',
    silent: false,
    category: 'needs_you'
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.transport, 'electron_native');
  assert.equal(r2.sound, 'antigravity_audio');
  assert.equal(r2.soundFile, '/antigravityActionRequired.mp3');
  assert.equal(harness.nativeCalls[1].silent, true);
  assert.equal(harness.fetchCalls[1][0], '/antigravityActionRequired.mp3');

  const r3 = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Muted',
    body: 'Quiet',
    silent: true,
    category: 'reply_finished'
  });
  assert.equal(r3.ok, true);
  assert.equal(r3.transport, 'electron_native');
  assert.equal(r3.sound, 'muted');
  assert.equal(harness.nativeCalls[2].silent, true);
  assert.equal(playedAudio.length, 2);

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe falls back to OS sound when Antigravity audio playback fails', async () => {
  class MockNotification {
    static permission = 'granted';
    close() {}
  }

  class FailingAudio {
    async play() {
      throw new Error('NotAllowedError');
    }
  }

  const harness = createProbeHarness({
    Notification: MockNotification,
    Audio: FailingAudio,
    URL: {
      createObjectURL: () => 'blob:mock-fail',
      revokeObjectURL: () => {}
    }
  });

  const res = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Fallback',
    body: 'Ding',
    silent: false,
    category: 'reply_finished'
  });
  assert.equal(res.ok, true);
  assert.equal(res.transport, 'electron_native');
  assert.equal(res.sound, 'os_default');
  assert.equal(harness.nativeCalls[0].silent, false);

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe suppresses Antigravity built-in duplicate fetch sounds and enforces 2s cooldown', async () => {
  const playedAudio = [];

  class MockAudio {
    constructor(src) {
      this.src = src;
      this.volume = 1;
      this.listeners = {};
    }
    addEventListener(ev, fn) {
      this.listeners[ev] = fn;
    }
    pause() {}
    async play() {
      playedAudio.push(this.src);
    }
  }

  const harness = createProbeHarness({
    Audio: MockAudio,
    URL: {
      createObjectURL: (blob) => `blob:mock-${blob.tag}`,
      revokeObjectURL: () => {}
    },
    fetchImpl: async (url) => ({
      ok: true,
      blob: async () => ({ tag: url })
    }),
    freezeNativeNotifications: true
  });

  // Built-in Antigravity chime fetches are suppressed when suppressBuiltinDuplicates is true
  const blockedDone = await harness.window.fetch('/antigravityCascadeDone.mp3');
  const blockedReq = await harness.window.fetch('https://127.0.0.1:63724/antigravityActionRequired.mp3');
  assert.equal(blockedDone.ok, false);
  assert.equal(blockedDone.status, 409);
  assert.equal(blockedReq.ok, false);
  assert.equal(blockedReq.status, 409);
  assert.equal(harness.fetchCalls.length, 0);

  // Unrelated audio requests (e.g., voice previews) pass through
  const voiceRes = await harness.window.fetch('/voices/preview.mp3');
  assert.equal(voiceRes.ok, true);
  assert.equal(harness.fetchCalls.length, 1);

  // Our own showNotification still plays via origFetch and deduplicates identical sound within 2000ms
  const s1 = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Done 1',
    body: 'First',
    silent: false,
    category: 'reply_finished'
  });
  const s2 = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Done 2',
    body: 'Second',
    silent: false,
    category: 'reply_finished'
  });
  assert.equal(s1.sound, 'antigravity_audio');
  assert.equal(s2.sound, 'antigravity_audio');
  assert.equal(playedAudio.length, 1);
  assert.equal(harness.nativeCalls[0].silent, true);
  assert.equal(harness.nativeCalls[1].silent, true);

  // When suppressBuiltinDuplicates is disabled, built-in fetch passes through
  harness.window.__agyNotifyProbe.configure({
    config: {
      enabled: true,
      local: { enabled: true, suppressBuiltinDuplicates: false }
    }
  });
  const allowedDone = await harness.window.fetch('/antigravityCascadeDone.mp3');
  assert.equal(allowedDone.ok, true);

  harness.window.__agyNotifyProbeCleanup();
  assert.equal(Boolean(harness.window.__agyNotifyFetchWrapped), false);
});

test('renderer-probe defers popup cleanly on skipPopup and falls back to Web Notification when requested', async () => {
  const createdNotifs = [];
  const playedAudio = [];

  class MockNotification {
    static permission = 'granted';
    constructor(title, opts) {
      createdNotifs.push({ title, opts });
    }
    close() {}
  }

  class MockAudio {
    constructor(src) {
      this.src = src;
    }
    addEventListener() {}
    async play() {
      playedAudio.push(this.src);
    }
  }

  const harness = createProbeHarness({
    Notification: MockNotification,
    Audio: MockAudio,
    URL: {
      createObjectURL: (blob) => `blob:${blob.tag}`,
      revokeObjectURL: () => {}
    },
    fetchImpl: async (url) => ({
      ok: true,
      blob: async () => ({ tag: url })
    })
  });

  const deferred = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Done',
    body: 'Deferred',
    silent: false,
    skipPopup: true,
    titlePrefix: '完成·',
    category: 'reply_finished'
  });
  assert.equal(deferred.ok, true);
  assert.equal(deferred.transport, 'builtin_deferred');
  assert.equal(deferred.sound, 'antigravity_audio');
  assert.equal(harness.nativeCalls.length, 0);
  assert.equal(createdNotifs.length, 0);
  assert.equal(playedAudio.length, 1);
  assert.equal(harness.document.title.startsWith('完成·'), true);

  const webFallback = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Web',
    body: 'Fallback',
    silent: true,
    preferWebNotification: true,
    category: 'error'
  });
  assert.equal(webFallback.ok, true);
  assert.equal(webFallback.transport, 'web_notification');
  assert.equal(createdNotifs.length, 1);
  assert.equal(harness.nativeCalls.length, 0);

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe clickApprovalAction clicks Allow Once (not Always Allow) or Reject and focusChatInput focuses input', () => {
  const clicked = [];
  let inputFocused = false;

  const card = { parentElement: null, querySelectorAll: () => [] };
  const alwaysBtn = {
    textContent: 'Always Allow',
    offsetParent: {},
    parentElement: card,
    getBoundingClientRect: () => ({ width: 100, height: 28 }),
    click: () => clicked.push('Always Allow')
  };
  const allowOnceBtn = {
    textContent: 'Allow Once',
    offsetParent: {},
    parentElement: card,
    getBoundingClientRect: () => ({ width: 90, height: 28 }),
    click: () => clicked.push('Allow Once')
  };
  const rejectBtn = {
    textContent: 'Reject',
    offsetParent: {},
    parentElement: card,
    getBoundingClientRect: () => ({ width: 70, height: 28 }),
    click: () => clicked.push('Reject')
  };
  card.querySelectorAll = (sel) => {
    if (sel.includes('code')) return [{ textContent: 'npm test' }];
    return [alwaysBtn, allowOnceBtn, rejectBtn];
  };

  const chatInput = {
    tagName: 'DIV',
    isContentEditable: true,
    offsetParent: {},
    getBoundingClientRect: () => ({ width: 400, height: 40 }),
    focus: () => {
      inputFocused = true;
    }
  };

  const harness = createProbeHarness({ buttons: [alwaysBtn, allowOnceBtn, rejectBtn] });
  const origQSA = harness.document.querySelectorAll;
  harness.document.querySelectorAll = (sel) => {
    if (sel.includes('Message input')) return [chatInput];
    return origQSA(sel);
  };

  const allowRes = harness.window.__agyNotifyProbe.clickApprovalAction({
    decision: 'allow_once',
    expectedSummary: 'npm test'
  });
  assert.equal(allowRes.ok, true);
  assert.equal(allowRes.clickedText, 'Allow Once');
  assert.deepEqual(clicked, ['Allow Once']);

  const rejectRes = harness.window.__agyNotifyProbe.clickApprovalAction({ decision: 'reject' });
  assert.equal(rejectRes.ok, true);
  assert.equal(rejectRes.clickedText, 'Reject');
  assert.deepEqual(clicked, ['Allow Once', 'Reject']);

  const inputRes = harness.window.__agyNotifyProbe.focusChatInput();
  assert.equal(inputRes.ok, true);
  assert.equal(inputFocused, true);

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe protects foreground notification from immediate focus-jitter dismiss and caches fetched MP3', async () => {
  const harness = createProbeHarness({
    Audio: class MockAudio {
      addEventListener() {}
      async play() {}
    },
    URL: {
      createObjectURL: () => 'blob:mock-cache',
      revokeObjectURL: () => {}
    },
    fetchImpl: async () => ({
      ok: true,
      blob: async () => ({
        arrayBuffer: async () => new Uint8Array([73, 68, 51, 1, 2, 3]).buffer
      })
    })
  });

  harness.window.__agyNotifyProbe.configure({
    config: {
      enabled: true,
      local: {
        enabled: true,
        quietPolicy: 'always',
        dismissOnFocus: true,
        suppressBuiltinDuplicates: true
      }
    }
  });

  await harness.window.__agyNotifyProbe.showNotification({
    title: 'FG Alert',
    body: 'Hello',
    silent: false,
    skipPopup: true,
    shownWhileFocused: true,
    category: 'reply_finished'
  });

  // Allow microtask for blob.arrayBuffer().then(...) to post /cache-sound
  await new Promise((r) => setTimeout(r, 10));

  const cacheCall = harness.bridgeCalls.find((c) => c.route === '/cache-sound');
  assert.ok(cacheCall, 'expected /cache-sound bridge call');
  assert.equal(cacheCall.body.soundFile, '/antigravityCascadeDone.mp3');
  assert.ok(cacheCall.body.base64.length > 0);

  // Triggering focus within the foreground grace window must NOT emit /dismiss
  const beforeCalls = harness.bridgeCalls.length;
  harness.triggerFocus();
  assert.equal(harness.bridgeCalls.length, beforeCalls);

  harness.window.__agyNotifyProbeCleanup();
});
