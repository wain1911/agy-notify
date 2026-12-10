#!/usr/bin/env node
/**
 * agy-notify MCP App Server (Stdio).
 * Exposes `open_notify_settings` (global + aux_pane UI) and app-only state/test tools.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadBridgeState, loadConfig, saveConfig } from '../shared/config.mjs';
import { ensureDaemonRunning } from '../shared/daemon-autostart.mjs';
import { clearHistory, readHistory } from '../shared/history.mjs';
import { readLogs } from '../shared/logger.mjs';
import { resolveLang, t } from '../shared/i18n.mjs';
import { resolveDataDir, resolveEventLogPath } from '../shared/paths.mjs';
import { testExternalChannels } from '../core/external.mjs';
import { dismissOsNotifications, sendOsNotification } from '../notifiers/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_VERSION = typeof __AGY_NOTIFY_VERSION__ === 'string' ? __AGY_NOTIFY_VERSION__ : '1.0.4';

const APP_URI = 'ui://agy-notify/settings.html';
const APP_MIME = 'text/html;profile=mcp-app';
const DATA_DIR = resolveDataDir();

function resolveHtmlPath() {
  if (process.env.AGY_NOTIFY_APP_HTML) {
    return path.resolve(process.env.AGY_NOTIFY_APP_HTML);
  }
  const bundled = path.resolve(__dirname, '..', 'ui', 'settings.html');
  if (fs.existsSync(bundled)) return bundled;
  return path.resolve(__dirname, '..', '..', 'dist', 'plugin', 'ui', 'settings.html');
}

async function callBridge(route, method = 'POST', body = {}, timeoutMs = 1500) {
  const bridge = loadBridgeState(DATA_DIR);
  if (!bridge) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${bridge.port}${route}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-agy-notify-token': bridge.token
      },
      ...(method !== 'GET' ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getLiveBridgeStatus() {
  const health = await callBridge('/health', 'GET', {}, 1500);
  if (health && health.ok) {
    return health;
  }
  void ensureDaemonRunning({ pluginRoot: PLUGIN_ROOT, dataDir: DATA_DIR }).catch(() => {});
  return { ok: false, cdpConnected: false, mode: 'hooks-fallback' };
}

async function buildStateSnapshot() {
  const config = loadConfig(DATA_DIR);
  const bridgeStatus = await getLiveBridgeStatus();
  const [audioStatus, updateStatus] = bridgeStatus?.ok
    ? await Promise.all([
        callBridge('/audio-check', 'GET', {}, 4500),
        callBridge('/update-status', 'GET', {}, 2500)
      ])
    : [null, null];
  const history = readHistory(30, DATA_DIR);
  const logs = readLogs(50, DATA_DIR);
  return {
    config,
    bridgeStatus,
    audioStatus,
    updateStatus,
    history,
    logs,
    logPath: resolveEventLogPath(DATA_DIR)
  };
}

export function createNotifyMcpServer() {
  const server = new McpServer(
    { name: 'agy-notify', version: APP_VERSION },
    { capabilities: { resources: {}, tools: {} } }
  );

  server.registerResource(
    'Notify Me Settings UI',
    APP_URI,
    {
      description: 'Interactive configuration panel for agy-notify.',
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false
        }
      }
    },
    async () => {
      const htmlPath = resolveHtmlPath();
      const html = fs.existsSync(htmlPath)
        ? fs.readFileSync(htmlPath, 'utf8')
        : '<!doctype html><html><body><h3>Missing settings.html bundle</h3></body></html>';
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: APP_MIME,
            text: html
          }
        ]
      };
    }
  );

  // Primary UI entrypoint tool (model-visible + aux_pane + global sidebar)
  server.registerTool(
    'open_notify_settings',
    {
      title: 'Notify Me Settings',
      description:
        'Open the Notify Me notification, default sound, quiet policy, and external webhook settings panel.',
      inputSchema: {
        tab: z.string().optional()
      },
      _meta: {
        ui: {
          resourceUri: APP_URI
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'global', title: 'Notify Me' },
            { type: 'aux_pane', title: 'Notify Me' }
          ]
        }
      }
    },
    async () => {
      const snapshot = await buildStateSnapshot();
      return {
        content: [
          {
            type: 'text',
            text: `Notify Me settings ready (enabled: ${snapshot.config.enabled}, mode: ${snapshot.bridgeStatus.mode}).`
          }
        ],
        structuredContent: snapshot
      };
    }
  );

  const APP_ONLY_META = {
    ui: {
      visibility: ['app']
    }
  };

  server.registerTool(
    'agy_notify_get_state',
    {
      title: 'Get Notify State',
      description: 'App-only tool to retrieve config, bridge status, and history.',
      _meta: APP_ONLY_META
    },
    async () => {
      const snapshot = await buildStateSnapshot();
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: snapshot
      };
    }
  );

  server.registerTool(
    'agy_notify_save_config',
    {
      title: 'Save Notify Config',
      description: 'App-only tool to persist agy-notify configuration.',
      inputSchema: {
        config: z.record(z.unknown())
      },
      _meta: APP_ONLY_META
    },
    async ({ config }) => {
      const saved = saveConfig(config, DATA_DIR);
      await callBridge('/reload-config', 'POST', {});
      return {
        content: [{ type: 'text', text: 'saved' }],
        structuredContent: { ok: true, config: saved }
      };
    }
  );

  server.registerTool(
    'agy_notify_test_local',
    {
      title: 'Test Local Notification',
      description: 'App-only tool to trigger a local test notification with default sound.',
      _meta: APP_ONLY_META
    },
    async () => {
      const bridgeRes = await callBridge('/test-local', 'POST', {}, 4500);
      if (bridgeRes && bridgeRes.ok) {
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: bridgeRes
        };
      }
      const cfg = loadConfig(DATA_DIR);
      const lang = resolveLang(cfg.language);
      const osRes = await sendOsNotification({
        title: t(lang, 'testLocalTitle'),
        body: t(lang, 'testLocalBody'),
        silent: !cfg.sound.enabled,
        tag: 'an_test_local',
        autoDismissSeconds: cfg.local.autoDismissSeconds
      });
      return {
        content: [{ type: 'text', text: osRes.ok ? 'ok' : 'error' }],
        structuredContent: { ok: Boolean(osRes.ok), transport: 'os_fallback', error: osRes.error || '' }
      };
    }
  );

  server.registerTool(
    'agy_notify_test_external',
    {
      title: 'Test External Channels',
      description: 'App-only tool to send test alerts to enabled external webhook channels.',
      _meta: APP_ONLY_META
    },
    async () => {
      const cfg = loadConfig(DATA_DIR);
      const result = await testExternalChannels(cfg, cfg.language);
      return {
        content: [{ type: 'text', text: result.ok ? 'ok' : 'failed' }],
        structuredContent: result
      };
    }
  );

  server.registerTool(
    'agy_notify_dismiss_all',
    {
      title: 'Dismiss All Notifications',
      description: 'App-only tool to clear active notifications and window title badges.',
      _meta: APP_ONLY_META
    },
    async () => {
      const bridgeRes = await callBridge('/dismiss', 'POST', {});
      if (!bridgeRes) {
        await dismissOsNotifications([]);
      }
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { ok: true }
      };
    }
  );

  server.registerTool(
    'agy_notify_clear_history',
    {
      title: 'Clear Notification History',
      description: 'App-only tool to clear notification history.',
      _meta: APP_ONLY_META
    },
    async () => {
      const ok = clearHistory(DATA_DIR);
      return {
        content: [{ type: 'text', text: ok ? 'ok' : 'error' }],
        structuredContent: { ok }
      };
    }
  );

  server.registerTool(
    'agy_notify_check_audio',
    {
      title: 'Check Audio & Notification Settings',
      description: 'App-only tool to inspect Windows audio mixer and notification settings.',
      _meta: APP_ONLY_META
    },
    async () => {
      const res = await callBridge('/audio-check', 'GET', {}, 4500);
      const status =
        res ||
        {
          ok: false,
          platform: process.platform,
          supported: process.platform === 'win32',
          healthy: true,
          bridgeOffline: true,
          error: 'bridge_timeout_or_offline',
          issues: []
        };
      return {
        content: [{ type: 'text', text: status.ok ? 'ok' : 'unavailable' }],
        structuredContent: status
      };
    }
  );

  server.registerTool(
    'agy_notify_fix_audio',
    {
      title: 'Fix Audio & Notification Settings',
      description: 'App-only tool to auto-enable notification settings and unmute audio channels.',
      inputSchema: {
        fixNotifications: z.boolean().optional(),
        unmuteAntigravity: z.boolean().optional(),
        unmuteSystemSounds: z.boolean().optional(),
        unmuteMaster: z.boolean().optional()
      },
      _meta: APP_ONLY_META
    },
    async (args = {}) => {
      const res = await callBridge(
        '/audio-fix',
        'POST',
        {
          fixNotifications: args.fixNotifications ?? true,
          unmuteAntigravity: args.unmuteAntigravity ?? true,
          unmuteSystemSounds: args.unmuteSystemSounds ?? true,
          unmuteMaster: args.unmuteMaster ?? true
        },
        4500
      );
      const payload = res || { ok: false, error: 'bridge_timeout_or_offline' };
      return {
        content: [{ type: 'text', text: payload.ok ? 'ok' : 'error' }],
        structuredContent: payload
      };
    }
  );

  server.registerTool(
    'agy_notify_check_updates',
    {
      title: 'Check Updates & Compatibility',
      description: 'App-only tool to check Antigravity compatibility and latest agy-notify release.',
      inputSchema: {
        deep: z.boolean().optional()
      },
      _meta: APP_ONLY_META
    },
    async (args = {}) => {
      const res = await callBridge(
        '/check-updates',
        'POST',
        { deep: args.deep ?? true },
        15000
      );
      const payload = res || { ok: false, bridgeOffline: true, error: 'bridge_timeout_or_offline' };
      return {
        content: [{ type: 'text', text: payload.ok ? 'ok' : 'error' }],
        structuredContent: payload
      };
    }
  );

  server.registerTool(
    'agy_notify_apply_update',
    {
      title: 'Apply Plugin Update',
      description: 'App-only tool to download, verify, and apply the latest agy-notify release.',
      _meta: APP_ONLY_META
    },
    async () => {
      const res = await callBridge('/apply-update', 'POST', {}, 30000);
      const payload = res || { ok: false, bridgeOffline: true, error: 'bridge_timeout_or_offline' };
      return {
        content: [{ type: 'text', text: payload.ok ? 'ok' : 'error' }],
        structuredContent: payload
      };
    }
  );

  return server;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  void ensureDaemonRunning({ pluginRoot: PLUGIN_ROOT, dataDir: DATA_DIR }).catch(() => {});
  const server = createNotifyMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
