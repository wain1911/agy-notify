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
import { spawnSync } from 'node:child_process';
import {
  resolveBridgeFilePath,
  resolveChannelEndpoints,
  resolveDataDir,
  resolveLogFilePath,
  resolvePidFilePath
} from '../shared/paths.mjs';
import { loadConfig, saveBridgeState } from '../shared/config.mjs';
import { appendHistory } from '../shared/history.mjs';
import { resolveLang, t } from '../shared/i18n.mjs';
import { DedupeCache, evaluateNotification } from '../core/engine.mjs';
import { dispatchExternalNotifications, testExternalChannels } from '../core/external.mjs';
import {
  dismissOsNotifications,
  focusOsAntigravityWindow,
  getOsForegroundState,
  sendOsNotification
} from '../notifiers/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROBE_PATH = path.join(__dirname, 'renderer-probe.js');
const MAX_LOG_BYTES = 512 * 1024;
const SYNC_INTERVAL_MS = 3000;
const RUN_ONCE = process.argv.includes('--once');

const DATA_DIR = resolveDataDir();
const PID_FILE = resolvePidFilePath(DATA_DIR);
const LOG_FILE = resolveLogFilePath(DATA_DIR);
const BRIDGE_FILE = resolveBridgeFilePath(DATA_DIR);

function appendLog(level, message) {
  const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) {
      const old = fs.readFileSync(LOG_FILE, 'utf8');
      fs.writeFileSync(LOG_FILE, old.slice(-Math.floor(MAX_LOG_BYTES / 2)), 'utf8');
    }
    fs.appendFileSync(LOG_FILE, line, 'utf8');
  } catch {
    // Ignore log write failure
  }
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

function isTargetAppPage(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  const url = String(target.url || '');
  if (!/^https:\/\/(?:127\.0\.0\.1|localhost):\d+\//i.test(url)) return false;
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

/**
 * Create the core notification orchestration server (testable independently of CDP).
 */
export function createBridgeServer({
  dataDir = DATA_DIR,
  token = crypto.randomBytes(24).toString('hex'),
  getCdpSessions = () => [],
  osNotifiers = {
    send: sendOsNotification,
    dismiss: dismissOsNotifications,
    getForeground: getOsForegroundState,
    focusWindow: focusOsAntigravityWindow
  },
  fetchImpl = globalThis.fetch
} = {}) {
  const dedupeCache = new DedupeCache(3000);
  let cachedConfig = loadConfig(dataDir);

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
    return { ok: Boolean(osRes?.ok), transport: 'os_fallback', error: osRes?.error || '' };
  }

  async function handleEvent(rawEvent) {
    const cfg = reloadConfig();
    const windowState = await queryWindowState();
    const evaluation = evaluateNotification({
      config: cfg,
      event: rawEvent,
      windowState,
      dedupeCache
    });

    let localResult = null;
    if (evaluation.shouldNotifyLocal) {
      localResult = await dispatchLocalToTargets({
        title: evaluation.formatted.localTitle,
        body: evaluation.formatted.localBody,
        silent: !cfg.sound.enabled,
        category: evaluation.event.category,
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
    }

    if (evaluation.shouldNotifyLocal || evaluation.shouldNotifyExternal) {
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
    await osNotifiers.dismiss(filter?.tag ? [filter.tag] : []);
    return { ok: true };
  }

  async function handleFocus(body = {}) {
    await osNotifiers.focusWindow();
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
        return sendJson(200, await handleEvent(body));
      }
      if (req.method === 'POST' && req.url === '/test-local') {
        const cfg = reloadConfig();
        const lang = resolveLang(cfg.language);
        const result = await dispatchLocalToTargets({
          title: t(lang, 'testLocalTitle'),
          body: t(lang, 'testLocalBody'),
          silent: !cfg.sound.enabled,
          category: typeof body?.category === 'string' && body.category ? body.category : 'reply_finished',
          tag: 'an_test_local',
          conversationId: '',
          autoDismissMode: 'timed',
          autoDismissSeconds: cfg.local.autoDismissSeconds,
          titlePrefix: ''
        });
        return sendJson(200, result);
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
      return sendJson(404, { ok: false, error: 'Not found' });
    } catch (err) {
      return sendJson(500, { ok: false, error: err?.message || String(err) });
    }
  });

  return { server, token, handleEvent, handleDismiss, handleFocus, reloadConfig };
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

  const { server, handleEvent, handleDismiss, handleFocus } = createBridgeServer({
    dataDir: DATA_DIR,
    token,
    getCdpSessions: () => Array.from(attached.values()).filter((s) => !s.client.closed)
  });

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

  async function syncCdpTargets() {
    if (!probeSource) return;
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
          .evaluate("window.__agyNotifyProbe?.version === '1.2.0'")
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
        attached.set(wsUrl, { client, targetId: target.id });
        appendLog('INFO', `Attached CDP target: ${target.title || target.url}`);
      } catch {
        client.close();
      }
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
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  runDaemon().catch((err) => {
    appendLog('ERROR', err?.stack || err?.message || String(err));
    process.exit(1);
  });
}
