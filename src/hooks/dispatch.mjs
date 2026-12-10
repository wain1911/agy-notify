#!/usr/bin/env node
/**
 * Antigravity Lifecycle Hook Dispatcher (hooks/dispatch.mjs).
 * Handles PreToolUse (ask_question), PostToolUse (Artifact RequestFeedback),
 * and Stop (NO_TOOL_CALL / ERROR / MAX_*) cleanly and fails open within <1.2s.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBridgeState, loadConfig } from '../shared/config.mjs';
import { ensureDaemonRunning } from '../shared/daemon-autostart.mjs';
import { resolveDataDir } from '../shared/paths.mjs';
import { appendHistory } from '../shared/history.mjs';
import { writeLog } from '../shared/logger.mjs';
import { DedupeCache, evaluateNotification, truncateSummary } from '../core/engine.mjs';
import { dispatchExternalNotifications } from '../core/external.mjs';
import { getOsForegroundState, sendOsNotification } from '../notifiers/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const PLUGIN_ROOT = path.resolve(path.dirname(__filename), '..');

function getArg(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return fallback;
}

function readStdin(timeoutMs = 500) {
  return new Promise((resolve) => {
    let data = '';
    const timer = setTimeout(() => resolve(data), timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function defaultHookResponse(hookType) {
  if (hookType === 'post_tool_use') return '{}';
  return '{"decision":"allow"}';
}

function extractFirstQuestion(args = {}) {
  if (typeof args.question === 'string' && args.question.trim()) return args.question.trim();
  if (Array.isArray(args.questions) && args.questions.length > 0) {
    const q0 = args.questions[0];
    if (typeof q0 === 'string') return q0;
    if (q0 && typeof q0.question === 'string') return q0.question;
  }
  return '';
}

const IGNORED_TRANSCRIPT_TYPES = new Set([
  'USER_INPUT',
  'SYSTEM_MESSAGE',
  'GENERIC',
  'TOOL_RESULT',
  'TOOL_CALL'
]);

export function extractTailSnippet(transcriptPath) {
  if (!transcriptPath) return '';
  try {
    if (!fs.existsSync(transcriptPath)) return '';
    const stat = fs.statSync(transcriptPath);
    const readBytes = Math.min(stat.size, 65536);
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(readBytes);
    fs.readSync(fd, buf, 0, readBytes, Math.max(0, stat.size - readBytes));
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean).reverse();
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        if (!obj || typeof obj !== 'object') continue;
        if (obj.source === 'USER_EXPLICIT' || obj.source === 'SYSTEM_SDK') continue;
        if (obj.type && IGNORED_TRANSCRIPT_TYPES.has(String(obj.type))) continue;
        if (obj.type && obj.type !== 'PLANNER_RESPONSE') continue;
        const text =
          obj?.content ||
          obj?.response ||
          obj?.text ||
          obj?.message?.content ||
          obj?.plannerResponse?.response ||
          '';
        if (typeof text === 'string' && text.trim()) {
          return truncateSummary(text, 120);
        }
      } catch {
        // Ignore partial first line
      }
    }
  } catch {
    // Ignore transcript read errors
  }
  return '';
}

async function fetchConversationMeta(conversationId) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf || !conversationId) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 350);
  try {
    const res = await fetch(
      `http://${lsAddr}/product.v1.ConversationService/GetConversation`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrf
        },
        body: JSON.stringify({ conversationId }),
        signal: controller.signal
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const conv = data?.conversation || data;
    const title = conv?.annotations?.title || conv?.state?.summary || '';
    const parentId = conv?.metadata?.parentConversationId || '';
    return {
      title: truncateSummary(title, 60),
      isSubagent: Boolean(parentId && parentId !== conversationId)
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Map Antigravity hook stdin payload to an internal agy-notify event, or null if ignored.
 */
