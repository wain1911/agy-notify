#!/usr/bin/env node
/**
 * Desktop CDP Bridge & Notification Orchestrator Daemon (cdp-bridge.mjs).
 * - Single-instance lock via daemon.pid
 * - Loopback HTTP bridge (127.0.0.1:0 + bearer token saved in bridge.json)
 * - Pure CDP attachment to Antigravity Desktop (no app.asar edits, no titlebar DOM injection)
 * - Gracefully degrades to OS native notifications when Antigravity CDP is unavailable
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import {
  resolveBridgeFilePath,
  resolveChannelEndpoints,
  resolveDataDir,
  resolvePidFilePath,
  resolveSoundsDir
} from '../shared/paths.mjs';
import { loadConfig, loadUpdateState, saveBridgeState, saveUpdateState } from '../shared/config.mjs';
import { appendHistory } from '../shared/history.mjs';
import { writeLog } from '../shared/logger.mjs';
import { resolveLang, t } from '../shared/i18n.mjs';
import {
  DedupeCache,
  evaluateNotification,
  shouldDeferLocalPopupToBuiltin
} from '../core/engine.mjs';
import {
  EMBEDDED_SOUND_FILES,
  detectAntigravityInstallation,
  extractEmbeddedSoundFiles,
  runCompatibilityCheck
} from '../core/compat.mjs';
import {
  applyPluginUpdate,
  checkLatestRelease,
  readInstalledPluginVersion
} from '../core/updater.mjs';
import { dispatchExternalNotifications, testExternalChannels } from '../core/external.mjs';
import {
  dismissOsNotifications,
  focusOsAntigravityWindow,
  getOsForegroundState,
  sendOsNotification
} from '../notifiers/index.mjs';
import { buildWin32ToastXml } from '../notifiers/win32.mjs';
import { createWin32ToastClient } from '../notifiers/win32-toast-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROBE_PATH = path.join(__dirname, 'renderer-probe.js');
const SYNC_INTERVAL_MS = 3000;
const RUN_ONCE = process.argv.includes('--once');

const DATA_DIR = resolveDataDir();
const PID_FILE = resolvePidFilePath(DATA_DIR);
const BRIDGE_FILE = resolveBridgeFilePath(DATA_DIR);

function appendLog(level, message, { code = 'DAEMON', component = 'cdp-bridge', details = null } = {}) {
  return writeLog({ level, code, component, message, details }, DATA_DIR);
}

function isDaemonPidAlive(pid) {
  if (!pid || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform === 'win32') {
    const res = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}").CommandLine`],
      { encoding: 'utf8', windowsHide: true, timeout: 3500 }
    );
    return String(res.stdout || '').includes('cdp-bridge');
  }
  return true;
}

function acquireSingleInstanceLock() {
  if (RUN_ONCE) return;
  try {
    if (fs.existsSync(PID_FILE)) {
      const oldPid = Number.parseInt(fs.readFileSync(PID_FILE, 'utf8').trim(), 10);
      if (Number.isInteger(oldPid) && isDaemonPidAlive(oldPid)) {
        try {
          process.kill(oldPid, 'SIGTERM');
        } catch {}
      }
    }
  } catch {}
  fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
  const cleanup = () => {
    try {
      if (fs.existsSync(PID_FILE) && fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) {
        fs.unlinkSync(PID_FILE);
      }
    } catch {}
    try {
      if (fs.existsSync(BRIDGE_FILE)) {
        const cur = JSON.parse(fs.readFileSync(BRIDGE_FILE, 'utf8'));
        if (cur?.pid === process.pid) fs.unlinkSync(BRIDGE_FILE);
      }
    } catch {}
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
}

function readPortFile(portFile) {
  try {
    const first = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
    const port = Number.parseInt(first, 10);
    return Number.isFinite(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

function fetchTargets(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 450 }, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve(Array.isArray(parsed) ? parsed : []);
        } catch {
          resolve([]);
        }
      });
    });
    req.on('error', () => resolve([]));
    req.on('timeout', () => {
      req.destroy();
      resolve([]);
    });
  });
}

export function isTargetAppPage(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  const url = String(target.url || '');
  if (!/^https?:\/\/(?:127\.0\.0\.1|localhost):\d+\//i.test(url)) return false;
  if (String(target.title || '').includes('Launchpad')) return false;
  return true;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    this.onBindingCalled = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error('CDP connect timeout')), 2500);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      ws.addEventListener('close', () => {
        this.closed = true;
        for (const { reject: rej } of this.pending.values()) {
          rej(new Error('CDP socket closed'));
        }
        this.pending.clear();
      });
      ws.addEventListener('message', (evt) => {
        try {
          const msg = JSON.parse(String(evt.data));
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve: res, reject: rej } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) rej(new Error(msg.error.message || 'CDP error'));
            else res(msg.result);
          } else if (
            msg.method === 'Runtime.bindingCalled' &&
            typeof this.onBindingCalled === 'function'
          ) {
            this.onBindingCalled(msg.params || {});
          }
        } catch {
          // Ignore malformed CDP message
        }
      });
    });
  }

  send(method, params = {}) {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP disconnected'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 3000);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    return res?.result?.value;
  }

  close() {
    this.closed = true;
    try {
      this.ws?.close();
    } catch {}
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeTargetLabel(target) {
  const title = String(target?.title || '').trim();
  if (title) return title;
  const rawUrl = String(target?.url || '').trim();
  if (!rawUrl) return 'unknown';
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split(/[?#]/)[0] || 'unknown';
  }
}

const ALLOWED_SOUND_FILES = {
  '/antigravityActionRequired.mp3': 'antigravityActionRequired.mp3',
  '/antigravityCascadeDone.mp3': 'antigravityCascadeDone.mp3'
};
const MAX_CACHED_SOUND_BYTES = 512 * 1024;

function resolveCachedSoundPath(dataDir, category) {
  const fileName =
    category === 'needs_you' || category === 'error'
      ? 'antigravityActionRequired.mp3'
      : 'antigravityCascadeDone.mp3';
  const filePath = path.join(resolveSoundsDir(dataDir), fileName);
  return fs.existsSync(filePath) ? filePath : '';
}

function saveCachedSound(dataDir, { soundFile = '', base64 = '' } = {}) {
  const safeName = ALLOWED_SOUND_FILES[String(soundFile || '').trim()];
  if (!safeName) return { ok: false, error: 'disallowed_sound_file' };
  const raw = String(base64 || '').trim();
  if (!raw || raw.length > Math.ceil((MAX_CACHED_SOUND_BYTES * 4) / 3) + 16) {
    return { ok: false, error: 'invalid_sound_payload' };
  }
  const buf = Buffer.from(raw, 'base64');
  if (buf.length === 0 || buf.length > MAX_CACHED_SOUND_BYTES) {
    return { ok: false, error: 'invalid_sound_size' };
  }
  const soundsDir = resolveSoundsDir(dataDir);
  fs.mkdirSync(soundsDir, { recursive: true });
  const target = path.join(soundsDir, safeName);
  const tmp = `${target}.tmp_${process.pid}_${Date.now()}`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, target);
  return { ok: true, path: target, bytes: buf.length };
}

/**
 * Sync Antigravity's built-in notification MP3s from local language_server bundle into sounds cache.
 */
