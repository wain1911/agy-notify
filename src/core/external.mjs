import { resolveLang, t } from '../shared/i18n.mjs';

const DEFAULT_TIMEOUT_MS = 8000;

async function postJson(url, body, headers = {}, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const text = await res.text().catch(() => '');
    return {
      ok: res.ok,
      status: res.status,
      error: res.ok ? '' : text.slice(0, 200) || `HTTP ${res.status}`,
      latencyMs: Date.now() - start
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err?.name === 'AbortError' ? 'Request timed out' : err?.message || String(err),
      latencyMs: Date.now() - start
    };
  } finally {
    clearTimeout(timer);
  }
}

function buildStandardPayload(formatted, event) {
  return {
    source: 'agy-notify',
    event: event.category,
    subtype: event.subtype,
    title: formatted.externalTitle,
    body: formatted.externalBody,
    sessionId: event.conversationId || '',
    conversationTitle: event.conversationTitle || '',
    time: new Date(event.timestamp || Date.now()).toISOString()
  };
}

/**
 * Send notification to all enabled external forwarders (Discord, Bark, Gotify, Custom Webhook).
 */
export async function dispatchExternalNotifications(
  config,
  formatted,
  event,
  { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
  const ext = config.external || {};
  const jobs = [];
  const std = buildStandardPayload(formatted, event);

  if (ext.discord?.enabled && ext.discord.webhookUrl) {
    const color =
      event.category === 'needs_you' ? 0xf59e0b : event.category === 'error' ? 0xef4444 : 0x3b82f6;
    const discordPayload = {
      content: `**${std.title}**`,
      embeds: [
        {
          title: std.title,
          description: std.body,
          color,
          footer: {
            text: std.sessionId ? `Session: ${std.sessionId.slice(0, 12)}` : 'Antigravity'
          },
          timestamp: std.time
        }
      ]
    };
    jobs.push(
      postJson(ext.discord.webhookUrl, discordPayload, {}, fetchImpl, timeoutMs).then((r) => ({
        channel: 'discord',
        ...r
      }))
    );
  }

  if (ext.bark?.enabled && ext.bark.deviceKey) {
    const baseUrl = (ext.bark.serverUrl || 'https://api.day.app').replace(/\/+$/, '');
    const barkUrl = `${baseUrl}/push`;
    const barkPayload = {
      device_key: ext.bark.deviceKey,
      title: std.title,
      body: std.body,
      group: ext.bark.group || 'Antigravity',
      ...(ext.bark.sound ? { sound: ext.bark.sound } : {})
    };
    jobs.push(
      postJson(barkUrl, barkPayload, {}, fetchImpl, timeoutMs).then((r) => ({
        channel: 'bark',
        ...r
      }))
    );
  }

  if (ext.gotify?.enabled && ext.gotify.serverUrl && ext.gotify.token) {
    const baseUrl = ext.gotify.serverUrl.replace(/\/+$/, '');
    const gotifyUrl = `${baseUrl}/message?token=${encodeURIComponent(ext.gotify.token)}`;
    const gotifyPayload = {
      title: std.title,
      message: std.body,
      priority: Number.isFinite(ext.gotify.priority) ? ext.gotify.priority : 5
    };
    jobs.push(
      postJson(gotifyUrl, gotifyPayload, {}, fetchImpl, timeoutMs).then((r) => ({
        channel: 'gotify',
        ...r
      }))
    );
  }

  if (ext.webhook?.enabled && ext.webhook.url) {
    const headers = {};
    if (ext.webhook.secretHeader && ext.webhook.secretValue) {
      headers[ext.webhook.secretHeader] = ext.webhook.secretValue;
    }
    jobs.push(
      postJson(ext.webhook.url, std, headers, fetchImpl, timeoutMs).then((r) => ({
        channel: 'webhook',
        ...r
      }))
    );
  }

  if (jobs.length === 0) return [];
  return Promise.all(jobs);
}

/**
 * Send a test notification across all enabled external channels (ignoring master switch so user can test before enabling).
 */
export async function testExternalChannels(
  config,
  langSetting,
  { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
  const lang = resolveLang(langSetting || config.language);
  const formatted = {
    externalTitle: t(lang, 'testExternalTitle'),
    externalBody: t(lang, 'testExternalBody')
  };
  const testEvent = {
    category: 'needs_you',
    subtype: 'test',
    conversationId: 'test-session',
    conversationTitle: 'Test Session',
    timestamp: Date.now()
  };

  const results = await dispatchExternalNotifications(config, formatted, testEvent, {
    fetchImpl,
    timeoutMs
  });

  if (results.length === 0) {
    return {
      ok: false,
      message: t(lang, 'noExternalEnabled'),
      results: []
    };
  }

  return {
    ok: results.every((r) => r.ok),
    results
  };
}