export function mapHookPayloadToEvent(hookType, payload = {}) {
  const conversationId = String(payload.conversationId || '').trim();
  const toolName = String(payload.toolCall?.name || '').trim();
  const toolArgs = payload.toolCall?.args || {};

  if (hookType === 'pre_tool_use') {
    if (toolName === 'ask_question') {
      return {
        category: 'needs_you',
        subtype: 'question',
        conversationId,
        summary: truncateSummary(extractFirstQuestion(toolArgs), 120),
        source: 'hook:PreToolUse',
        timestamp: Date.now()
      };
    }
    if (toolName === 'ask_custom_permission') {
      return {
        category: 'needs_you',
        subtype: 'approval',
        conversationId,
        summary: truncateSummary(toolArgs.Grant || toolArgs.grant || '', 120),
        source: 'hook:PreToolUse',
        timestamp: Date.now()
      };
    }
    return null;
  }

  if (hookType === 'post_tool_use') {
    if (toolName !== 'write_file' && toolName !== 'edit_file') return null;
    const meta = toolArgs.ArtifactMetadata || toolArgs.artifactMetadata;
    const reqFeedback = meta?.RequestFeedback ?? meta?.requestFeedback;
    if (!meta || reqFeedback !== true) return null;
    const summary = truncateSummary(
      meta.Summary || meta.summary || toolArgs.Path || toolArgs.path || '',
      120
    );
    return {
      category: 'needs_you',
      subtype: 'plan_review',
      conversationId,
      summary,
      source: 'hook:PostToolUse',
      timestamp: Date.now()
    };
  }

  if (hookType === 'stop') {
    const reason = String(payload.terminationReason || '').trim();
    if (reason === 'USER_CANCELED') return null;

    const isError =
      reason === 'ERROR' ||
      reason === 'MAX_INVOCATIONS' ||
      reason === 'MAX_FORCED_INVOCATIONS' ||
      reason === 'MAX_TOKEN_BUDGET_EXCEEDED' ||
      Boolean(payload.error);

    const summary = isError
      ? truncateSummary(payload.error || reason, 120)
      : extractTailSnippet(payload.transcriptPath);

    return {
      category: isError ? 'error' : 'reply_finished',
      subtype: isError ? reason.toLowerCase() || 'error' : 'completed',
      conversationId,
      summary,
      reason,
      source: 'hook:Stop',
      timestamp: Date.now()
    };
  }

  return null;
}

async function sendToBridge(event, dataDir) {
  const bridge = loadBridgeState(dataDir);
  if (!bridge) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`http://127.0.0.1:${bridge.port}/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-agy-notify-token': bridge.token,
        'x-agy-notify-async': '1'
      },
      body: JSON.stringify(event),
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

export async function processHook(hookType, payload, { dataDir } = {}) {
  const baseEvent = mapHookPayloadToEvent(hookType, payload);
  if (!baseEvent) return { skipped: true, reason: 'unmatched_hook_event' };

  const meta = await fetchConversationMeta(baseEvent.conversationId);
  if (meta) {
    if (meta.title && !baseEvent.conversationTitle) baseEvent.conversationTitle = meta.title;
    if (meta.isSubagent) baseEvent.isSubagent = true;
  }

  const resolvedDir = resolveDataDir(dataDir);
  const bridgeRes = await sendToBridge(baseEvent, resolvedDir);
  if (bridgeRes && bridgeRes.ok) {
    return { via: 'cdp-bridge', ...bridgeRes };
  }
  void ensureDaemonRunning({ pluginRoot: PLUGIN_ROOT, dataDir: resolvedDir }).catch(() => {});

  // Fallback when CDP daemon is not running
  const cfg = loadConfig(resolvedDir);
  const fg = getOsForegroundState();
  const evaluation = evaluateNotification({
    config: cfg,
    event: baseEvent,
    windowState: {
      isFocused: fg.isFocused,
      visibilityState: fg.isFocused ? 'visible' : 'hidden',
      activeConversationId: ''
    },
    dedupeCache: new DedupeCache(1000)
  });

  let localOk = false;
  if (evaluation.shouldNotifyLocal) {
    const osRes = await sendOsNotification({
      title: evaluation.formatted.localTitle,
      body: evaluation.formatted.localBody,
      silent: !cfg.sound.enabled,
      tag: evaluation.formatted.toastTag,
      autoDismissSeconds:
        cfg.local.autoDismissMode === 'timed' || cfg.local.autoDismissMode === 'both'
          ? cfg.local.autoDismissSeconds
          : 0
    });
    localOk = Boolean(osRes?.ok);
  }

  let externalResults = [];
  if (evaluation.shouldNotifyExternal) {
    externalResults = await dispatchExternalNotifications(
      cfg,
      evaluation.formatted,
      evaluation.event,
      { timeoutMs: 1200 }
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
        localDispatched: localOk,
        externalResults
      },
      resolvedDir
    );
  }

  return {
    via: 'hook-fallback',
    reason: evaluation.reason,
    localOk,
    externalResults
  };
}

async function main() {
  const hookType = getArg('--event', '');
  const out = defaultHookResponse(hookType);
  try {
    const raw = await readStdin(450);
    if (raw.trim()) {
      const payload = JSON.parse(raw);
      await processHook(hookType, payload);
    }
  } catch (err) {
    // Fail open: never block Antigravity agent execution, but record error code
    writeLog({
      level: 'ERROR',
      code: 'ERR_HOOK_DISPATCH',
      component: 'hooks/dispatch',
      message: err?.message || String(err),
      details: { hookType, errCode: err?.code || '' }
    });
  } finally {
    process.stdout.write(out + '\n');
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main().catch(() => {
    process.stdout.write(defaultHookResponse(getArg('--event', '')) + '\n');
    process.exit(0);
  });
}