export async function syncEmbeddedSoundCache(
  dataDir,
  { installDirs = null, force = false } = {}
) {
  const soundsDir = resolveSoundsDir(dataDir);
  if (!force) {
    const allCached = EMBEDDED_SOUND_FILES.every((name) => {
      const p = path.join(soundsDir, name);
      try {
        return fs.existsSync(p) && fs.statSync(p).size > 0;
      } catch {
        return false;
      }
    });
    if (allCached) {
      return {
        ok: true,
        skipped: true,
        updated: [],
        total: EMBEDDED_SOUND_FILES.length
      };
    }
  }

  const install = detectAntigravityInstallation({ installDirs });
  if (!install.languageServerPath) {
    return {
      ok: false,
      reason: 'language_server_not_found',
      updated: []
    };
  }

  const extracted = await extractEmbeddedSoundFiles(install.languageServerPath);
  if (!extracted.supported) {
    return {
      ok: false,
      reason: extracted.reason || 'embedded_bundle_not_found',
      updated: []
    };
  }

  const entries = Object.entries(extracted.files || {});
  if (entries.length === 0) {
    return {
      ok: false,
      reason: 'embedded_sounds_missing',
      updated: []
    };
  }

  fs.mkdirSync(soundsDir, { recursive: true });
  const updated = [];
  for (const [fileName, buf] of entries) {
    const target = path.join(soundsDir, fileName);
    let unchanged = false;
    if (!force && fs.existsSync(target)) {
      try {
        const existing = fs.readFileSync(target);
        if (existing.equals(buf)) {
          unchanged = true;
        }
      } catch {
        unchanged = false;
      }
    }
    if (unchanged) continue;

    const tmp = `${target}.tmp_${process.pid}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
    updated.push(fileName);
  }

  return {
    ok: true,
    skipped: false,
    updated,
    total: entries.length,
    version: install.version || ''
  };
}

/**
 * Create the core notification orchestration server (testable independently of CDP).
 */
export function createBridgeServer({
  dataDir = DATA_DIR,
  pluginDir = path.resolve(__dirname, '..'),
  antigravityInstallDirs = null,
  autoSyncEmbeddedSounds = false,
  token = crypto.randomBytes(24).toString('hex'),
  getCdpSessions = () => [],
  toastHost = null,
  onLog = null,
  onRestartDaemon = null,
  osNotifiers = {
    send: sendOsNotification,
    dismiss: dismissOsNotifications,
    getForeground: getOsForegroundState,
    focusWindow: focusOsAntigravityWindow
  },
  fetchImpl = globalThis.fetch
} = {}) {
  const emitLog = typeof onLog === 'function' ? onLog : () => {};
  const dedupeCache = new DedupeCache(3000);
  const convMetaCache = new Map(); // conversationId -> { title, isSubagent, expiresAt }
  const pendingActions = new Map(); // nonce -> { conversationId, subtype, summary, expiresAt }
  let cachedConfig = loadConfig(dataDir);
  let updateCheckInFlight = false;
  let updateApplyInFlight = false;
  let embeddedSoundSyncAttempted = false;

  function createActionNonce(meta = {}) {
    const now = Date.now();
    for (const [k, v] of pendingActions.entries()) {
      if (v.expiresAt <= now) pendingActions.delete(k);
    }
    const nonce = crypto.randomBytes(12).toString('hex');
    pendingActions.set(nonce, {
      conversationId: String(meta.conversationId || ''),
      subtype: String(meta.subtype || ''),
      summary: String(meta.summary || ''),
      expiresAt: now + 5 * 60 * 1000
    });
    return nonce;
  }

  function consumeActionNonce(nonce) {
    if (!nonce) return null;
    const entry = pendingActions.get(nonce);
    pendingActions.delete(nonce);
    if (!entry || entry.expiresAt <= Date.now()) return null;
    return entry;
  }

  function reloadConfig() {
    cachedConfig = loadConfig(dataDir);
    return cachedConfig;
  }

  async function queryWindowState() {
    const sessions = getCdpSessions();
    for (const s of sessions) {
      try {
        const ws = await s.client.evaluate('window.__agyNotifyProbe?.getWindowState?.()');
        if (ws && typeof ws === 'object') {
          return { ...ws, cdpConnected: true };
        }
      } catch {
        // Ignore stale target
      }
    }
    const osState = osNotifiers.getForeground();
    return {
      isFocused: Boolean(osState?.isFocused),
      visibilityState: osState?.isFocused ? 'visible' : 'hidden',
      activeConversationId: '',
      cdpConnected: false
    };
  }

  async function broadcastRendererConfig(cfg) {
    const sessions = getCdpSessions();
    const jsonCfg = JSON.stringify(cfg);
    await Promise.allSettled(
      sessions.map((s) =>
        s.client.evaluate(`window.__agyNotifyProbe?.configure?.({ config: ${jsonCfg} })`)
      )
    );
  }

  async function dispatchLocalToTargets(payload) {
    const sessions = getCdpSessions();
    const useInteractive = payload.interactiveToast !== false;
    const useForegroundWin32Toast =
      !useInteractive &&
      Boolean(payload.isFocused) &&
      !payload.skipPopup &&
      Boolean(toastHost && toastHost.isAvailable());

    if ((useInteractive || useForegroundWin32Toast) && toastHost && toastHost.isAvailable()) {
      let soundOutcome = payload.silent ? 'muted' : 'os_default';
      let soundFile = '';
      if (sessions.length > 0) {
        const probeJson = JSON.stringify({ ...payload, skipPopup: true });
        for (const s of sessions) {
          try {
            const probeRes = await s.client.evaluate(
              `window.__agyNotifyProbe?.showNotification?.(${probeJson})`
            );
            if (probeRes?.ok) {
              soundOutcome = probeRes.sound || soundOutcome;
              soundFile = probeRes.soundFile || '';
              break;
            }
          } catch {
            // Try next CDP session
          }
        }
      }

      let soundMode = '';
      let soundFallbackReason = '';
      if (
        !payload.silent &&
        soundOutcome !== 'antigravity_audio' &&
        typeof toastHost.playSound === 'function'
      ) {
        try {
          let cachedSoundPath = resolveCachedSoundPath(dataDir, payload.category);
          if (!cachedSoundPath && autoSyncEmbeddedSounds && !embeddedSoundSyncAttempted) {
            embeddedSoundSyncAttempted = true;
            await syncEmbeddedSoundCache(dataDir, {
              installDirs: antigravityInstallDirs,
              force: false
            }).catch(() => {});
            cachedSoundPath = resolveCachedSoundPath(dataDir, payload.category);
          }
          const playRes = await toastHost.playSound({
            filePath: cachedSoundPath,
            category: payload.category
          });
          if (playRes?.ok) {
            soundOutcome = 'independent_audio';
            soundMode = playRes.mode || '';
            soundFallbackReason = playRes.fallbackReason || '';
          }
        } catch {
          // Fall back to WinRT toast audio if independent playback fails
        }
      }

      const lang = resolveLang(payload.lang || cachedConfig.language);
      const nonce = createActionNonce({
        conversationId: payload.conversationId,
        subtype: payload.subtype,
        summary: payload.summary
      });
      const encodedConv = encodeURIComponent(payload.conversationId || '');
      const actions = [];
      if (useInteractive && (payload.subtype === 'approval' || payload.includeApprovalActions)) {
        actions.push(
          {
            label: t(lang, 'actionAllowOnce'),
            arguments: `action=approve&decision=allow_once&conv=${encodedConv}&nonce=${nonce}`
          },
          {
            label: t(lang, 'actionReject'),
            arguments: `action=approve&decision=reject&conv=${encodedConv}&nonce=${nonce}`
          }
        );
      }

      const muteToastAudio =
        Boolean(payload.silent) ||
        soundOutcome === 'antigravity_audio' ||
        soundOutcome === 'independent_audio';

      const xml = buildWin32ToastXml({
        title: payload.title,
        body: payload.body,
        silent: muteToastAudio,
        launch: `action=focus&conv=${encodedConv}&nonce=${nonce}`,
        ...(useInteractive
          ? {
              input: {
                id: 'reply',
                placeholder: t(lang, 'replyPlaceholder'),
                sendLabel: t(lang, 'actionSend'),
                sendArguments: `action=reply&conv=${encodedConv}&nonce=${nonce}`
              },
              actions
            }
          : {})
      });

      const rawSec = Number(payload.autoDismissSeconds) || 0;
      const effectiveSec =
        rawSec > 0 && payload.subtype === 'approval' ? Math.max(rawSec, 60) : rawSec;
      const expireSeconds = payload.autoDismissMode === 'on_focus' ? 0 : effectiveSec;

      const toastRes = await toastHost.show({
        tag: payload.tag,
        group: 'agy-notify',
        xml,
        expireSeconds
      });
      if (toastRes?.ok) {
        emitLog({
          level: 'INFO',
          code: 'TOAST_SHOWN',
          component: 'cdp-bridge',
          message: useInteractive ? 'Interactive toast displayed' : 'Foreground WinRT toast displayed',
          details: {
            tag: payload.tag,
            aumid: toastRes.aumid || '',
            expireSeconds,
            sound: soundOutcome,
            ...(soundMode ? { soundMode } : {}),
            ...(soundFallbackReason ? { soundFallbackReason } : {})
          }
        });
        return {
          ok: true,
          transport: useInteractive ? 'win32_interactive' : 'win32_foreground_toast',
          sound: soundOutcome,
          ...(soundMode ? { soundMode } : {}),
          ...(soundFallbackReason ? { soundFallbackReason } : {}),
          ...(soundFile ? { soundFile } : {})
        };
      }
      emitLog({
        level: 'ERROR',
        code: 'ERR_TOAST_SHOW',
        component: 'win32-toast-host',
        message: toastRes?.error || 'Failed to display WinRT toast',
        details: {
          tag: payload.tag,
          errorCode: toastRes?.errorCode || 'ERR_TOAST_SHOW',
          error: toastRes?.error || ''
        }
      });
    }

    const argJson = JSON.stringify(payload);
    for (const s of sessions) {
      try {
        const res = await s.client.evaluate(
          `window.__agyNotifyProbe?.showNotification?.(${argJson})`
        );
        if (res?.ok) {
          return {
            ok: true,
            transport: `cdp:${res.transport}`,
            ...(res.sound ? { sound: res.sound } : {}),
            ...(res.soundFile ? { soundFile: res.soundFile } : {})
          };
        }
      } catch {
        // Try next target or fallback to OS
      }
    }
    const osRes = await osNotifiers.send({
      title: payload.title,
      body: payload.body,
      silent: payload.silent,
      tag: payload.tag,
      autoDismissSeconds:
        payload.autoDismissMode === 'timed' || payload.autoDismissMode === 'both'
          ? payload.autoDismissSeconds
          : 0
    });
    if (!osRes?.ok) {
      emitLog({
        level: 'ERROR',
        code: 'ERR_OS_NOTIFY',
        component: 'os-notifier',
        message: osRes?.error || 'OS fallback notification failed',
        details: { tag: payload.tag, error: osRes?.error || '' }
      });
    }
    return { ok: Boolean(osRes?.ok), transport: 'os_fallback', error: osRes?.error || '' };
  }

  async function enrichEventFromCdp(rawEvent) {
    const convId = String(rawEvent?.conversationId || '').trim();
    if (!convId) return rawEvent;
    if (rawEvent.conversationTitle && typeof rawEvent.isSubagent === 'boolean') {
      return rawEvent;
    }

    const now = Date.now();
    for (const [k, v] of convMetaCache.entries()) {
      if (v.expiresAt <= now) convMetaCache.delete(k);
    }

    let meta = convMetaCache.get(convId) || null;
    if (!meta) {
      const sessions = getCdpSessions();
      for (const s of sessions) {
        try {
          const res = await s.client.evaluate(
            `window.__agyNotifyProbe?.getConversationMeta?.(${JSON.stringify(convId)})`
          );
          if (res && typeof res === 'object' && (res.title || res.isSubagent)) {
            meta = {
              title: String(res.title || ''),
              isSubagent: Boolean(res.isSubagent),
              expiresAt: now + 15000
            };
            if (convMetaCache.size >= 100) {
              const firstKey = convMetaCache.keys().next().value;
              if (firstKey !== undefined) convMetaCache.delete(firstKey);
            }
            convMetaCache.set(convId, meta);
            break;
          }
        } catch {
          // Ignore stale or unsupported target
        }
      }
    }

    if (!meta) return rawEvent;
    return {
      ...rawEvent,
      conversationTitle: rawEvent.conversationTitle || meta.title || '',
      isSubagent: Boolean(rawEvent.isSubagent || meta.isSubagent)
    };
  }

  async function handleEvent(rawEvent) {
    const cfg = reloadConfig();
    const enrichedEvent = await enrichEventFromCdp(rawEvent);
    const windowState = await queryWindowState();
    const evaluation = evaluateNotification({
      config: cfg,
      event: enrichedEvent,
      windowState,
      dedupeCache
    });

    let localResult = null;
    if (evaluation.shouldNotifyLocal) {
      const isFocusedNow = Boolean(windowState.isFocused) && windowState.visibilityState !== 'hidden';
      const useInteractive =
        Boolean(cfg.local.interactiveToast) && Boolean(toastHost && toastHost.isAvailable());
      const skipPopup = useInteractive
        ? false
        : shouldDeferLocalPopupToBuiltin({
            config: cfg,
            event: evaluation.event,
            windowState
          });
      localResult = await dispatchLocalToTargets({
        title: evaluation.formatted.localTitle,
        body: evaluation.formatted.localBody,
        silent: !cfg.sound.enabled,
        interactiveToast: Boolean(cfg.local.interactiveToast),
        skipPopup,
        isFocused: isFocusedNow,
        shownWhileFocused: isFocusedNow,
        lang: evaluation.formatted.lang,
        category: evaluation.event.category,
        subtype: evaluation.event.subtype,
        summary: evaluation.event.summary,
        tag: evaluation.formatted.toastTag,
        conversationId: evaluation.event.conversationId,
        autoDismissMode: cfg.local.autoDismissMode,
        autoDismissSeconds: cfg.local.autoDismissSeconds,
        titlePrefix: evaluation.formatted.titlePrefix
      });
    }

    let externalResults = [];
    if (evaluation.shouldNotifyExternal) {
      externalResults = await dispatchExternalNotifications(
        cfg,
        evaluation.formatted,
        evaluation.event,
        { fetchImpl }
      );
      for (const r of externalResults) {
        if (!r?.ok) {
          emitLog({
            level: 'ERROR',
            code: 'ERR_EXTERNAL_SEND',
            component: 'external',
            message: r?.error || 'External webhook dispatch failed',
            details: { channel: r?.channel || 'unknown', status: r?.status || 0, error: r?.error || '' }
          });
        }
      }
    }

    if (evaluation.shouldNotifyLocal || evaluation.shouldNotifyExternal) {
      emitLog({
        level: 'INFO',
        code: 'EVENT_DISPATCHED',
        component: 'cdp-bridge',
        message: `${evaluation.event.category}:${evaluation.event.subtype}`,
        details: {
          category: evaluation.event.category,
          subtype: evaluation.event.subtype,
          source: evaluation.event.source,
          transport: localResult?.transport || '',
          sound: localResult?.sound || ''
        }
      });
      appendHistory(
        {
          category: evaluation.event.category,
          subtype: evaluation.event.subtype,
          conversationId: evaluation.event.conversationId,
          title: evaluation.formatted.localTitle,
          body: evaluation.formatted.localBody,
          source: evaluation.event.source,
          localDispatched: Boolean(localResult?.ok),
          externalResults
        },
        dataDir
      );
    }

    return {
      ok: true,
      reason: evaluation.reason,
      shouldNotifyLocal: evaluation.shouldNotifyLocal,
      shouldNotifyExternal: evaluation.shouldNotifyExternal,
      localResult,
      externalResults
    };
  }

  async function handleDismiss(filter = {}) {
    const sessions = getCdpSessions();
    const arg = JSON.stringify(filter || {});
    await Promise.allSettled(
      sessions.map((s) =>
        s.client.evaluate(`window.__agyNotifyProbe?.dismissNotifications?.(${arg})`)
      )
    );
    const tags = filter?.tag ? [filter.tag] : [];
    if (toastHost && toastHost.isAvailable()) {
      await toastHost.dismiss({ tags, group: 'agy-notify' });
    } else {
      await osNotifiers.dismiss(tags);
    }
    return { ok: true };
  }

  async function handleFocus(body = {}) {
    if (toastHost && toastHost.isAvailable()) {
      await toastHost.focus();
    } else {
      await osNotifiers.focusWindow();
    }
    if (body?.conversationId) {
      for (const s of getCdpSessions()) {
        await s.client
          .evaluate(
            `window.__agyNotifyProbe?.focusConversation?.(${JSON.stringify(body.conversationId)})`
          )
          .catch(() => {});
      }
    }
    return { ok: true };
  }

  async function handleApproveAction({ decision = 'allow_once', conversationId = '', nonce = '' } = {}) {
    const meta = consumeActionNonce(nonce);
    if (!meta) {
      emitLog({
        level: 'WARN',
        code: 'ERR_APPROVE_NONCE',
        component: 'cdp-bridge',
        message: 'Invalid or expired approval nonce',
        details: { decision, conversationId }
      });
      return { ok: false, error: 'invalid_or_expired_nonce' };
    }
    const targetConv = conversationId || meta.conversationId || '';

    let lastResult = null;
    for (const s of getCdpSessions()) {
      try {
        if (targetConv) {
          const ws = await s.client
            .evaluate('window.__agyNotifyProbe?.getWindowState?.()')
            .catch(() => null);
          if (ws?.activeConversationId !== targetConv) {
            await s.client
              .evaluate(
                `window.__agyNotifyProbe?.focusConversation?.(${JSON.stringify(targetConv)})`
              )
              .catch(() => {});
            await sleep(300);
          }
        }
        const clickArg = JSON.stringify({
          decision: decision === 'reject' ? 'reject' : 'allow_once',
          expectedSummary: meta.summary || ''
        });
        let res = null;
        let restoredWindow = false;
        for (let attempt = 0; attempt < 5; attempt++) {
          res = await s.client.evaluate(
            `window.__agyNotifyProbe?.clickApprovalAction?.(${clickArg})`
          );
          if (res?.ok) break;
          lastResult = res;
          if (attempt === 1 && !restoredWindow && toastHost && toastHost.isAvailable()) {
            restoredWindow = true;
            await toastHost.focus().catch(() => {});
            if (targetConv) {
              await s.client
                .evaluate(
                  `window.__agyNotifyProbe?.focusConversation?.(${JSON.stringify(targetConv)})`
                )
                .catch(() => {});
            }
            await sleep(300);
            continue;
          }
          if (attempt < 4) {
            await sleep(200);
          }
        }
        if (res?.ok) {
          emitLog({
            level: 'INFO',
            code: 'APPROVE_CLICKED',
            component: 'cdp-bridge',
            message: `Clicked ${res.clickedText || decision}`,
            details: { decision, clickedText: res.clickedText || '', conversationId: targetConv }
          });
          await handleDismiss({});
          return { ok: true, ...res };
        }
      } catch (err) {
        lastResult = { ok: false, reason: err?.message || 'cdp_eval_error' };
      }
    }
    emitLog({
      level: 'ERROR',
      code: 'ERR_APPROVE_BTN_NOT_FOUND',
      component: 'cdp-bridge',
      message: 'Approval button not found in active renderer',
      details: {
        decision,
        conversationId: targetConv,
        reason: lastResult?.reason || '',
        ...(lastResult?.diagnostics ? { diagnostics: lastResult.diagnostics } : {})
      }
    });
    return { ok: false, error: 'approval_button_not_found' };
  }

  async function handleReplyAction({ conversationId = '', text = '', nonce = '' } = {}) {
    const meta = consumeActionNonce(nonce);
    if (!meta) {
      emitLog({
        level: 'WARN',
        code: 'ERR_REPLY_NONCE',
        component: 'cdp-bridge',
        message: 'Invalid or expired reply nonce',
        details: { conversationId }
      });
      return { ok: false, error: 'invalid_or_expired_nonce' };
    }
    const targetConv = conversationId || meta.conversationId || '';
    const replyText = String(text || '').trim();
    if (!replyText) {
      await handleFocus({ conversationId: targetConv });
      await handleDismiss({});
      return { ok: true, action: 'focused_empty_reply' };
    }

    for (const s of getCdpSessions()) {
      try {
        if (targetConv) {
          const ws = await s.client
            .evaluate('window.__agyNotifyProbe?.getWindowState?.()')
            .catch(() => null);
          if (ws?.activeConversationId !== targetConv) {
            await s.client
              .evaluate(
                `window.__agyNotifyProbe?.focusConversation?.(${JSON.stringify(targetConv)})`
              )
              .catch(() => {});
            await sleep(350);
          }
        }
        const focused = await s.client.evaluate('window.__agyNotifyProbe?.focusChatInput?.()');
        if (focused?.ok) {
          await s.client.send('Input.insertText', { text: replyText });
          await sleep(80);
          await s.client.send('Input.dispatchKeyEvent', {
            type: 'rawKeyDown',
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
            nativeVirtualKeyCode: 13
          });
          await s.client.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
            nativeVirtualKeyCode: 13
          });
          emitLog({
            level: 'INFO',
            code: 'REPLY_SENT',
            component: 'cdp-bridge',
            message: 'Inline reply sent to chat input',
            details: { conversationId: targetConv, length: replyText.length }
          });
          await handleDismiss({});
          return { ok: true, action: 'replied' };
        }
      } catch {
        // Try next session
      }
    }
    emitLog({
      level: 'ERROR',
      code: 'ERR_REPLY_INPUT_NOT_FOUND',
      component: 'cdp-bridge',
      message: 'Chat input box not found in active renderer',
      details: { conversationId: targetConv }
    });
    return { ok: false, error: 'chat_input_not_found' };
  }

  async function handleToastActivated({ tag = '', params, userInput = {} } = {}) {
    const p =
      params instanceof URLSearchParams ? params : new URLSearchParams(String(params || ''));
    const action = p.get('action') || 'focus';
    const conv = p.get('conv') || '';
    const nonce = p.get('nonce') || '';

    let res;
    if (action === 'approve') {
      res = await handleApproveAction({
        decision: p.get('decision') || 'allow_once',
        conversationId: conv,
        nonce
      });
    } else if (action === 'reply') {
      res = await handleReplyAction({
        conversationId: conv,
        text: userInput?.reply || '',
        nonce
      });
    } else {
      await handleFocus({ conversationId: conv });
      await handleDismiss({ tag });
      res = { ok: true, action: 'focus' };
    }
    emitLog({
      level: res?.ok ? 'INFO' : 'WARN',
      code: 'TOAST_ACTIVATED',
      component: 'cdp-bridge',
      message: `Toast activated: ${action}`,
      details: {
        action,
        decision: p.get('decision') || '',
        tag,
        hasReply: Boolean(String(userInput?.reply || '').trim()),
        ok: Boolean(res?.ok),
        ...(res?.error ? { error: res.error } : {})
      }
    });
    return res;
  }

  async function handleAudioCheck() {
    if (toastHost && typeof toastHost.checkAudio === 'function' && toastHost.isAvailable()) {
      try {
        const res = await toastHost.checkAudio();
        emitLog({
          level: res?.healthy === false ? 'WARN' : 'INFO',
          code: 'AUDIO_CHECK',
          component: 'win32-toast-host',
          message: res?.healthy === false ? 'Audio/notification check found issues' : 'Audio/notification check healthy',
          details: {
            healthy: Boolean(res?.healthy),
            issues: Array.isArray(res?.issues) ? res.issues.map((i) => i.code) : []
          }
        });
        return res;
      } catch (err) {
        emitLog({
          level: 'ERROR',
          code: 'ERR_AUDIO_CHECK',
          component: 'win32-toast-host',
          message: err?.message || 'Audio check failed'
        });
        return { ok: false, platform: process.platform, supported: true, healthy: false, error: err?.message || 'audio_check_failed', issues: [] };
      }
    }
    return { ok: true, platform: process.platform, supported: false, healthy: true, independentAudioReady: false, issues: [] };
  }

  async function handleAudioFix(options = {}) {
    if (toastHost && typeof toastHost.fixAudio === 'function' && toastHost.isAvailable()) {
      try {
        const res = await toastHost.fixAudio(options);
        emitLog({
          level: 'INFO',
          code: 'AUDIO_AUTOFIX',
          component: 'win32-toast-host',
          message: 'Applied audio/notification fixes',
          details: {
            applied: Array.isArray(res?.applied) ? res.applied : [],
            healthy: Boolean(res?.status?.healthy)
          }
        });
        return res;
      } catch (err) {
        emitLog({
          level: 'ERROR',
          code: 'ERR_AUDIO_CHECK',
          component: 'win32-toast-host',
          message: err?.message || 'Audio fix failed'
        });
        return { ok: false, error: err?.message || 'audio_fix_failed' };
      }
    }
    return { ok: true, platform: process.platform, supported: false, applied: [], status: { ok: true, platform: process.platform, supported: false, healthy: true, issues: [] } };
  }

  function getUpdateStatus() {
    const cfg = reloadConfig();
    const state = loadUpdateState(dataDir);
    return {
      ok: true,
      currentVersion: readInstalledPluginVersion(pluginDir),
      autoUpdate: cfg.autoUpdate,
      checking: updateCheckInFlight,
      applying: updateApplyInFlight,
      antigravityVersion: state.lastSeenAntigravityVersion || '',
      lastCheckAt: state.lastCheckAt || 0,
      lastTrigger: state.lastTrigger || '',
      release: state.lastRelease || null,
      compat: state.lastCompatReport || null,
      lastApplyResult: state.lastApplyResult || null
    };
  }

  async function sendSystemAlert({ title, body, tag, category = 'reply_finished' }) {
    const cfg = reloadConfig();
    if (!cfg.enabled || !cfg.local?.enabled) return null;
    const lang = resolveLang(cfg.language);
    return dispatchLocalToTargets({
      title,
      body,
      silent: !cfg.sound.enabled,
      interactiveToast: false,
      skipPopup: false,
      isFocused: true,
      shownWhileFocused: true,
      lang,
      category,
      subtype: 'system',
      summary: body,
      tag,
      conversationId: '',
      autoDismissMode: 'timed',
      autoDismissSeconds: cfg.local.autoDismissSeconds,
      titlePrefix: ''
    }).catch(() => null);
  }

  async function stopToastHelpersForUpdate() {
    try {
      toastHost?.close?.();
    } catch {}
    if (process.platform === 'win32' && pluginDir) {
      try {
        const safeDir = pluginDir.replace(/'/g, "''");
        spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `Get-CimInstance Win32_Process -Filter "Name = 'win32-toast-host.exe'" | Where-Object { $_.ExecutablePath -like '${safeDir}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
          ],
          { encoding: 'utf8', windowsHide: true, timeout: 4000 }
        );
      } catch {}
    }
  }

  async function refreshMcpViaCdp() {
    for (const s of getCdpSessions()) {
      try {
        const res = await s.client.evaluate(
          "window.__agyNotifyProbe?.refreshMcpServer?.('agy-notify_notify')"
        );
        if (res?.ok) return true;
      } catch {
        // Try next CDP session
      }
    }
    return false;
  }

  async function applyLatestUpdate({ release = null, isAuto = false } = {}) {
    if (updateApplyInFlight) {
      return { ok: false, error: 'update_already_in_progress' };
    }
    updateApplyInFlight = true;
    try {
      const cfg = reloadConfig();
      const currentVersion = readInstalledPluginVersion(pluginDir);
      let targetRelease = release;
      if (!targetRelease || !targetRelease.downloadUrl) {
        targetRelease = await checkLatestRelease({
          currentVersion,
          customBaseUrl: cfg.autoUpdate?.customBaseUrl || '',
          fetchImpl
        });
      }
      if (!targetRelease?.ok) {
        return { ok: false, error: targetRelease?.error || 'release_check_failed', currentVersion };
      }
      if (!targetRelease.updateAvailable || !targetRelease.downloadUrl) {
        return { ok: false, error: 'already_up_to_date', currentVersion };
      }

      const applyRes = await applyPluginUpdate({
        pluginDir,
        downloadUrl: targetRelease.downloadUrl,
        sha256Expected: targetRelease.sha256Expected,
        sha256Url: targetRelease.sha256Url,
        currentVersion,
        fetchImpl,
        stopHelpers: stopToastHelpersForUpdate
      });

      const mcpRefreshed = await refreshMcpViaCdp();
      const state = loadUpdateState(dataDir);
      const nextState = {
        ...state,
        lastRelease: { ...targetRelease, updateAvailable: false },
        lastApplyResult: { ...applyRes, mcpRefreshed }
      };
      saveUpdateState(nextState, dataDir);

      emitLog({
        level: 'INFO',
        code: 'PLUGIN_UPDATED',
        component: 'updater',
        message: `Updated agy-notify ${applyRes.fromVersion} -> ${applyRes.toVersion}`,
        details: {
          fromVersion: applyRes.fromVersion,
          toVersion: applyRes.toVersion,
          checksumVerified: applyRes.checksumVerified,
          mcpRefreshed,
          isAuto
        }
      });

      if (isAuto) {
        const lang = resolveLang(cfg.language);
        await sendSystemAlert({
          title: t(lang, 'titleUpdateApplied', { version: applyRes.toVersion }),
          body: t(lang, 'bodyUpdateApplied'),
          tag: 'an_update_done'
        });
      }

      if (typeof onRestartDaemon === 'function') {
        const timer = setTimeout(() => {
          try {
            onRestartDaemon();
          } catch {}
        }, 350);
        timer.unref?.();
      }

      return {
        ...applyRes,
        mcpRefreshed,
        restarting: typeof onRestartDaemon === 'function'
      };
    } catch (err) {
      emitLog({
        level: 'ERROR',
        code: err?.code || 'ERR_UPDATE_APPLY',
        component: 'updater',
        message: err?.message || String(err)
      });
      return {
        ok: false,
        code: err?.code || 'ERR_UPDATE_APPLY',
        error: err?.message || String(err)
      };
    } finally {
      updateApplyInFlight = false;
    }
  }

  async function runUpdateAndCompatCheck({
    deep = false,
    force = false,
    allowAutoApply = false,
    trigger = 'manual'
  } = {}) {
    if (updateCheckInFlight) {
      return getUpdateStatus();
    }
    updateCheckInFlight = true;
    try {
      const cfg = reloadConfig();
      const prevState = loadUpdateState(dataDir);
      const currentVersion = readInstalledPluginVersion(pluginDir);
      const install = detectAntigravityInstallation({ installDirs: antigravityInstallDirs });
      const agVersion = install.version || prevState.lastSeenAntigravityVersion || '';
      const agChanged = Boolean(
        install.version &&
          prevState.lastSeenAntigravityVersion &&
          install.version !== prevState.lastSeenAntigravityVersion
      );
      const effectiveDeep = Boolean(deep || agChanged);

      if ((agChanged || trigger === 'ag_version_change') && autoSyncEmbeddedSounds) {
        await syncEmbeddedSoundCache(dataDir, {
          installDirs: antigravityInstallDirs,
          force: true
        }).catch(() => {});
      }

      const compat = await runCompatibilityCheck({
        installDirs: antigravityInstallDirs,
        cdpSessions: getCdpSessions(),
        deep: effectiveDeep
      });

      let release = prevState.lastRelease || null;
      if (force || cfg.autoUpdate?.mode !== 'off') {
        release = await checkLatestRelease({
          currentVersion,
          customBaseUrl: cfg.autoUpdate?.customBaseUrl || '',
          fetchImpl
        });
      }

      let nextState = saveUpdateState(
        {
          ...prevState,
          lastSeenAntigravityVersion: compat.antigravityVersion || agVersion,
          lastCheckAt: Date.now(),
          lastTrigger: trigger,
          lastCompatReport: compat,
          lastRelease: release
        },
        dataDir
      );

      emitLog({
        level: compat.healthy ? 'INFO' : 'WARN',
        code: compat.healthy ? 'COMPAT_CHECK' : 'ERR_COMPAT_CHECK',
        component: 'compat',
        message: compat.healthy
          ? `Compatibility check passed (${compat.mode}, Antigravity ${compat.antigravityVersion || 'unknown'})`
          : `Compatibility check detected blocking issues (${compat.antigravityVersion || 'unknown'})`,
        details: {
          mode: compat.mode,
          antigravityVersion: compat.antigravityVersion,
          issues: compat.issues.map((i) => i.code),
          trigger
        }
      });

      const lang = resolveLang(cfg.language);
      if (!compat.healthy) {
        const blockingCodes = compat.issues
          .filter((i) => i.severity === 'blocking')
          .map((i) => i.code);
        const compatKey = `${compat.antigravityVersion || 'unknown'}:${blockingCodes.join(',')}`;
        if (compatKey !== prevState.lastNotifiedCompatKey) {
          await sendSystemAlert({
            title: t(lang, 'titleCompatWarning', {
              agVersion: compat.antigravityVersion || 'Desktop'
            }),
            body: t(lang, 'bodyCompatWarning', {
              count: blockingCodes.length,
              summary: blockingCodes.slice(0, 2).join(', ')
            }),
            tag: 'an_compat_warn',
            category: 'error'
          });
          nextState = saveUpdateState({ ...nextState, lastNotifiedCompatKey: compatKey }, dataDir);
        }
      }

      if (release?.ok && release.updateAvailable) {
        if (allowAutoApply && cfg.autoUpdate?.mode === 'auto' && release.downloadUrl) {
          await applyLatestUpdate({ release, isAuto: true });
        } else if (release.latestVersion !== prevState.lastNotifiedRelease) {
          await sendSystemAlert({
            title: t(lang, 'titleUpdateAvailable', { version: release.latestVersion }),
            body: t(lang, 'bodyUpdateAvailable', { current: currentVersion || '1.0.0' }),
            tag: 'an_update_avail'
          });
          saveUpdateState(
            { ...nextState, lastNotifiedRelease: release.latestVersion },
            dataDir
          );
        }
      }

      return getUpdateStatus();
    } finally {
      updateCheckInFlight = false;
    }
  }

  function isAllowedOrigin(origin) {
    return (
      typeof origin === 'string' &&
      /^(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?|vscode-file:\/\/[^/\s]+)$/i.test(origin)
    );
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const allowedOrigin = isAllowedOrigin(origin);
    const corsHeaders = allowedOrigin
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, x-agy-notify-token',
          'Access-Control-Allow-Private-Network': 'true',
          Vary: 'Origin'
        }
      : {};

    const sendJson = (code, body) => {
      res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        ...corsHeaders
      });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'OPTIONS') {
      if (allowedOrigin) {
        res.writeHead(204, corsHeaders);
        res.end();
      } else {
        sendJson(403, { ok: false, error: 'Forbidden origin' });
      }
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      const sessions = getCdpSessions();
      return sendJson(200, {
        ok: true,
        pid: process.pid,
        cdpConnected: sessions.length > 0,
        cdpTargets: sessions.length,
        mode: sessions.length > 0 ? 'cdp-hybrid' : 'hooks-fallback'
      });
    }

    if (req.headers['x-agy-notify-token'] !== token) {
      return sendJson(401, { ok: false, error: 'Unauthorized' });
    }

    let rawBody = '';
    for await (const chunk of req) {
      rawBody += chunk;
      if (rawBody.length > 256 * 1024) {
        return sendJson(413, { ok: false, error: 'Payload too large' });
      }
    }
    let body = {};
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return sendJson(400, { ok: false, error: 'Invalid JSON' });
      }
    }

    try {
      if (req.method === 'POST' && req.url === '/event') {
        if (req.headers['x-agy-notify-async'] === '1') {
          void handleEvent(body).catch((err) => {
            emitLog({
              level: 'ERROR',
              code: 'ERR_EVENT_ASYNC',
              component: 'cdp-bridge',
              message: err?.message || String(err),
              details: { errCode: err?.code || '' }
            });
          });
          return sendJson(200, { ok: true, accepted: true });
        }
        return sendJson(200, await handleEvent(body));
      }
      if (req.method === 'POST' && req.url === '/test-local') {
        const cfg = reloadConfig();
        const lang = resolveLang(cfg.language);
        const ws = await queryWindowState();
        const includeApprovalActions = Boolean(body?.includeApprovalActions ?? true);
        const isFocusedNow = Boolean(ws?.isFocused) && ws?.visibilityState !== 'hidden';
        const result = await dispatchLocalToTargets({
          title: t(lang, 'testLocalTitle'),
          body: t(lang, 'testLocalBody'),
          silent: !cfg.sound.enabled,
          interactiveToast: Boolean(cfg.local.interactiveToast),
          skipPopup: false,
          isFocused: isFocusedNow,
          shownWhileFocused: isFocusedNow,
          lang,
          includeApprovalActions,
          category: typeof body?.category === 'string' && body.category ? body.category : 'reply_finished',
          tag: 'an_test_local',
          conversationId: String(body?.conversationId || ws.activeConversationId || ''),
          autoDismissMode: 'timed',
          autoDismissSeconds: cfg.local.autoDismissSeconds,
          titlePrefix: ''
        });
        return sendJson(200, result);
      }
      if (req.method === 'GET' && req.url === '/audio-check') {
        return sendJson(200, await handleAudioCheck());
      }
      if (req.method === 'POST' && req.url === '/audio-fix') {
        return sendJson(200, await handleAudioFix(body));
      }
      if (req.method === 'POST' && req.url === '/cache-sound') {
        const resCache = saveCachedSound(dataDir, body);
        return sendJson(resCache.ok ? 200 : 400, resCache);
      }
      if (req.method === 'POST' && req.url === '/test-external') {
        const cfg = reloadConfig();
        const result = await testExternalChannels(cfg, cfg.language, { fetchImpl });
        return sendJson(200, result);
      }
      if (req.method === 'POST' && req.url === '/dismiss') {
        return sendJson(200, await handleDismiss(body));
      }
      if (req.method === 'POST' && req.url === '/focus') {
        return sendJson(200, await handleFocus(body));
      }
      if (req.method === 'POST' && req.url === '/reload-config') {
        const cfg = reloadConfig();
        await broadcastRendererConfig(cfg);
        return sendJson(200, { ok: true });
      }
      if (req.method === 'GET' && req.url === '/update-status') {
        return sendJson(200, getUpdateStatus());
      }
      if (req.method === 'POST' && req.url === '/check-updates') {
        const deep = body?.deep ?? true;
        return sendJson(
          200,
          await runUpdateAndCompatCheck({
            deep: Boolean(deep),
            force: true,
            allowAutoApply: false,
            trigger: 'manual'
          })
        );
      }
      if (req.method === 'POST' && req.url === '/apply-update') {
        return sendJson(200, await applyLatestUpdate({ isAuto: false }));
      }
      return sendJson(404, { ok: false, error: 'Not found' });
    } catch (err) {
      emitLog({
        level: 'ERROR',
        code: 'ERR_HTTP_ROUTE',
        component: 'cdp-bridge',
        message: err?.message || String(err),
        details: { method: req.method, url: req.url, errCode: err?.code || '' }
      });
      return sendJson(500, { ok: false, error: err?.message || String(err) });
    }
  });

  return {
    server,
    token,
    handleEvent,
    handleDismiss,
    handleFocus,
    handleToastActivated,
    handleApproveAction,
    handleReplyAction,
    handleAudioCheck,
    handleAudioFix,
    handleCacheSound: (payload) => saveCachedSound(dataDir, payload),
    getUpdateStatus,
    runUpdateAndCompatCheck,
    applyLatestUpdate,
    reloadConfig
  };
}

