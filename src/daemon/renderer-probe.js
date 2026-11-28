/**
 * Antigravity Renderer Probe (injected via CDP into genuine Antigravity windows).
 * Zero titlebar DOM injection — strictly monitors window focus, active conversation,
 * approval UI edges, manages Web Notification / nativeNotifications, and title badges.
 */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const isHostApp = Boolean(
    window.nativeNotifications ||
      window.electronNative ||
      window.__APP_CONFIG__?.productName === 'antigravity'
  );
  if (!isHostApp) return;

  try {
    if (typeof window.__agyNotifyProbeCleanup === 'function') {
      window.__agyNotifyProbeCleanup();
    }
  } catch {
    // Ignore prior cleanup errors
  }

  const state = {
    bridgeUrl: '',
    bridgeToken: '',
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
    },
    badgePrefix: '',
    baseTitle: document.title || 'Antigravity',
    activeNotifications: new Map(), // tag -> { notif, timer, conversationId }
    lastApprovalVisible: false,
    scanTimer: null,
    disposed: false
  };

  const KNOWN_PREFIXES = ['需要你·', '完成·', '出错·', 'Needs you · ', 'Done · ', 'Error · '];
  const SOUND_FILES = {
    needs_you: '/antigravityActionRequired.mp3',
    error: '/antigravityActionRequired.mp3',
    reply_finished: '/antigravityCascadeDone.mp3'
  };
  const soundBlobCache = new Map(); // url -> Blob

  function resolveSoundFile(category) {
    return SOUND_FILES[category] || SOUND_FILES.reply_finished;
  }

  async function playAntigravitySound(category) {
    if (typeof Audio !== 'function' || typeof fetch !== 'function') {
      return { played: false, soundFile: '' };
    }
    const soundFile = resolveSoundFile(category);
    let objectUrl = '';
    try {
      let blob = soundBlobCache.get(soundFile);
      if (!blob) {
        const res = await fetch(soundFile);
        if (!res || !res.ok) return { played: false, soundFile };
        blob = await res.blob();
        soundBlobCache.set(soundFile, blob);
      }
      let src = soundFile;
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        objectUrl = URL.createObjectURL(blob);
        src = objectUrl;
      }
      const audio = new Audio(src);
      audio.volume = 1;
      const revoke = () => {
        if (objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch {}
          objectUrl = '';
        }
      };
      if (typeof audio.addEventListener === 'function') {
        audio.addEventListener('ended', revoke, { once: true });
        audio.addEventListener('error', revoke, { once: true });
      }
      await audio.play();
      return { played: true, soundFile };
    } catch {
      if (objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      }
      return { played: false, soundFile };
    }
  }

  function stripBadge(title) {
    let out = String(title || '');
    for (const p of KNOWN_PREFIXES) {
      if (out.startsWith(p)) {
        out = out.slice(p.length);
      }
    }
    return out;
  }

  function applyTitleBadge() {
    const clean = stripBadge(document.title);
    if (clean) state.baseTitle = clean;
    const next = state.badgePrefix ? `${state.badgePrefix}${state.baseTitle}` : state.baseTitle;
    if (document.title !== next) {
      document.title = next;
    }
  }

  function extractActiveConversationId() {
    try {
      const urlText = `${location.pathname || ''}${location.search || ''}${location.hash || ''}`;
      const uuidMatch = urlText.match(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
      );
      if (uuidMatch) return uuidMatch[0];

      const activeLink = document.querySelector(
        '[aria-current="page"][href], [data-active="true"][data-conversation-id], [data-conversation-id][aria-selected="true"]'
      );
      if (activeLink) {
        const attrId = activeLink.getAttribute('data-conversation-id');
        if (attrId) return attrId;
        const href = activeLink.getAttribute('href') || '';
        const hrefMatch = href.match(
          /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
        );
        if (hrefMatch) return hrefMatch[0];
      }
    } catch {
      // Ignore DOM/location read errors
    }
    return '';
  }

  function getWindowState() {
    return {
      isFocused: document.hasFocus(),
      visibilityState: document.visibilityState,
      activeConversationId: extractActiveConversationId(),
      title: stripBadge(document.title),
      url: location.href
    };
  }

  function postToBridge(route, body) {
    if (typeof window.__agyNotifyBridgeSend === 'function') {
      try {
        window.__agyNotifyBridgeSend(JSON.stringify({ route, body }));
        return;
      } catch {
        // Fall through to HTTP fetch
      }
    }
    if (!state.bridgeUrl || !state.bridgeToken) return;
    try {
      void fetch(`${state.bridgeUrl}${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-agy-notify-token': state.bridgeToken
        },
        body: JSON.stringify(body)
      }).catch(() => {});
    } catch {
      // Ignore network errors
    }
  }

  function dismissNotifications(filter = {}) {
    const targetConv = filter.conversationId || '';
    const targetTag = filter.tag || '';
    for (const [tag, entry] of state.activeNotifications.entries()) {
      if (targetTag && tag !== targetTag) continue;
      if (targetConv && entry.conversationId && entry.conversationId !== targetConv) continue;
      if (entry.timer) clearTimeout(entry.timer);
      try {
        entry.notif?.close?.();
      } catch {
        // Ignore close error
      }
      state.activeNotifications.delete(tag);
    }
    if (!targetTag && !targetConv) {
      state.badgePrefix = '';
      applyTitleBadge();
    } else if (state.activeNotifications.size === 0) {
      state.badgePrefix = '';
      applyTitleBadge();
    }
    return { ok: true, remaining: state.activeNotifications.size };
  }

  function escapeSelectorVal(val) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(val);
    }
    return String(val || '').replace(/["\\]/g, '\\$&');
  }

  function focusConversation(conversationId) {
    try {
      window.focus();
      if (!conversationId) return false;
      const safeId = escapeSelectorVal(conversationId);
      const selector = `[data-conversation-id="${safeId}"], button[data-conversation-id="${safeId}"], a[href*="${safeId}"], [data-id="${safeId}"]`;
      const el = document.querySelector(selector);
      if (el && typeof el.click === 'function') {
        el.click();
        return true;
      }
    } catch {
      // Ignore focus errors
    }
    return false;
  }

  async function showNotification(payload = {}) {
    const {
      title = 'Antigravity',
      body = '',
      silent = false,
      category = 'reply_finished',
      tag = `an_${Date.now()}`,
      conversationId = '',
      autoDismissMode = 'both',
      autoDismissSeconds = 8,
      titlePrefix = ''
    } = payload;

    if (titlePrefix && state.config.local?.titleBadge !== false) {
      state.badgePrefix = titlePrefix;
      applyTitleBadge();
    }

    let soundOutcome = silent ? 'muted' : 'os_default';
    let soundFile = '';
    let effectiveSilent = Boolean(silent);
    if (!silent) {
      const playRes = await playAntigravitySound(category);
      soundFile = playRes.soundFile || '';
      if (playRes.played) {
        effectiveSilent = true;
        soundOutcome = 'antigravity_audio';
      }
    }

    const useTimed = autoDismissMode === 'timed' || autoDismissMode === 'both';

    // Prefer Web Notification API so we get .close() + tag replacement + click routing
    if (typeof Notification === 'function') {
      try {
        if (Notification.permission === 'default') {
          await Notification.requestPermission().catch(() => {});
        }
        if (Notification.permission === 'granted') {
          const prev = state.activeNotifications.get(tag);
          if (prev) {
            if (prev.timer) clearTimeout(prev.timer);
            try {
              prev.notif.close();
            } catch {}
          }

          const notif = new Notification(title, {
            body,
            tag,
            silent: effectiveSilent,
            requireInteraction: autoDismissMode === 'on_focus'
          });

          notif.onclick = () => {
            try {
              window.focus();
              postToBridge('/focus', { conversationId });
              focusConversation(conversationId);
              dismissNotifications({ tag });
            } catch {}
          };

          notif.onclose = () => {
            const cur = state.activeNotifications.get(tag);
            if (cur && cur.notif === notif) {
              if (cur.timer) clearTimeout(cur.timer);
              state.activeNotifications.delete(tag);
              if (state.activeNotifications.size === 0) {
                state.badgePrefix = '';
                applyTitleBadge();
              }
            }
          };

          let timer = null;
          if (useTimed && autoDismissSeconds > 0) {
            timer = setTimeout(() => {
              try {
                notif.close();
              } catch {}
            }, autoDismissSeconds * 1000);
          }

          state.activeNotifications.set(tag, { notif, timer, conversationId });
          return {
            ok: true,
            transport: 'web_notification',
            sound: soundOutcome,
            soundFile
          };
        }
      } catch {
        // Fall through to nativeNotifications
      }
    }

    // Fallback to Antigravity's built-in Electron Notification bridge
    const nativeApi = window.nativeNotifications;
    const rawSend = nativeApi?.__agyNotifyOrigSend || nativeApi?.send;
    if (typeof rawSend === 'function') {
      try {
        await rawSend.call(nativeApi, {
          title,
          body,
          silent: effectiveSilent,
          payload: conversationId ? { conversationId, source: 'agy-notify' } : { source: 'agy-notify' }
        });
        return {
          ok: true,
          transport: 'electron_native',
          sound: soundOutcome,
          soundFile
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }

    return { ok: false, error: 'no_renderer_notification_api' };
  }

  // Wrap window.nativeNotifications.send to prevent double chime/toast with built-in completion alerts
  function installDuplicateGuard() {
    const api = window.nativeNotifications;
    if (!api || typeof api.send !== 'function' || api.__agyNotifyWrapped) return;
    const origSend = api.send.bind(api);
    api.__agyNotifyOrigSend = origSend;
    api.__agyNotifyWrapped = true;
    api.send = function patchedNativeSend(options, ...rest) {
      const suppress =
        Boolean(state.config.enabled) &&
        Boolean(state.config.local?.enabled) &&
        Boolean(state.config.local?.suppressBuiltinDuplicates) &&
        options?.payload?.source !== 'agy-notify';
      if (suppress) {
        return Promise.resolve();
      }
      return origSend(options, ...rest);
    };
  }

  function restoreDuplicateGuard() {
    const api = window.nativeNotifications;
    if (api && api.__agyNotifyWrapped && api.__agyNotifyOrigSend) {
      api.send = api.__agyNotifyOrigSend;
      delete api.__agyNotifyWrapped;
      delete api.__agyNotifyOrigSend;
    }
  }

  const STRONG_APPROVAL_RE =
    /^(Always Allow|Allow Once|Allow for This Conversation|Allow This Conversation|Allow in This Workspace|Run Command|Approve|Permit|Accept All|总是允许|允许一次|允许本次|本次对话允许|批准|同意执行|允许执行)$/i;
  const CONTEXTUAL_APPROVAL_RE = /^(Allow|Run|Proceed|Accept|Confirm|允许|执行|继续)$/i;
  const REJECT_SIBLING_RE =
    /^(Reject|Deny|Decline|Cancel|Don't Allow|Do Not Allow|Dismiss|拒绝|不允许|取消)$/i;

  function isElementVisible(el) {
    if (!el) return false;
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
    } else if (el.offsetParent === null) {
      return false;
    }
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
    }
    return true;
  }

  function findApprovalContainer(btn) {
    let cur = btn?.parentElement || null;
    for (let depth = 0; cur && depth < 4; depth++) {
      if (cur === document.body || cur === document.documentElement) break;
      const siblings = cur.querySelectorAll ? cur.querySelectorAll('button, [role="button"]') : [];
      for (const sib of siblings) {
        if (sib === btn || !isElementVisible(sib)) continue;
        const sibTxt = (sib.textContent || '').trim();
        if (sibTxt && sibTxt.length <= 48 && REJECT_SIBLING_RE.test(sibTxt)) {
          return cur;
        }
      }
      cur = cur.parentElement || null;
    }
    return null;
  }

  function extractApprovalSummary(btn, container, matchedText) {
    const scope = container || btn?.parentElement || null;
    if (!scope || typeof scope.querySelectorAll !== 'function') return '';
    const candidates = scope.querySelectorAll('code, pre, h1, h2, h3, h4, [role="heading"], p');
    for (const node of candidates) {
      const text = String(node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text === matchedText) continue;
      return text.length > 120 ? text.slice(0, 119) + '…' : text;
    }
    return '';
  }

  // Detect live approval prompt cards in the Antigravity UI (edge-triggered 0 -> 1)
  function scanApprovalPrompts() {
    if (state.disposed || !state.config.enabled) return;
    try {
      const buttons = document.querySelectorAll('button, [role="button"]');
      let approvalVisible = false;
      let approvalSummary = '';
      for (const btn of buttons) {
        if (!isElementVisible(btn)) continue;
        const txt = (btn.textContent || '').trim();
        if (!txt || txt.length > 48) continue;
        if (STRONG_APPROVAL_RE.test(txt)) {
          approvalVisible = true;
          const container = findApprovalContainer(btn) || btn.parentElement;
          approvalSummary = extractApprovalSummary(btn, container, txt);
          break;
        }
        if (CONTEXTUAL_APPROVAL_RE.test(txt)) {
          const container = findApprovalContainer(btn);
          if (container) {
            approvalVisible = true;
            approvalSummary = extractApprovalSummary(btn, container, txt);
            break;
          }
        }
      }
      if (approvalVisible && !state.lastApprovalVisible) {
        state.lastApprovalVisible = true;
        const ws = getWindowState();
        postToBridge('/event', {
          category: 'needs_you',
          subtype: 'approval',
          source: 'cdp',
          conversationId: ws.activeConversationId,
          conversationTitle: ws.title,
          summary: approvalSummary
        });
      } else if (!approvalVisible) {
        state.lastApprovalVisible = false;
      }
    } catch {
      // Ignore scan error
    }
  }

  function scheduleScan() {
    if (state.disposed) return;
    if (state.scanTimer) clearTimeout(state.scanTimer);
    state.scanTimer = setTimeout(scanApprovalPrompts, 350);
  }

  function handleFocusOrReturn() {
    if (state.disposed) return;
    if (state.config.local?.dismissOnFocus !== false) {
      dismissNotifications({});
      postToBridge('/dismiss', { reason: 'window_focus' });
    }
  }

  const onFocus = () => handleFocusOrReturn();
  const onVisibility = () => {
    if (document.visibilityState === 'visible' && document.hasFocus()) {
      handleFocusOrReturn();
    }
  };

  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);

  const titleEl = document.querySelector('title');
  const titleObserver = titleEl
    ? new MutationObserver(() => {
        if (state.badgePrefix && !document.title.startsWith(state.badgePrefix)) {
          applyTitleBadge();
        }
      })
    : null;
  if (titleObserver && titleEl) {
    titleObserver.observe(titleEl, { childList: true, characterData: true, subtree: true });
  }

  const bodyObserver = document.body
    ? new MutationObserver(() => scheduleScan())
    : null;
  if (bodyObserver && document.body) {
    bodyObserver.observe(document.body, { childList: true, subtree: true });
  }

  installDuplicateGuard();

  window.__agyNotifyProbe = {
    version: '1.2.0',
    configure({ bridgeUrl, bridgeToken, config }) {
      if (bridgeUrl) state.bridgeUrl = bridgeUrl;
      if (bridgeToken) state.bridgeToken = bridgeToken;
      if (config) state.config = config;
      return { ok: true };
    },
    getWindowState,
    showNotification,
    dismissNotifications,
    focusConversation,
    setTitleBadge(prefix) {
      state.badgePrefix = String(prefix || '');
      applyTitleBadge();
      return { ok: true };
    }
  };

  window.__agyNotifyProbeCleanup = () => {
    state.disposed = true;
    if (state.scanTimer) clearTimeout(state.scanTimer);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
    titleObserver?.disconnect();
    bodyObserver?.disconnect();
    dismissNotifications({});
    restoreDuplicateGuard();
    delete window.__agyNotifyProbe;
    delete window.__agyNotifyProbeCleanup;
  };
})();
