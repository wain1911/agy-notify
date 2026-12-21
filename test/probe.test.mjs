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
    AbortController: globalThis.AbortController,
    CSS: { escape: (v) => String(v) },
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

test('renderer-probe detects Antigravity 2.38.0 inline-permission-card and clicks scope-1 or deny', () => {
  const clicked = [];
  const makeNode = (label, testId) => ({
    textContent: label,
    disabled: false,
    offsetParent: {},
    getAttribute: (attr) => (attr === 'data-testid' ? testId : null),
    getBoundingClientRect: () => ({ width: 280, height: 32 }),
    click: () => clicked.push(testId)
  });

  const scope1 = makeNode('1 Yes, allow this time', 'inline-permission-scope-1');
  const scope2 = makeNode('2 Yes, allow in this conversation', 'inline-permission-scope-2');
  const scope4 = makeNode('3 Yes, always allow', 'inline-permission-scope-4');
  const deny = makeNode('4 Deny', 'inline-permission-deny');
  const editor = { value: 'git status && npm test', textContent: '' };

  const card = {
    offsetParent: {},
    parentElement: null,
    getBoundingClientRect: () => ({ width: 420, height: 220 }),
    querySelector: (sel) => {
      if (sel === '[data-testid="permission-target-editor"]') return editor;
      if (sel === '[data-testid="inline-permission-scope-1"]') return scope1;
      if (sel === '[data-testid="inline-permission-scope-2"]') return scope2;
      if (sel === '[data-testid="inline-permission-scope-4"]') return scope4;
      if (sel === '[data-testid="inline-permission-deny"]') return deny;
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel.includes('inline-permission-scope-')) return [scope1, scope2, scope4, deny];
      return [];
    }
  };

  const harness = createProbeHarness();
  const origQSA = harness.document.querySelectorAll;
  harness.document.querySelectorAll = (sel) => {
    if (sel === '[data-testid="inline-permission-card"]') return [card];
    return origQSA(sel);
  };

  harness.triggerScan();
  assert.equal(harness.bridgeCalls.length, 1);
  assert.equal(harness.bridgeCalls[0].route, '/event');
  assert.equal(harness.bridgeCalls[0].body.category, 'needs_you');
  assert.equal(harness.bridgeCalls[0].body.subtype, 'approval');
  assert.equal(harness.bridgeCalls[0].body.summary, 'git status && npm test');

  const allowRes = harness.window.__agyNotifyProbe.clickApprovalAction({
    decision: 'allow_once',
    expectedSummary: 'git status'
  });
  assert.equal(allowRes.ok, true);
  assert.equal(allowRes.clickedText, 'Yes, allow this time');

  const denyRes = harness.window.__agyNotifyProbe.clickApprovalAction({ decision: 'reject' });
  assert.equal(denyRes.ok, true);
  assert.equal(denyRes.clickedText, 'Deny');
  assert.deepEqual(clicked, ['inline-permission-scope-1', 'inline-permission-deny']);

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe detects Chinese contextual approval (运行 + 拒绝) and >48 char Yes, allow this time', () => {
  const cardCn = { parentElement: null, querySelectorAll: () => [] };
  const btnRunCn = makeButton({ text: '运行', parentElement: cardCn });
  const btnRejectCn = makeButton({ text: '拒绝', parentElement: cardCn });
  cardCn.querySelectorAll = (sel) => {
    if (sel.includes('code')) return [{ textContent: 'ls -la' }];
    return [btnRunCn, btnRejectCn];
  };

  const harness = createProbeHarness({ buttons: [btnRunCn, btnRejectCn] });
  harness.triggerScan();
  assert.equal(harness.bridgeCalls.length, 1);
  assert.equal(harness.bridgeCalls[0].body.subtype, 'approval');
  assert.equal(harness.bridgeCalls[0].body.summary, 'ls -la');

  // Also verify >48 char natural-language allow-once label works
  const cardLong = { parentElement: null, querySelectorAll: () => [] };
  const longAllow = makeButton({
    text: 'Yes, allow downloads from releases.example.com/artifacts for this run',
    parentElement: cardLong
  });
  const longReject = makeButton({ text: 'Deny', parentElement: cardLong });
  cardLong.querySelectorAll = (sel) => {
    if (sel.includes('code')) return [{ textContent: 'download artifact' }];
    return [longAllow, longReject];
  };
  harness.setButtons([longAllow, longReject]);
  harness.triggerScan();
  assert.equal(harness.bridgeCalls.length, 2);
  assert.equal(harness.bridgeCalls[1].body.summary, 'download artifact');

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe getConversationMeta resolves title & subagent from GetConversation and falls back to sidebar aria-label', async () => {
  const convId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const subId = '11111111-1111-1111-1111-111111111111';
  const fallbackId = '22222222-2222-2222-2222-222222222222';

  const harness = createProbeHarness({
    nodesBySelector: {
      [`a[href*="/c/${fallbackId}"]`]: {
        getAttribute: (attr) => (attr === 'aria-label' ? 'Sidebar Fallback Title' : null)
      }
    },
    fetchImpl: async (url, init) => {
      if (url === '/product.v1.ConversationService/GetConversation') {
        const parsed = JSON.parse(init.body);
        if (parsed.conversationId === convId) {
          return {
            ok: true,
            json: async () => ({
              id: convId,
              metadata: { parentConversationId: '' },
              annotations: { title: 'Main Chat Title' }
            })
          };
        }
        if (parsed.conversationId === subId) {
          return {
            ok: true,
            json: async () => ({
              id: subId,
              metadata: { parentConversationId: convId },
              state: { summary: 'Subagent task' }
            })
          };
        }
      }
      return { ok: false };
    }
  });
  harness.window.__APP_CONFIG__ = { productName: 'antigravity', csrfToken: 'csrf-123' };

  const mainMeta = await harness.window.__agyNotifyProbe.getConversationMeta(convId);
  assert.deepEqual({ ...mainMeta }, { title: 'Main Chat Title', isSubagent: false });

  const subMeta = await harness.window.__agyNotifyProbe.getConversationMeta(subId);
  assert.deepEqual({ ...subMeta }, { title: 'Subagent task', isSubagent: true });

  const domMeta = await harness.window.__agyNotifyProbe.getConversationMeta(fallbackId);
  assert.deepEqual({ ...domMeta }, { title: 'Sidebar Fallback Title', isSubagent: false });

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe detects Antigravity 2.38.0 main chat permission dock and clicks Submit or Skip', () => {
  const clicked = [];

  const titleEl = {
    textContent: 'Allow access to C:\\Windows\\system.ini?',
    offsetParent: {},
    parentElement: null,
    getBoundingClientRect: () => ({ width: 320, height: 24 })
  };
  const editor = { value: 'C:\\Windows\\system.ini', textContent: '' };
  const radio1 = { checked: true, click: () => clicked.push('radio-1') };
  const opt1Text = { textContent: 'Yes, allow this time' };
  const opt1 = {
    textContent: '1 Yes, allow this time',
    querySelector: (sel) => {
      if (sel === '[data-testid="ask-question-option-text"]') return opt1Text;
      if (sel.includes('input')) return radio1;
      return null;
    }
  };
  const continueBtn = {
    textContent: 'Submit',
    disabled: false,
    offsetParent: {},
    getBoundingClientRect: () => ({ width: 90, height: 30 }),
    click: () => clicked.push('interaction-continue-button')
  };
  const skipBtn = {
    textContent: 'Skip',
    disabled: false,
    offsetParent: {},
    getBoundingClientRect: () => ({ width: 70, height: 30 }),
    click: () => clicked.push('interaction-skip-button')
  };

  const dock = {
    offsetParent: {},
    parentElement: null,
    getBoundingClientRect: () => ({ width: 520, height: 240 }),
    querySelector: (sel) => {
      if (sel === '[data-testid="permission-target-editor"]') return editor;
      if (sel === '[data-testid="permission-title"]') return titleEl;
      if (sel === '[data-testid="ask-question-option"][data-option-id="1"]') return opt1;
      if (sel === '[data-testid="interaction-continue-button"]') return continueBtn;
      if (sel === '[data-testid="interaction-skip-button"]') return skipBtn;
      return null;
    }
  };
  titleEl.parentElement = dock;

  const harness = createProbeHarness();
  const origQSA = harness.document.querySelectorAll;
  harness.document.querySelectorAll = (sel) => {
    if (sel === '[data-testid="permission-title"]') return [titleEl];
    return origQSA(sel);
  };

  harness.triggerScan();
  assert.equal(harness.bridgeCalls.length, 1);
  assert.equal(harness.bridgeCalls[0].route, '/event');
  assert.equal(harness.bridgeCalls[0].body.category, 'needs_you');
  assert.equal(harness.bridgeCalls[0].body.subtype, 'approval');
  assert.equal(harness.bridgeCalls[0].body.summary, 'C:\\Windows\\system.ini');

  const allowRes = harness.window.__agyNotifyProbe.clickApprovalAction({
    decision: 'allow_once',
    expectedSummary: 'system.ini'
  });
  assert.equal(allowRes.ok, true);
  assert.equal(allowRes.clickedText, 'Submit');

  const rejectRes = harness.window.__agyNotifyProbe.clickApprovalAction({ decision: 'reject' });
  assert.equal(rejectRes.ok, true);
  assert.equal(rejectRes.clickedText, 'Skip');

  assert.deepEqual(clicked, ['interaction-continue-button', 'interaction-skip-button']);
  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe pollWaitingTrajectories detects background approvals, ignores askQuestion, and deduplicates', async () => {
  const bgConvId = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
  const qConvId = 'cccccccc-dddd-eeee-ffff-111111111111';

  let mockTrajectories = {
    [bgConvId]: {
      status: 'CASCADE_RUN_STATUS_RUNNING',
      summary: 'Background File Check',
      trajectoryMetadata: { parentConversationId: '' },
      waitingSteps: []
    }
  };

  const harness = createProbeHarness({
    fetchImpl: async (url) => {
      if (url === '/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories') {
        return {
          ok: true,
          json: async () => ({ trajectorySummaries: mockTrajectories })
        };
      }
      return { ok: true, blob: async () => ({ size: 100 }) };
    }
  });
  harness.window.__APP_CONFIG__ = { productName: 'antigravity', csrfToken: 'csrf-traj' };

  // 1. Seed initial state (no waiting steps yet)
  const seedRes = await harness.window.__agyNotifyProbe.pollWaitingTrajectories();
  assert.equal(seedRes.ok, true);
  assert.equal(seedRes.emitted, 0);
  assert.equal(harness.bridgeCalls.length, 0);

  // 2. New waiting permission step appears in background conversation + askQuestion in another
  mockTrajectories = {
    [bgConvId]: {
      status: 'CASCADE_RUN_STATUS_RUNNING',
      summary: 'Background File Check',
      trajectoryMetadata: { parentConversationId: '' },
      waitingSteps: [
        {
          stepIndex: 4,
          step: {
            requestedInteraction: {
              permission: {
                resource: { action: 'read_file', target: 'C:\\Windows\\system.ini' }
              }
            }
          }
        }
      ]
    },
    [qConvId]: {
      status: 'CASCADE_RUN_STATUS_RUNNING',
      summary: 'Question Chat',
      waitingSteps: [
        {
          stepIndex: 2,
          step: { askQuestion: { questions: [{ question: 'Continue?' }] } }
        }
      ]
    }
  };

  const poll1 = await harness.window.__agyNotifyProbe.pollWaitingTrajectories();
  assert.equal(poll1.ok, true);
  assert.equal(poll1.emitted, 1);
  assert.equal(harness.bridgeCalls.length, 1);
  assert.equal(harness.bridgeCalls[0].route, '/event');
  assert.equal(harness.bridgeCalls[0].body.category, 'needs_you');
  assert.equal(harness.bridgeCalls[0].body.subtype, 'approval');
  assert.equal(harness.bridgeCalls[0].body.source, 'cdp:trajectories');
  assert.equal(harness.bridgeCalls[0].body.conversationId, bgConvId);
  assert.equal(harness.bridgeCalls[0].body.conversationTitle, 'Background File Check');
  assert.equal(harness.bridgeCalls[0].body.summary, 'C:\\Windows\\system.ini');

  // 3. Same waiting step does not duplicate on subsequent poll
  const poll2 = await harness.window.__agyNotifyProbe.pollWaitingTrajectories();
  assert.equal(poll2.ok, true);
  assert.equal(poll2.emitted, 0);
  assert.equal(harness.bridgeCalls.length, 1);

  // 4. New stepIndex triggers a fresh notification
  mockTrajectories[bgConvId].waitingSteps = [
    {
      stepIndex: 7,
      step: { runCommand: { commandLine: 'npm test' } }
    }
  ];
  const poll3 = await harness.window.__agyNotifyProbe.pollWaitingTrajectories();
  assert.equal(poll3.ok, true);
  assert.equal(poll3.emitted, 1);
  assert.equal(harness.bridgeCalls.length, 2);
  assert.equal(harness.bridgeCalls[1].body.summary, 'npm test');

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe detects deeply nested permission dock (>8 levels) and falls back to ignoreVisibility when minimized', () => {
  const clicked = [];
  const editor = { value: 'C:\\Windows\\minimized.ini', textContent: '' };
  const continueBtn = {
    textContent: 'Submit',
    disabled: false,
    offsetParent: null,
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
    click: () => clicked.push('submit')
  };
  const skipBtn = {
    textContent: 'Skip',
    disabled: false,
    offsetParent: null,
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
    click: () => clicked.push('skip')
  };

  // Build 11 wrapper parents between titleEl and dock (> 8 levels)
  const dock = {
    offsetParent: null,
    parentElement: null,
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
    querySelector: (sel) => {
      if (sel === '[data-testid="permission-target-editor"]') return editor;
      if (sel === '[data-testid="interaction-continue-button"]') return continueBtn;
      if (sel === '[data-testid="interaction-skip-button"]') return skipBtn;
      return null;
    }
  };
  let chain = dock;
  for (let i = 0; i < 11; i++) {
    chain = { parentElement: chain, querySelector: () => null };
  }
  const titleEl = {
    textContent: 'Allow access?',
    offsetParent: null,
    parentElement: chain,
    getBoundingClientRect: () => ({ width: 0, height: 0 })
  };

  const harness = createProbeHarness();
  const origQSA = harness.document.querySelectorAll;
  harness.document.querySelectorAll = (sel) => {
    if (sel === '[data-testid="permission-title"]') return [titleEl];
    return origQSA(sel);
  };

  // Empty diagnostics when missing
  const origQSA2 = harness.document.querySelectorAll;
  harness.document.querySelectorAll = () => [];
  const missingRes = harness.window.__agyNotifyProbe.clickApprovalAction({ decision: 'allow_once' });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.reason, 'approval_button_not_found');
  assert.equal(missingRes.diagnostics.cardsFound, 0);

  // Restore minimized deeply nested dock and click via ignoreVisibility fallback
  harness.document.querySelectorAll = origQSA2;
  const allowRes = harness.window.__agyNotifyProbe.clickApprovalAction({
    decision: 'allow_once',
    expectedSummary: 'minimized.ini'
  });
  assert.equal(allowRes.ok, true);
  assert.equal(allowRes.clickedText, 'Submit');
  assert.deepEqual(clicked, ['submit']);

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe ignores subagent-approve / subagent-deny buttons in generic DOM scan and click', () => {
  const clicked = [];
  const subNode = {
    getAttribute: (attr) => (attr === 'data-testid' ? 'subagent-node' : null)
  };
  const subRow = { parentElement: null, querySelectorAll: () => [] };
  const btnApprove = {
    textContent: 'Approve',
    offsetParent: {},
    parentElement: subRow,
    getAttribute: (attr) => (attr === 'data-testid' ? 'subagent-approve' : null),
    getBoundingClientRect: () => ({ width: 70, height: 24 }),
    click: () => clicked.push('subagent-approve')
  };
  const btnDeny = {
    textContent: 'Deny',
    offsetParent: {},
    parentElement: subRow,
    getAttribute: (attr) => (attr === 'data-testid' ? 'subagent-deny' : null),
    getBoundingClientRect: () => ({ width: 60, height: 24 }),
    click: () => clicked.push('subagent-deny')
  };
  const nestedInSubNode = {
    textContent: 'Approve',
    offsetParent: {},
    parentElement: subRow,
    closest: (sel) => (sel === '[data-testid="subagent-node"]' ? subNode : null),
    getBoundingClientRect: () => ({ width: 70, height: 24 }),
    click: () => clicked.push('nested-subagent')
  };
  subRow.querySelectorAll = () => [btnApprove, btnDeny, nestedInSubNode];

  const harness = createProbeHarness({ buttons: [btnApprove, btnDeny, nestedInSubNode] });
  harness.triggerScan();
  assert.equal(harness.bridgeCalls.length, 0);

  const allowRes = harness.window.__agyNotifyProbe.clickApprovalAction({ decision: 'allow_once' });
  assert.equal(allowRes.ok, false);
  assert.equal(allowRes.reason, 'approval_button_not_found');
  assert.deepEqual(clicked, []);

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe pollWaitingTrajectories distinguishes workflowCall.callIndex on same stepIndex and extracts summary', async () => {
  const wfConvId = 'dddddddd-eeee-ffff-1111-222222222222';
  let mockTrajectories = {
    [wfConvId]: {
      status: 'CASCADE_RUN_STATUS_RUNNING',
      summary: 'Workflow Chat',
      waitingSteps: []
    }
  };

  const harness = createProbeHarness({
    fetchImpl: async (url) => {
      if (url === '/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories') {
        return { ok: true, json: async () => ({ trajectorySummaries: mockTrajectories }) };
      }
      return { ok: true, blob: async () => ({ size: 100 }) };
    }
  });
  harness.window.__APP_CONFIG__ = { productName: 'antigravity', csrfToken: 'csrf-wf' };

  await harness.window.__agyNotifyProbe.pollWaitingTrajectories();

  mockTrajectories[wfConvId].waitingSteps = [
    {
      stepIndex: 5,
      step: {
        requestedInteraction: {
          interaction: {
            case: 'permission',
            value: {
              resource: { target: 'https://example.com/a' },
              workflowCall: {
                callIndex: 0,
                toolName: 'fetch_url',
                workflowDescription: 'Fetch docs'
              }
            }
          }
        }
      }
    }
  ];

  const p1 = await harness.window.__agyNotifyProbe.pollWaitingTrajectories();
  assert.equal(p1.emitted, 1);
  assert.equal(harness.bridgeCalls[0].body.summary, 'fetch_url: https://example.com/a');

  // Same stepIndex (5), next workflowCall.callIndex (1) with workflowDescription fallback
  mockTrajectories[wfConvId].waitingSteps = [
    {
      stepIndex: 5,
      step: {
        requestedInteraction: {
          interaction: {
            case: 'permission',
            value: {
              workflowCall: {
                callIndex: 1,
                workflowDescription: 'Deploy staging service'
              }
            }
          }
        }
      }
    }
  ];

  const p2 = await harness.window.__agyNotifyProbe.pollWaitingTrajectories();
  assert.equal(p2.emitted, 1);
  assert.equal(harness.bridgeCalls.length, 2);
  assert.equal(harness.bridgeCalls[1].body.summary, 'Deploy staging service');

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe getConversationMeta falls back to localStorage csrfToken and sends dual CSRF headers', async () => {
  const convId = 'eeeeeeee-ffff-1111-2222-333333333333';
  const capturedHeaders = [];

  const harness = createProbeHarness({
    fetchImpl: async (url, init) => {
      if (url === '/product.v1.ConversationService/GetConversation') {
        capturedHeaders.push(init.headers);
        return {
          ok: true,
          json: async () => ({
            id: convId,
            metadata: { parentConversationId: '' },
            annotations: { title: 'Token Fallback Chat' }
          })
        };
      }
      return { ok: false };
    }
  });
  harness.window.__APP_CONFIG__ = { productName: 'antigravity', csrfToken: '' };
  harness.window.localStorage = {
    getItem: (key) => (key === 'agy_session_csrf_token' ? 'ls-csrf-999' : null)
  };

  const meta = await harness.window.__agyNotifyProbe.getConversationMeta(convId);
  assert.deepEqual({ ...meta }, { title: 'Token Fallback Chat', isSubagent: false });
  assert.equal(capturedHeaders.length, 1);
  assert.equal(capturedHeaders[0]['x-antigravity-csrf-token'], 'ls-csrf-999');
  assert.equal(capturedHeaders[0]['x-codeium-csrf-token'], 'ls-csrf-999');

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe 2.42.0: localized chat input selector, appVersion detection, and zh-CN approval scope guard', async () => {
  const clicked = [];
  let inputFocused = false;

  const localizedChatInput = {
    tagName: 'DIV',
    isContentEditable: true,
    offsetParent: {},
    getBoundingClientRect: () => ({ width: 400, height: 40 }),
    focus: () => {
      inputFocused = true;
    }
  };

  const card = { parentElement: null, querySelectorAll: () => [] };
  const alwaysGlobalBtn = {
    textContent: '1 是，全局保存规则',
    offsetParent: {},
    parentElement: card,
    getBoundingClientRect: () => ({ width: 120, height: 28 }),
    click: () => clicked.push('global')
  };
  const alwaysProjectBtn = {
    textContent: '2 是，在此项目中始终允许',
    offsetParent: {},
    parentElement: card,
    getBoundingClientRect: () => ({ width: 120, height: 28 }),
    click: () => clicked.push('project')
  };
  const alwaysBtn = {
    textContent: '3 是，并始终允许',
    offsetParent: {},
    parentElement: card,
    getBoundingClientRect: () => ({ width: 120, height: 28 }),
    click: () => clicked.push('always')
  };
  const allowOnceZhBtn = {
    textContent: '4 是，仅允许这一次',
    offsetParent: {},
    parentElement: card,
    getBoundingClientRect: () => ({ width: 120, height: 28 }),
    click: () => clicked.push('once_zh')
  };
  const skipBtn = {
    textContent: '跳过',
    offsetParent: {},
    parentElement: card,
    getBoundingClientRect: () => ({ width: 70, height: 28 }),
    click: () => clicked.push('skip')
  };
  card.querySelectorAll = (sel) => {
    if (sel.includes('code')) return [{ textContent: 'npm run verify' }];
    return [alwaysGlobalBtn, alwaysProjectBtn, alwaysBtn, allowOnceZhBtn, skipBtn];
  };

  const harness = createProbeHarness({
    buttons: [alwaysGlobalBtn, alwaysProjectBtn, alwaysBtn, allowOnceZhBtn, skipBtn],
    nodesBySelector: {
      '[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"], [data-lexical-editor="true"][contenteditable="true"], [aria-label="Message input"][contenteditable="true"], [contenteditable="true"][role="combobox"], [contenteditable="true"][role="textbox"], textarea[aria-label*="Message" i], textarea':
        localizedChatInput
    }
  });
  harness.window.__APP_CONFIG__ = {
    productName: 'antigravity',
    appVersion: '2.42.0',
    csrfToken: ''
  };
  const origQSA = harness.document.querySelectorAll;
  harness.document.querySelectorAll = (sel) => {
    if (sel.includes('agent-input-box')) return [localizedChatInput];
    return origQSA(sel);
  };

  const selfCheck = await harness.window.__agyNotifyProbe.runRuntimeSelfCheck();
  assert.equal(selfCheck.hasChatInput, true);
  assert.equal(selfCheck.antigravityVersion, '2.42.0');

  const inputRes = harness.window.__agyNotifyProbe.focusChatInput();
  assert.equal(inputRes.ok, true);
  assert.equal(inputFocused, true);

  const allowRes = harness.window.__agyNotifyProbe.clickApprovalAction({
    decision: 'allow_once',
    expectedSummary: 'npm run verify'
  });
  assert.equal(allowRes.ok, true);
  assert.equal(allowRes.clickedText, '是，仅允许这一次');
  assert.deepEqual(clicked, ['once_zh']);

  // Verify permanent zh-CN options are strictly blocked even in inline-permission-scope-2 and dock opt1
  const scope2Permanent = {
    textContent: '是，在此项目中始终允许',
    offsetParent: {},
    getBoundingClientRect: () => ({ width: 100, height: 24 }),
    click: () => clicked.push('bad-scope2')
  };
  const inlineCard = {
    offsetParent: {},
    getBoundingClientRect: () => ({ width: 200, height: 80 }),
    querySelectorAll: () => [scope2Permanent],
    querySelector: (sel) => (sel === '[data-testid="inline-permission-scope-2"]' ? scope2Permanent : null)
  };
  const harness2 = createProbeHarness();
  harness2.document.querySelectorAll = (sel) => {
    if (sel === '[data-testid="inline-permission-card"]') return [inlineCard];
    return [];
  };
  const blockedInlineRes = harness2.window.__agyNotifyProbe.clickApprovalAction({ decision: 'allow_once' });
  assert.equal(blockedInlineRes.ok, false);
  assert.deepEqual(clicked, ['once_zh']);

  harness.window.__agyNotifyProbeCleanup();
  harness2.window.__agyNotifyProbeCleanup();
});
