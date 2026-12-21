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
        autoDismissSeconds: 10,
        titleBadge: true,
        suppressBuiltinDuplicates: true
      }
    },
    badgePrefix: '',
    baseTitle: document.title || 'Antigravity',
    activeNotifications: new Map(), // tag -> { notif, timer, conversationId }
    activeAudio: null,
    lastSoundAt: 0,
    lastSoundFile: '',
    lastForegroundNotifyAt: 0,
    lastApprovalVisible: false,
    lastApprovalKey: '',
    seenWaitingSteps: new Set(),
    trajectoriesSeeded: false,
    trajectoryPollInFlight: false,
    trajectoryTimer: null,
    scanTimer: null,
    disposed: false
  };

  const KNOWN_PREFIXES = ['需要你·', '完成·', '出错·', 'Needs you · ', 'Done · ', 'Error · '];
  const SOUND_FILES = {
    needs_you: '/antigravityActionRequired.mp3',
    error: '/antigravityActionRequired.mp3',
    reply_finished: '/antigravityCascadeDone.mp3'
  };
  const BUILTIN_AGENT_SOUND_RE = /(?:^|\/)antigravity(?:CascadeDone|ActionRequired)\.mp3(?:$|\?)/i;
  const SOUND_COOLDOWN_MS = 2000;
  const soundBlobCache = new Map(); // url -> Blob
  const cachedSoundFiles = new Set();
  const rawFetch =
    typeof window.__agyNotifyOrigFetch === 'function'
      ? window.__agyNotifyOrigFetch
      : typeof window.fetch === 'function'
        ? window.fetch.bind(window)
        : typeof fetch === 'function'
          ? fetch
          : null;

  function resolveSoundFile(category) {
    return SOUND_FILES[category] || SOUND_FILES.reply_finished;
  }

  function stopActiveAudio() {
    if (!state.activeAudio) return;
    try {
      state.activeAudio.pause?.();
      state.activeAudio.currentTime = 0;
    } catch {}
    state.activeAudio = null;
  }

  async function playAntigravitySound(category) {
    if (typeof Audio !== 'function' || !rawFetch) {
      return { played: false, soundFile: '' };
    }
    const soundFile = resolveSoundFile(category);
    const now = Date.now();
    if (state.lastSoundFile === soundFile && now - state.lastSoundAt < SOUND_COOLDOWN_MS) {
      return { played: true, soundFile, throttled: true };
    }
    let objectUrl = '';
    let audio = null;
    try {
      let blob = soundBlobCache.get(soundFile);
      if (!blob) {
        const res = await rawFetch(soundFile);
        if (!res || !res.ok) return { played: false, soundFile };
        blob = await res.blob();
        soundBlobCache.set(soundFile, blob);
        if (!cachedSoundFiles.has(soundFile) && typeof blob?.arrayBuffer === 'function') {
          cachedSoundFiles.add(soundFile);
          void blob
            .arrayBuffer()
            .then((ab) => {
              if (!ab || ab.byteLength === 0 || ab.byteLength > 512 * 1024) return;
              const bytes = new Uint8Array(ab);
              let bin = '';
              for (let i = 0; i < bytes.length; i += 8192) {
                bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
              }
              if (typeof btoa === 'function') {
                postToBridge('/cache-sound', { soundFile, base64: btoa(bin) });
              }
            })
            .catch(() => {});
        }
      }
      let src = soundFile;
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        objectUrl = URL.createObjectURL(blob);
        src = objectUrl;
      }
      stopActiveAudio();
      audio = new Audio(src);
      audio.volume = 1;
      state.activeAudio = audio;
      state.lastSoundAt = Date.now();
      state.lastSoundFile = soundFile;
      const revoke = () => {
        if (state.activeAudio === audio) {
          state.activeAudio = null;
        }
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
      if (state.activeAudio === audio) {
        state.activeAudio = null;
      }
      state.lastSoundAt = 0;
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

      const selectedRow = document.querySelector(
        '[data-testid="conversation-row-sidebar"][data-selected="true"][data-cascade-id]'
      );
      if (selectedRow) {
        const cascadeId = String(selectedRow.getAttribute('data-cascade-id') || '').trim();
        if (cascadeId) return cascadeId;
      }

      const cleanTitle = stripBadge(document.title).trim();
      if (cleanTitle && typeof document.querySelectorAll === 'function') {
        const convLinks = document.querySelectorAll('a[href*="/c/"]');
        for (const el of convLinks) {
          if (!isElementVisible(el)) continue;
          const label = String(el.getAttribute?.('aria-label') || '').trim();
          if (!label) continue;
          if (cleanTitle === label || cleanTitle.startsWith(`${label} - `) || cleanTitle.startsWith(`${label} · `)) {
            const href = el.getAttribute?.('href') || '';
            const m = href.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
            if (m) return m[0];
          }
        }
      }
    } catch {
      // Ignore DOM/location read errors
    }
    return '';
  }

  function resolveCsrfToken() {
    const fromCfg = window.__APP_CONFIG__?.csrfToken;
    if (fromCfg) return String(fromCfg);
    try {
      return String(window.localStorage?.getItem?.('agy_session_csrf_token') || '');
    } catch {
      return '';
    }
  }

  async function getConversationMeta(conversationId) {
    const id = String(conversationId || '').trim();
    if (!id) return null;

    let title = '';
    let isSubagent = false;

    if (rawFetch) {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 450) : null;
      try {
        const csrf = resolveCsrfToken();
        const res = await rawFetch('/product.v1.ConversationService/GetConversation', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            ...(csrf
              ? {
                  'x-antigravity-csrf-token': csrf,
                  'x-codeium-csrf-token': csrf
                }
              : {})
          },
          body: JSON.stringify({ conversationId: id }),
          ...(controller ? { signal: controller.signal } : {})
        });
        if (res && res.ok && typeof res.json === 'function') {
          const data = await res.json();
          const conv = data?.conversation || data;
          const rawTitle = conv?.annotations?.title || conv?.state?.summary || '';
          title = String(rawTitle).replace(/\s+/g, ' ').trim().slice(0, 60);
          const parentId = String(conv?.metadata?.parentConversationId || '').trim();
          if (parentId && parentId !== id) {
            isSubagent = true;
          }
        }
      } catch {
        // Fall through to DOM sidebar fallback
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    if (!title) {
      try {
        const safeId = escapeSelectorVal(id);
        const el = document.querySelector(`a[href*="/c/${safeId}"]`);
        const label = String(el?.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
        if (label) {
          title = label.slice(0, 60);
        }
      } catch {
        // Ignore DOM fallback errors
      }
    }

    if (!title && !isSubagent) return null;
    return { title, isSubagent };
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
    if (!state.bridgeUrl || !state.bridgeToken || !rawFetch) return;
    try {
      void rawFetch(`${state.bridgeUrl}${route}`, {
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
      const selector = `[data-conversation-id="${safeId}"], button[data-conversation-id="${safeId}"], [data-cascade-id="${safeId}"] a, a[href*="/c/${safeId}"], a[href*="${safeId}"], [data-id="${safeId}"]`;
      const el = document.querySelector(selector);
      if (el && typeof el.click === 'function') {
        el.click();
        return true;
      }
      if (typeof window.history?.pushState === 'function' && typeof window.dispatchEvent === 'function') {
        const targetPath = `/c/${conversationId}`;
        if (location.pathname !== targetPath) {
          window.history.pushState({}, '', targetPath);
          if (typeof PopStateEvent === 'function') {
            window.dispatchEvent(new PopStateEvent('popstate'));
          }
          return true;
        }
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
      skipPopup = false,
      preferWebNotification = false,
      shownWhileFocused = false,
      category = 'reply_finished',
      tag = `an_${Date.now()}`,
      conversationId = '',
      autoDismissMode = 'both',
      autoDismissSeconds = 10,
      titlePrefix = ''
    } = payload;

    const isFocusedNow = Boolean(shownWhileFocused || document.hasFocus());
    if (isFocusedNow) {
      state.lastForegroundNotifyAt = Date.now();
    }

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

    if (skipPopup) {
      return {
        ok: true,
        transport: 'builtin_deferred',
        sound: soundOutcome,
        soundFile
      };
    }

    // Prefer Antigravity's built-in Electron Notification bridge so popups match native style & click-to-jump
    const nativeApi = window.nativeNotifications;
    const rawSend = nativeApi?.__agyNotifyOrigSend || nativeApi?.send;
    if (!preferWebNotification && typeof rawSend === 'function') {
      try {
        await rawSend.call(nativeApi, {
          title,
          body,
          silent: effectiveSilent,
          payload: conversationId
            ? { cascadeId: conversationId, conversationId, source: 'agy-notify' }
            : { source: 'agy-notify' }
        });
        return {
          ok: true,
          transport: 'electron_native',
          sound: soundOutcome,
          soundFile
        };
      } catch {
        // Fall through to Web Notification API
      }
    }

    const useTimed = autoDismissMode === 'timed' || autoDismissMode === 'both';

    // Fallback to Web Notification API when native bridge is unavailable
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

          state.activeNotifications.set(tag, {
            notif,
            timer,
            conversationId,
            shownWhileFocused: isFocusedNow
          });
          return {
            ok: true,
            transport: 'web_notification',
            sound: soundOutcome,
            soundFile
          };
        }
      } catch {
        // Ignore Web Notification failure
      }
    }

    return { ok: false, error: 'no_renderer_notification_api' };
  }

  // Suppress Antigravity's built-in duplicate chimes/toasts when agy-notify handles local notifications
  function installDuplicateGuard() {
    const api = window.nativeNotifications;
    if (api && typeof api.send === 'function' && !api.__agyNotifyWrapped && !Object.isFrozen(api)) {
      try {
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
      } catch {
        // Ignore frozen Electron contextBridge object
      }
    }

    if (typeof window.fetch === 'function' && !window.__agyNotifyFetchWrapped) {
      const origFetch = window.fetch.bind(window);
      window.__agyNotifyOrigFetch = origFetch;
      window.__agyNotifyFetchWrapped = true;
      window.fetch = function patchedFetch(input, init) {
        try {
          const urlStr =
            typeof input === 'string'
              ? input
              : input && typeof input.url === 'string'
                ? input.url
                : String(input || '');
          const shouldSuppress =
            BUILTIN_AGENT_SOUND_RE.test(urlStr) &&
            Boolean(state.config.enabled) &&
            Boolean(state.config.local?.enabled) &&
            Boolean(state.config.local?.suppressBuiltinDuplicates);
          if (shouldSuppress) {
            if (/actionRequired/i.test(urlStr) && !state.disposed) {
              void pollWaitingTrajectories({ fromSignal: true });
            }
            const res =
              typeof Response === 'function'
                ? new Response(null, { status: 409 })
                : { ok: false, status: 409 };
            return Promise.resolve(res);
          }
        } catch {
          // Fall through to original fetch on unexpected input
        }
        return origFetch(input, init);
      };
    }
  }

  function restoreDuplicateGuard() {
    const api = window.nativeNotifications;
    if (api && api.__agyNotifyWrapped && api.__agyNotifyOrigSend) {
      try {
        api.send = api.__agyNotifyOrigSend;
        delete api.__agyNotifyWrapped;
        delete api.__agyNotifyOrigSend;
      } catch {
        // Ignore frozen object
      }
    }
    if (window.__agyNotifyFetchWrapped && typeof window.__agyNotifyOrigFetch === 'function') {
      window.fetch = window.__agyNotifyOrigFetch;
      delete window.__agyNotifyFetchWrapped;
      delete window.__agyNotifyOrigFetch;
    }
  }

  const STRONG_APPROVAL_RE =
    /^(Always Allow|Allow Once|Allow for This Conversation|Allow This Conversation|Allow in This Workspace|Run Command|Approve|Approve\s*&\s*proceed|Permit|Accept All|Yes,\s*(?:and\s+)?(?:always\s+)?allow\b.*|Yes,\s*save\s+rule\b.*|总是允许|始终允许.*|允许一次|允许本次|本次对话允许|批准|批准并继续|同意执行|允许执行|全部接受|是[，,]\s*(?:仅|并)?(?:始终)?允许.*|是[，,]\s*(?:在此|全局).*)$/i;
  const CONTEXTUAL_APPROVAL_RE =
    /^(Allow|Run|Proceed|Accept|Confirm|允许|执行|继续|运行|接受|确认|继续执行)$/i;
  const REJECT_SIBLING_RE =
    /^(Reject|Deny|Decline|Cancel|Skip|Don't Allow|Do Not Allow|Dismiss|拒绝|不允许|取消|跳过)$/i;
  const ALLOW_ONCE_PRIORITY_RE =
    /^(Allow Once|Allow for This Conversation|Allow This Conversation|Run Command|Approve\s*&\s*proceed|Yes,\s*allow(?:\s+(?:this\s+time|for\s+this\s+task|for\s+this\s+conversation|in\s+this\s+conversation|this\s+download|downloads\s+from\b.*\b(?:for\s+this\s+run|in\s+this\s+conversation)))?|允许一次|允许本次|本次对话允许|允许执行|同意执行|批准并继续|是[，,]\s*仅允许这一次|是[，,]\s*允许|是[，,]\s*在此(?:对话|任务)中允许.*|是[，,]\s*在本次运行中允许.*)$/i;
  const ALLOW_ONCE_RE =
    /^(Allow Once|Allow for This Conversation|Allow This Conversation|Run Command|Allow|Run|Approve|Approve\s*&\s*proceed|Permit|Proceed|Accept|Confirm|Yes,\s*allow(?:\s+(?:this\s+time|for\s+this\s+task|for\s+this\s+conversation|in\s+this\s+conversation|this\s+download|downloads\s+from\b.*\b(?:for\s+this\s+run|in\s+this\s+conversation)))?|允许一次|允许本次|本次对话允许|允许执行|同意执行|批准并继续|批准|允许|执行|继续|运行|接受|确认|继续执行|是[，,]\s*仅允许这一次|是[，,]\s*允许|是[，,]\s*在此(?:对话|任务)中允许.*|是[，,]\s*在本次运行中允许.*)$/i;
  const DISALLOWED_ALLOW_RE =
    /always\s+allow|globally|in\s+this\s+project|workspace|save\s+rule\s+(?:for\s+.+\s+)?globally|总是允许|始终允许|全局|此项目|工作区/i;
  const CHAT_INPUT_SELECTOR =
    '[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"], [data-lexical-editor="true"][contenteditable="true"], [aria-label="Message input"][contenteditable="true"], [contenteditable="true"][role="combobox"], [contenteditable="true"][role="textbox"], textarea[aria-label*="Message" i], textarea';

  function isElementDisabled(el) {
    if (!el) return true;
    return Boolean(el.disabled) || el.getAttribute?.('aria-disabled') === 'true';
  }

  function isSubagentApprovalButton(el) {
    if (!el) return false;
    const tid = el.getAttribute?.('data-testid');
    if (tid === 'subagent-approve' || tid === 'subagent-deny') return true;
    if (typeof el.closest === 'function' && el.closest('[data-testid="subagent-node"]')) {
      return true;
    }
    return false;
  }

  function normalizeButtonLabel(txt) {
    return String(txt || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\d+\s+/, '')
      .replace(
        /^\d+(?=(?:Yes,|Allow|Always|Deny|Reject|Skip|Run|Approve|Proceed|Accept|Confirm|是[，,]|允许|总是|始终|拒绝|跳过|运行|批准|接受|确认|继续))/i,
        ''
      )
      .trim();
  }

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
        if (sib === btn || !isElementVisible(sib) || isElementDisabled(sib) || isSubagentApprovalButton(sib)) continue;
        const sibTxt = normalizeButtonLabel(sib.textContent);
        if (sibTxt && sibTxt.length <= 160 && REJECT_SIBLING_RE.test(sibTxt)) {
          return cur;
        }
      }
      cur = cur.parentElement || null;
    }
    return null;
  }

  function extractApprovalSummary(btn, container, matchedText) {
    const scope = container || btn?.parentElement || null;
    if (!scope) return '';
    if (typeof scope.querySelector === 'function') {
      const targetEditor = scope.querySelector('[data-testid="permission-target-editor"]');
      if (targetEditor) {
        const val = String(targetEditor.value ?? targetEditor.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        if (val) return val.length > 120 ? val.slice(0, 119) + '…' : val;
      }
      const triggerCmd = scope.querySelector('[data-testid="permission-trigger-command"]');
      if (triggerCmd) {
        const val = String(triggerCmd.textContent || '')
          .replace(/^Command:\s*/i, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (val) return val.length > 120 ? val.slice(0, 119) + '…' : val;
      }
      const permTitle = scope.querySelector('[data-testid="permission-title"]');
      if (permTitle) {
        const val = String(permTitle.textContent || '').replace(/\s+/g, ' ').trim();
        if (val && val !== matchedText) return val.length > 120 ? val.slice(0, 119) + '…' : val;
      }
    }
    if (typeof scope.querySelectorAll !== 'function') return '';
    const candidates = scope.querySelectorAll('code, pre, h1, h2, h3, h4, [role="heading"], p');
    for (const node of candidates) {
      const text = String(node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text === matchedText) continue;
      return text.length > 120 ? text.slice(0, 119) + '…' : text;
    }
    return '';
  }

  function isInsideSeenContainer(node, seenContainers) {
    let cur = node;
    while (cur) {
      if (seenContainers.has(cur)) return true;
      cur = cur.parentElement || null;
    }
    return false;
  }

  function findPermissionDockContainer(titleEl) {
    if (titleEl && typeof titleEl.closest === 'function') {
      const dock = titleEl.closest('.no-focus-agent-input');
      if (
        dock &&
        typeof dock.querySelector === 'function' &&
        (dock.querySelector('[data-testid="interaction-continue-button"]') ||
          dock.querySelector('[data-testid="interaction-skip-button"]'))
      ) {
        return dock;
      }
    }
    let cur = titleEl?.parentElement || null;
    for (let depth = 0; cur && depth < 16; depth++) {
      if (cur === document.body || cur === document.documentElement) break;
      if (typeof cur.querySelector === 'function') {
        const hasBtn =
          cur.querySelector('[data-testid="interaction-continue-button"]') ||
          cur.querySelector('[data-testid="interaction-skip-button"]');
        if (hasBtn) return cur;
      }
      cur = cur.parentElement || null;
    }
    return null;
  }

  function collectApprovalCards({ ignoreVisibility = false } = {}) {
    const cards = [];
    const seenContainers = new Set();
    const checkVis = (el) => (ignoreVisibility ? Boolean(el) : isElementVisible(el));

    // 1. Antigravity 2.38.0+ inline-permission-card
    const inlineCards = document.querySelectorAll('[data-testid="inline-permission-card"]') || [];
    for (const card of inlineCards) {
      if (!checkVis(card) || seenContainers.has(card)) continue;
      const decisionNodes =
        typeof card.querySelectorAll === 'function'
          ? card.querySelectorAll(
              '[data-testid^="inline-permission-scope-"], [data-testid="inline-permission-deny"]'
            ) || []
          : [];
      let hasActiveDecision = false;
      for (const node of decisionNodes) {
        if (checkVis(node) && !isElementDisabled(node)) {
          hasActiveDecision = true;
          break;
        }
      }
      if (!hasActiveDecision) continue;
      seenContainers.add(card);
      cards.push({
        container: card,
        isInlinePermissionCard: true,
        isPermissionDock: false,
        summary: extractApprovalSummary(null, card, '')
      });
    }

    // 2. Antigravity 2.38.0+ main chat permission dock (vid + uid)
    const permTitles = document.querySelectorAll('[data-testid="permission-title"]') || [];
    for (const titleEl of permTitles) {
      if (!checkVis(titleEl) || isInsideSeenContainer(titleEl, seenContainers)) continue;
      let dock = findPermissionDockContainer(titleEl);
      if (!dock && typeof document.querySelector === 'function') {
        const docBtn =
          document.querySelector('[data-testid="interaction-continue-button"]') ||
          document.querySelector('[data-testid="interaction-skip-button"]');
        if (docBtn && checkVis(docBtn) && !isElementDisabled(docBtn)) {
          dock = document;
        }
      }
      if (!dock || seenContainers.has(dock)) continue;
      const contBtn = dock.querySelector?.('[data-testid="interaction-continue-button"]');
      const skipBtn = dock.querySelector?.('[data-testid="interaction-skip-button"]');
      const hasActive =
        (contBtn && checkVis(contBtn) && !isElementDisabled(contBtn)) ||
        (skipBtn && checkVis(skipBtn) && !isElementDisabled(skipBtn));
      if (!hasActive) continue;
      seenContainers.add(dock);
      cards.push({
        container: dock,
        isInlinePermissionCard: false,
        isPermissionDock: true,
        summary: extractApprovalSummary(null, dock, '')
      });
    }

    // 3. Legacy / generic button-based approval cards
    const buttons = document.querySelectorAll('button, [role="button"]') || [];
    for (const btn of buttons) {
      if (!checkVis(btn) || isElementDisabled(btn) || isSubagentApprovalButton(btn)) continue;
      if (isInsideSeenContainer(btn, seenContainers)) continue;
      const txt = normalizeButtonLabel(btn.textContent);
      if (!txt || txt.length > 160) continue;
      let container = null;
      if (STRONG_APPROVAL_RE.test(txt)) {
        container = findApprovalContainer(btn) || btn.parentElement || document;
      } else if (CONTEXTUAL_APPROVAL_RE.test(txt)) {
        container = findApprovalContainer(btn);
      }
      if (container && !seenContainers.has(container)) {
        seenContainers.add(container);
        cards.push({
          container,
          isInlinePermissionCard: false,
          isPermissionDock: false,
          summary: extractApprovalSummary(btn, container, txt)
        });
      }
    }
    return cards;
  }

  function pickButtonInScope(scope, re, disallowRe = null, { ignoreVisibility = false } = {}) {
    const checkVis = (el) => (ignoreVisibility ? Boolean(el) : isElementVisible(el));
    const list =
      scope && typeof scope.querySelectorAll === 'function'
        ? scope.querySelectorAll('button, [role="button"]') || []
        : [];
    for (const btn of list) {
      if (!checkVis(btn) || isElementDisabled(btn) || isSubagentApprovalButton(btn)) continue;
      const txt = normalizeButtonLabel(btn.textContent);
      if (!txt || txt.length > 160) continue;
      if (disallowRe && disallowRe.test(txt)) continue;
      if (re.test(txt)) return { btn, txt };
    }
    return null;
  }

  function pickInlineDecisionElement(container, decision, { ignoreVisibility = false } = {}) {
    if (!container || typeof container.querySelector !== 'function') return null;
    const checkVis = (el) => (ignoreVisibility ? Boolean(el) : isElementVisible(el));
    const selectors =
      decision === 'reject'
        ? ['[data-testid="inline-permission-deny"]']
        : [
            '[data-testid="inline-permission-scope-1"]', // PermissionScope.ONCE
            '[data-testid="inline-permission-scope-2"]'  // PermissionScope.CONVERSATION fallback (never WORKSPACE/GLOBAL/PROJECT)
          ];
    for (const sel of selectors) {
      const el = container.querySelector(sel);
      if (!el || !checkVis(el) || isElementDisabled(el)) continue;
      if (decision !== 'reject' && sel.endsWith('-2"]')) {
        const label = normalizeButtonLabel(el.textContent);
        if (DISALLOWED_ALLOW_RE.test(label)) continue;
      }
      const txt = normalizeButtonLabel(el.textContent) || sel;
      return { btn: el, txt };
    }
    return null;
  }

  function clickPermissionDockAction(container, decision, { ignoreVisibility = false } = {}) {
    if (!container || typeof container.querySelector !== 'function') {
      return { ok: false, reason: 'approval_button_not_found' };
    }
    const checkVis = (el) => (ignoreVisibility ? Boolean(el) : isElementVisible(el));
    if (decision === 'reject') {
      const skipBtn = container.querySelector('[data-testid="interaction-skip-button"]');
      if (skipBtn && checkVis(skipBtn) && !isElementDisabled(skipBtn) && typeof skipBtn.click === 'function') {
        skipBtn.click();
        state.lastApprovalVisible = false;
        state.lastApprovalKey = '';
        return { ok: true, clickedText: normalizeButtonLabel(skipBtn.textContent) || 'Skip' };
      }
      return { ok: false, reason: 'approval_button_not_found' };
    }

    const opt1 = container.querySelector('[data-testid="ask-question-option"][data-option-id="1"]');
    if (opt1) {
      const textNode = opt1.querySelector?.('[data-testid="ask-question-option-text"]') || opt1;
      const optLabel = normalizeButtonLabel(textNode.textContent);
      if (optLabel && DISALLOWED_ALLOW_RE.test(optLabel)) {
        return { ok: false, reason: 'disallowed_allow_scope' };
      }
    }

    const continueBtn = container.querySelector('[data-testid="interaction-continue-button"]');
    if (!continueBtn || !checkVis(continueBtn) || isElementDisabled(continueBtn)) {
      return { ok: false, reason: 'approval_button_not_found' };
    }

    const radio = opt1?.querySelector?.('input[type="radio"], input[type="checkbox"], input');
    const isChecked = radio ? Boolean(radio.checked) : true;
    if (!isChecked && opt1) {
      const targetToClick = radio && typeof radio.click === 'function' ? radio : opt1;
      if (typeof targetToClick.click === 'function') {
        targetToClick.click();
        return new Promise((resolve) => {
          setTimeout(() => {
            try {
              if (!isElementDisabled(continueBtn) && typeof continueBtn.click === 'function') {
                continueBtn.click();
                state.lastApprovalVisible = false;
                state.lastApprovalKey = '';
                resolve({ ok: true, clickedText: normalizeButtonLabel(continueBtn.textContent) || 'Submit' });
                return;
              }
            } catch {}
            resolve({ ok: false, reason: 'approval_button_not_found' });
          }, 60);
        });
      }
    }

    if (typeof continueBtn.click === 'function') {
      continueBtn.click();
      state.lastApprovalVisible = false;
      state.lastApprovalKey = '';
      return { ok: true, clickedText: normalizeButtonLabel(continueBtn.textContent) || 'Submit' };
    }
    return { ok: false, reason: 'approval_button_not_found' };
  }

  function buildApprovalDiagnostics(cardsFound = 0) {
    const q = typeof document.querySelector === 'function' ? (s) => document.querySelector(s) : () => null;
    return {
      activeConversationId: extractActiveConversationId(),
      hasPermTitle: Boolean(q('[data-testid="permission-title"]')),
      hasInlineCard: Boolean(q('[data-testid="inline-permission-card"]')),
      hasContinueBtn: Boolean(q('[data-testid="interaction-continue-button"]')),
      hasSkipBtn: Boolean(q('[data-testid="interaction-skip-button"]')),
      cardsFound
    };
  }

  function clickApprovalAction({ decision = 'allow_once', expectedSummary = '' } = {}) {
    try {
      let ignoreVisibility = false;
      let cards = collectApprovalCards();
      if (cards.length === 0) {
        cards = collectApprovalCards({ ignoreVisibility: true });
        ignoreVisibility = true;
      }
      if (cards.length === 0) {
        return {
          ok: false,
          reason: 'approval_button_not_found',
          diagnostics: buildApprovalDiagnostics(0)
        };
      }
      let targetCard = cards[0];
      const needle = String(expectedSummary || '').trim().slice(0, 40);
      if (needle) {
        const matched = cards.find((c) => c.summary && c.summary.includes(needle));
        if (matched) targetCard = matched;
      }

      if (targetCard.isPermissionDock) {
        return clickPermissionDockAction(targetCard.container, decision, { ignoreVisibility });
      }

      let match = null;
      if (targetCard.isInlinePermissionCard) {
        match = pickInlineDecisionElement(targetCard.container, decision, { ignoreVisibility });
      }
      if (!match) {
        if (decision === 'reject') {
          match = pickButtonInScope(targetCard.container, REJECT_SIBLING_RE, null, { ignoreVisibility });
        } else {
          match =
            pickButtonInScope(targetCard.container, ALLOW_ONCE_PRIORITY_RE, DISALLOWED_ALLOW_RE, {
              ignoreVisibility
            }) ||
            pickButtonInScope(targetCard.container, ALLOW_ONCE_RE, DISALLOWED_ALLOW_RE, {
              ignoreVisibility
            });
        }
      }

      if (match && typeof match.btn.click === 'function') {
        match.btn.click();
        state.lastApprovalVisible = false;
        state.lastApprovalKey = '';
        return { ok: true, clickedText: match.txt };
      }
      return {
        ok: false,
        reason: 'approval_button_not_found',
        diagnostics: buildApprovalDiagnostics(cards.length)
      };
    } catch (err) {
      return { ok: false, reason: err?.message || 'click_failed' };
    }
  }

  function focusChatInput() {
    try {
      window.focus();
      const candidates = document.querySelectorAll(CHAT_INPUT_SELECTOR);
      for (const el of candidates) {
        if (!isElementVisible(el)) continue;
        if (typeof el.focus === 'function') el.focus();
        try {
          if (
            typeof window.getSelection === 'function' &&
            typeof document.createRange === 'function' &&
            el.tagName !== 'TEXTAREA' &&
            el.tagName !== 'INPUT'
          ) {
            const range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            const sel = window.getSelection();
            sel?.removeAllRanges?.();
            sel?.addRange?.(range);
          }
        } catch {}
        return { ok: true, tag: el.tagName || 'DIV' };
      }
      return { ok: false, reason: 'chat_input_not_found' };
    } catch (err) {
      return { ok: false, reason: err?.message || 'focus_input_failed' };
    }
  }

  // Detect live approval prompt cards in the Antigravity UI (edge-triggered 0 -> 1 or card summary change)
  function scanApprovalPrompts() {
    if (state.disposed || !state.config.enabled) return;
    try {
      const cards = collectApprovalCards();
      const approvalVisible = cards.length > 0;
      const approvalSummary = approvalVisible ? cards[0].summary || '' : '';
      const approvalKey = approvalVisible ? `${cards.length}:${approvalSummary || 'approval'}` : '';
      if (approvalVisible && (!state.lastApprovalVisible || approvalKey !== state.lastApprovalKey)) {
        state.lastApprovalVisible = true;
        state.lastApprovalKey = approvalKey;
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
        state.lastApprovalKey = '';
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
    if (
      state.config.local?.quietPolicy === 'always' &&
      Date.now() - state.lastForegroundNotifyAt < 4000
    ) {
      return;
    }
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

  function extractWaitingStepPermission(step = {}) {
    const ri = step?.requestedInteraction;
    if (!ri || typeof ri !== 'object') return null;
    if (ri.permission && typeof ri.permission === 'object') return ri.permission;
    if (ri.interaction?.permission && typeof ri.interaction.permission === 'object') {
      return ri.interaction.permission;
    }
    if (ri.interaction?.value && typeof ri.interaction.value === 'object') {
      return ri.interaction.value;
    }
    return null;
  }

  function extractWaitingStepSummary(step = {}) {
    const perm = extractWaitingStepPermission(step);
    const wf = perm?.workflowCall;
    const target = perm?.resource?.target || '';
    const wfSummary = wf
      ? wf.toolName && target
        ? `${wf.toolName}: ${target}`
        : target || wf.toolName || wf.workflowDescription || ''
      : '';
    const raw =
      wfSummary ||
      target ||
      step?.runCommand?.commandLine ||
      step?.openBrowserUrl?.url ||
      perm?.actionDescription ||
      '';
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    return text.length > 120 ? text.slice(0, 119) + '…' : text;
  }

  async function pollWaitingTrajectories({ fromSignal = false } = {}) {
    if (state.disposed || !state.config.enabled || state.trajectoryPollInFlight || !rawFetch) {
      return { ok: false, skipped: true };
    }
    const csrf = resolveCsrfToken();
    if (!csrf) {
      return { ok: false, skipped: true, reason: 'missing_csrf' };
    }

    state.trajectoryPollInFlight = true;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 800) : null;
    try {
      const res = await rawFetch('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrf,
          'x-antigravity-csrf-token': csrf
        },
        body: '{}',
        ...(controller ? { signal: controller.signal } : {})
      });
      if (!res || !res.ok || typeof res.json !== 'function') {
        return { ok: false };
      }
      const data = await res.json();
      const summaries = data?.trajectorySummaries;
      if (!summaries || typeof summaries !== 'object') {
        return { ok: true, emitted: 0 };
      }

      const activeKeys = new Set();
      const pendingNew = [];
      for (const [cascadeId, traj] of Object.entries(summaries)) {
        if (!traj || typeof traj !== 'object') continue;
        const waiting = Array.isArray(traj.waitingSteps) ? traj.waitingSteps : [];
        if (waiting.length === 0) continue;
        const isActiveStatus =
          traj.status === 'CASCADE_RUN_STATUS_RUNNING' ||
          traj.status === 'CASCADE_RUN_STATUS_BUSY' ||
          Boolean(traj.hasActiveChildren) ||
          waiting.length > 0;
        if (!isActiveStatus) continue;

        for (const ws of waiting) {
          const stepIdx = ws?.stepIndex ?? ws?.step_index ?? 0;
          const perm = extractWaitingStepPermission(ws?.step);
          const callIdx = perm?.workflowCall?.callIndex;
          const key = callIdx != null ? `${cascadeId}:${stepIdx}:${callIdx}` : `${cascadeId}:${stepIdx}`;
          activeKeys.add(key);
          if (!state.seenWaitingSteps.has(key)) {
            pendingNew.push({ key, cascadeId, traj, ws });
          }
        }
      }

      for (const oldKey of state.seenWaitingSteps) {
        if (!activeKeys.has(oldKey)) {
          state.seenWaitingSteps.delete(oldKey);
        }
      }

      if (!state.trajectoriesSeeded && !fromSignal) {
        for (const item of pendingNew) {
          state.seenWaitingSteps.add(item.key);
        }
        state.trajectoriesSeeded = true;
        return { ok: true, seeded: pendingNew.length, emitted: 0 };
      }

      state.trajectoriesSeeded = true;
      let emitted = 0;
      for (const item of pendingNew) {
        state.seenWaitingSteps.add(item.key);
        const step = item.ws?.step || {};
        if (step.askQuestion) continue;

        let title = String(item.traj.annotations?.title || item.traj.summary || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60);
        if (!title) {
          try {
            const safeId = escapeSelectorVal(item.cascadeId);
            const el = document.querySelector(`a[href*="/c/${safeId}"]`);
            title = String(el?.getAttribute?.('aria-label') || '')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 60);
          } catch {}
        }
        const parentId = String(item.traj.trajectoryMetadata?.parentConversationId || '').trim();
        const isSubagent = Boolean(parentId && parentId !== item.cascadeId);

        postToBridge('/event', {
          category: 'needs_you',
          subtype: 'approval',
          source: 'cdp:trajectories',
          conversationId: item.cascadeId,
          conversationTitle: title,
          isSubagent,
          summary: extractWaitingStepSummary(step)
        });
        emitted += 1;
      }

      return { ok: true, emitted };
    } catch {
      return { ok: false };
    } finally {
      if (timer) clearTimeout(timer);
      state.trajectoryPollInFlight = false;
    }
  }

  async function probeAudioUrl(url) {
    if (!rawFetch) return false;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 1500) : null;
    try {
      let res = await rawFetch(url, {
        method: 'HEAD',
        ...(controller ? { signal: controller.signal } : {})
      });
      if (res && res.status === 405) {
        res = await rawFetch(url, {
          method: 'GET',
          ...(controller ? { signal: controller.signal } : {})
        });
      }
      return Boolean(res && res.ok);
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function runRuntimeSelfCheck() {
    const csrf = resolveCsrfToken();
    const hasChatInput = Boolean(document.querySelector?.(CHAT_INPUT_SELECTOR));
    const [audioActionRequiredOk, audioCascadeDoneOk] = await Promise.all([
      probeAudioUrl('/antigravityActionRequired.mp3'),
      probeAudioUrl('/antigravityCascadeDone.mp3')
    ]);

    let trajectoriesRpcOk = false;
    if (rawFetch && csrf) {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 1500) : null;
      try {
        const res = await rawFetch('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-codeium-csrf-token': csrf,
            'x-antigravity-csrf-token': csrf
          },
          body: '{}',
          ...(controller ? { signal: controller.signal } : {})
        });
        trajectoriesRpcOk = Boolean(res && res.ok);
      } catch {
        trajectoriesRpcOk = false;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    let antigravityVersion = '';
    try {
      const rawCfgVer = window.__APP_CONFIG__?.appVersion || window.__APP_CONFIG__?.version;
      const cfgVer = typeof rawCfgVer === 'string' ? rawCfgVer.trim() : '';
      if (cfgVer) {
        antigravityVersion = cfgVer;
      } else {
        const uaMatch = String(navigator?.userAgent || '').match(
          /Antigravity\/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/i
        );
        if (uaMatch) antigravityVersion = uaMatch[1];
      }
    } catch {
      antigravityVersion = '';
    }

    return {
      ok: true,
      hasHostApi: isHostApp,
      hasCsrfToken: Boolean(csrf),
      hasChatInput,
      audioActionRequiredOk,
      audioCascadeDoneOk,
      trajectoriesRpcOk,
      antigravityVersion
    };
  }

  async function refreshMcpServer(serverName = 'agy-notify_notify') {
    if (!rawFetch) return { ok: false, status: 0 };
    const csrf = resolveCsrfToken();
    if (!csrf) return { ok: false, status: 0 };
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
    try {
      const res = await rawFetch('/exa.language_server_pb.LanguageServerService/RefreshMcpServers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrf,
          'x-antigravity-csrf-token': csrf
        },
        body: JSON.stringify({ serverName }),
        ...(controller ? { signal: controller.signal } : {})
      });
      return { ok: Boolean(res?.ok), status: res?.status || 0 };
    } catch {
      return { ok: false, status: 0 };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  installDuplicateGuard();
  void pollWaitingTrajectories();
  if (typeof setInterval === 'function') {
    state.trajectoryTimer = setInterval(() => {
      void pollWaitingTrajectories();
    }, 1500);
  }

  window.__agyNotifyProbe = {
    version: '1.13.0',
    configure({ bridgeUrl, bridgeToken, config }) {
      if (bridgeUrl) state.bridgeUrl = bridgeUrl;
      if (bridgeToken) state.bridgeToken = bridgeToken;
      if (config) state.config = config;
      return { ok: true };
    },
    getWindowState,
    getConversationMeta,
    pollWaitingTrajectories,
    runRuntimeSelfCheck,
    refreshMcpServer,
    showNotification,
    dismissNotifications,
    focusConversation,
    clickApprovalAction,
    focusChatInput,
    setTitleBadge(prefix) {
      state.badgePrefix = String(prefix || '');
      applyTitleBadge();
      return { ok: true };
    }
  };

  window.__agyNotifyProbeCleanup = () => {
    state.disposed = true;
    if (state.scanTimer) clearTimeout(state.scanTimer);
    if (state.trajectoryTimer && typeof clearInterval === 'function') {
      clearInterval(state.trajectoryTimer);
      state.trajectoryTimer = null;
    }
    stopActiveAudio();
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
