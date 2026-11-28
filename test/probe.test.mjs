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
  fetchImpl = undefined
} = {}) {
  const bridgeCalls = [];
  const fetchCalls = [];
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

  const window = {
    nativeNotifications: {
      send: async () => {}
    },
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
    fetch: async (...args) => {
      fetchCalls.push(args);
      if (fetchImpl) return fetchImpl(...args);
      return { ok: true, blob: async () => ({ size: 100 }) };
    },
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
        autoDismissSeconds: 8,
        titleBadge: true,
        suppressBuiltinDuplicates: true
      }
    }
  });

  return {
    window,
    bridgeCalls,
    fetchCalls,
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
    category: 'reply_finished'
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.transport, 'web_notification');
  assert.equal(r1.sound, 'antigravity_audio');
  assert.equal(r1.soundFile, '/antigravityCascadeDone.mp3');
  assert.equal(createdNotifs[0].opts.silent, true);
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
  assert.equal(r2.sound, 'antigravity_audio');
  assert.equal(r2.soundFile, '/antigravityActionRequired.mp3');
  assert.equal(createdNotifs[1].opts.silent, true);
  assert.equal(harness.fetchCalls[1][0], '/antigravityActionRequired.mp3');

  const r3 = await harness.window.__agyNotifyProbe.showNotification({
    title: 'Muted',
    body: 'Quiet',
    silent: true,
    category: 'reply_finished'
  });
  assert.equal(r3.ok, true);
  assert.equal(r3.sound, 'muted');
  assert.equal(createdNotifs[2].opts.silent, true);
  assert.equal(playedAudio.length, 2);

  harness.window.__agyNotifyProbeCleanup();
});

test('renderer-probe falls back to OS sound when Antigravity audio playback fails', async () => {
  const createdNotifs = [];

  class MockNotification {
    static permission = 'granted';
    constructor(title, opts) {
      createdNotifs.push({ title, opts });
    }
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
  assert.equal(res.sound, 'os_default');
  assert.equal(createdNotifs[0].opts.silent, false);

  harness.window.__agyNotifyProbeCleanup();
});