async function runDaemon() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  acquireSingleInstanceLock();
  const token = crypto.randomBytes(24).toString('hex');
  const attached = new Map(); // wsUrl -> { client, targetId }
  let probeSource = '';
  try {
    probeSource = fs.readFileSync(PROBE_PATH, 'utf8');
  } catch (err) {
    appendLog('ERROR', `Failed to read renderer-probe.js: ${err.message}`);
  }

  let bridgeRef = null;
  let toastHost = null;
  if (process.platform === 'win32') {
    const toastExe = path.resolve(__dirname, '..', 'notifiers', 'win32-toast-host.exe');
    if (fs.existsSync(toastExe)) {
      toastHost = createWin32ToastClient({
        exePath: toastExe,
        onActivated: (ev) => {
          void bridgeRef?.handleToastActivated?.(ev).catch((err) => {
            appendLog('WARN', `Toast activation failed: ${err?.message || err}`, {
              code: 'ERR_TOAST_ACTIVATED',
              details: { errCode: err?.code || '' }
            });
          });
        },
        onEvent: (ev) => {
          if (ev?.event === 'dismissed') {
            appendLog('INFO', `Toast dismissed (${ev.reason || 'unknown'})`, {
              code: 'TOAST_DISMISSED',
              component: 'win32-toast-host',
              details: { tag: ev.tag || '', reason: ev.reason || '' }
            });
          }
        },
        onLog: (lvl, msg, extra) =>
          appendLog(lvl, msg, {
            code: extra?.code || 'WIN32_TOAST',
            component: 'win32-toast-host',
            details: extra || null
          })
      });
    }
  }

  const cleanupToastHost = () => {
    try {
      toastHost?.close?.();
    } catch {}
  };
  process.on('exit', cleanupToastHost);

  let serverRef = null;
  const restartDaemonSelf = () => {
    cleanupToastHost();
    try {
      serverRef?.close?.();
    } catch {}
    try {
      const child = spawn(process.execPath, [__filename], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();
    } catch {}
    process.exit(0);
  };

  bridgeRef = createBridgeServer({
    dataDir: DATA_DIR,
    pluginDir: path.resolve(__dirname, '..'),
    autoSyncEmbeddedSounds: true,
    token,
    toastHost,
    onLog: (entry) => writeLog(entry, DATA_DIR),
    onRestartDaemon: restartDaemonSelf,
    getCdpSessions: () => Array.from(attached.values()).filter((s) => !s.client.closed)
  });
  const {
    server,
    handleEvent,
    handleDismiss,
    handleFocus,
    handleAudioFix,
    handleCacheSound,
    runUpdateAndCompatCheck
  } = bridgeRef;
  serverRef = server;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  const bridgePort = addr.port;
  const bridgeUrl = `http://127.0.0.1:${bridgePort}`;

  saveBridgeState(
    {
      port: bridgePort,
      token,
      pid: process.pid,
      startedAt: Date.now()
    },
    DATA_DIR
  );
  appendLog('INFO', `Bridge listening on ${bridgeUrl} (PID ${process.pid})`);

  if (toastHost && toastHost.isAvailable()) {
    void handleAudioFix({
      fixNotifications: true,
      unmuteAntigravity: true,
      unmuteSystemSounds: false,
      unmuteMaster: false
    }).catch(() => {});
  }

  void syncEmbeddedSoundCache(DATA_DIR)
    .then((res) => {
      if (res?.ok && Array.isArray(res.updated) && res.updated.length > 0) {
        appendLog('INFO', `Synced ${res.updated.length} embedded sound(s) to cache`, {
          code: 'SOUND_CACHE_SYNCED',
          details: res
        });
      }
    })
    .catch(() => {});

  let syncInFlight = false;
  async function syncCdpTargets() {
    if (!probeSource || syncInFlight) return;
    syncInFlight = true;
    try {
      const cfg = loadConfig(DATA_DIR);
      const endpoints = resolveChannelEndpoints();
      const discoveredTargets = [];

      for (const ep of endpoints) {
        if (!ep.channelInstalled) continue;
        const ports = new Set();
        const portFromFile = readPortFile(ep.portFile);
        if (portFromFile) ports.add(portFromFile);
        ports.add(ep.fallbackPort);

        for (const port of ports) {
          const list = await fetchTargets(port);
          for (const t of list) {
            if (isTargetAppPage(t)) discoveredTargets.push(t);
          }
          if (list.length > 0) break;
        }
      }

      const activeWsUrls = new Set(discoveredTargets.map((t) => t.webSocketDebuggerUrl));
      for (const [wsUrl, session] of attached.entries()) {
        if (!activeWsUrls.has(wsUrl) || session.client.closed) {
          session.client.close();
          attached.delete(wsUrl);
        }
      }

      for (const target of discoveredTargets) {
        const wsUrl = target.webSocketDebuggerUrl;
        if (attached.has(wsUrl)) {
          const existing = attached.get(wsUrl);
          const alive = await existing.client
            .evaluate("window.__agyNotifyProbe?.version === '1.13.0'")
            .catch(() => false);
          if (alive) continue;
          existing.client.close();
          attached.delete(wsUrl);
        }

        const client = new CdpClient(wsUrl);
        client.onBindingCalled = (params) => {
          if (params?.name !== '__agyNotifyBridgeSend') return;
          try {
            const msg = JSON.parse(String(params.payload || '{}'));
            const route = msg?.route;
            const body = msg?.body || {};
            if (route === '/event') {
              void handleEvent(body);
            } else if (route === '/dismiss') {
              void handleDismiss(body);
            } else if (route === '/focus') {
              void handleFocus(body);
            } else if (route === '/cache-sound') {
              handleCacheSound(body);
            }
          } catch (err) {
            appendLog('WARN', `CDP binding dispatch failed: ${err?.message || err}`);
          }
        };
        try {
          await client.connect();
          await client.send('Page.enable').catch(() => {});
          await client.send('Runtime.enable').catch(() => {});
          await client.send('Runtime.addBinding', { name: '__agyNotifyBridgeSend' }).catch(() => {});
          const initCfg = JSON.stringify({ bridgeUrl, bridgeToken: token, config: cfg });
          const bootExpr = `${probeSource}\n;window.__agyNotifyProbe?.configure?.(${initCfg});`;
          await client.send('Page.addScriptToEvaluateOnNewDocument', { source: bootExpr }).catch(() => {});
          await client.evaluate(bootExpr);
          if (attached.has(wsUrl)) {
            attached.get(wsUrl)?.client?.close?.();
          }
          attached.set(wsUrl, { client, targetId: target.id });
          appendLog('INFO', `Attached CDP target: ${sanitizeTargetLabel(target)}`, {
            code: 'CDP_ATTACHED'
          });
        } catch (err) {
          appendLog('WARN', `Failed to attach CDP target: ${err?.message || err}`, {
            code: 'ERR_CDP_ATTACH',
            details: { target: sanitizeTargetLabel(target), errCode: err?.code || '' }
          });
          client.close();
        }
      }
    } finally {
      syncInFlight = false;
    }
  }

  await syncCdpTargets();
  if (RUN_ONCE) {
    for (const s of attached.values()) s.client.close();
    server.close();
    return;
  }

  setInterval(() => {
    void syncCdpTargets();
  }, SYNC_INTERVAL_MS);

  async function maybeRunScheduledUpdateCheck(sourceTag) {
    try {
      const cfg = loadConfig(DATA_DIR);
      const state = loadUpdateState(DATA_DIR);
      const install = detectAntigravityInstallation();
      const agChanged = Boolean(
        install.version &&
          state.lastSeenAntigravityVersion &&
          install.version !== state.lastSeenAntigravityVersion
      );
      const intervalMs = Math.max(1, Number(cfg.autoUpdate?.checkIntervalHours || 24)) * 3600_000;
      const dueByTime =
        cfg.autoUpdate?.mode !== 'off' && Date.now() - Number(state.lastCheckAt || 0) >= intervalMs;

      if (agChanged && cfg.autoUpdate?.checkOnAntigravityUpdate !== false) {
        await runUpdateAndCompatCheck({
          deep: true,
          force: true,
          allowAutoApply: true,
          trigger: 'ag_version_change'
        });
      } else if (dueByTime) {
        await runUpdateAndCompatCheck({
          deep: false,
          force: false,
          allowAutoApply: true,
          trigger: sourceTag
        });
      }
    } catch {
      // Never crash daemon on background update check
    }
  }

  const startupCheckTimer = setTimeout(() => {
    void maybeRunScheduledUpdateCheck('startup');
  }, 15000);
  startupCheckTimer.unref?.();

  const periodicCheckTimer = setInterval(() => {
    void maybeRunScheduledUpdateCheck('interval');
  }, 30 * 60 * 1000);
  periodicCheckTimer.unref?.();
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  runDaemon().catch((err) => {
    appendLog('ERROR', err?.stack || err?.message || String(err));
    process.exit(1);
  });
}
