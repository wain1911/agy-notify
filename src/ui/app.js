import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps';

const UI_STRINGS = {
  'zh-CN': {
    subtitle: '智能体审批、提问、回复完成与外部推送提醒（使用 Antigravity 默认音效）',
    statusCdp: 'CDP 混合模式已连接',
    statusFallback: 'Hooks 降级模式（未检测到 CDP）',
    saved: '设置已自动保存',
    secEvents: '提醒事件',
    evNeedsYou: '需要你操作（审批 / 方案确认 / 提问）',
    evNeedsYouHint: '工具审批弹窗、Artifact 方案确认或提问等待输入时立即提醒',
    evReplyFinished: '回复完成（含后台并发会话）',
    evReplyFinishedHint: '智能体完成本轮回复或后台长任务结束时提醒',
    evError: '异常中断与上限提醒',
    evErrorHint: '执行报错或触达最大轮次 / Token 上限时提醒',
    evIgnoreSubagents: '忽略子代理内部步骤',
    evIgnoreSubagentsHint: '仅在主对话需要你或结束时提醒，避免子任务刷屏',
    secLocal: '本地通知与默认音效',
    locInteractiveToast: '交互式桌面通知（点击跳回 / 回复输入框 / 允许一次与拒绝）',
    locInteractiveToastHint: '提示：需先在 Antigravity 客户端「Settings → Notifications」中关闭「Enable notifications for agent」才可使用（避免出现两个弹窗）；关闭此开关则回退为复用客户端自带弹窗。',
    locEnabled: '启用本地桌面通知',
    locEnabledHint: '支持点击通知唤起窗口，并自动跳转到对应会话',
    sndEnabled: '播放 Antigravity 默认提示音',
    sndEnabledHint: '复用系统与客户端默认提示音；关闭则静音弹窗',
    locQuietPolicy: '防骚扰时机',
    locQuietPolicyHint: '控制何时静默、何时弹出桌面通知',
    qpMuteActive: '仅当前对话静默（推荐）',
    qpBackground: '仅后台窗口时提醒',
    qpAlways: '总是提醒',
    locAutoDismissMode: '自动收起策略',
    locAutoDismissModeHint: '定时自动消失或切回窗口后自动关闭',
    adBoth: '定时 + 切回立刻收起',
    adOnFocus: '仅切回后收起',
    adTimed: '仅定时自动消失',
    locDismissOnFocus: '切回页面立刻收起残留通知',
    locDismissOnFocusHint: '切回 Antigravity 或切换回目标会话时自动清除旧通知',
    locTitleBadge: '窗口标题状态标记',
    locTitleBadgeHint: '在窗口标题前缀显示「需要你·」「完成·」「出错·」',
    locSuppressDup: '抑制官方重复完成提示',
    locSuppressDupHint: '避免与 Antigravity 自带完成通知同时发声或重复弹窗',
    secPrivacy: '隐私保护与本地测试',
    privLocal: '本地通知隐藏细节',
    privLocalHint: '开启后桌面通知仅显示状态与会话名，隐藏命令/提问/回复摘要',
    privExternal: '外部推送隐藏细节',
    privExternalHint: '开启后 Discord / Bark / Gotify / Webhook 仅发送状态与会话名',
    btnTestLocal: '发送本地测试通知',
    btnDismissAll: '清除全部通知',
    secExternal: '外部通知转发 (Webhook)',
    extRespectQuiet: '遵循本地防骚扰策略',
    extRespectQuietHint: '关闭后即使窗口在前台也会始终向外转发提醒',
    evNeedsYouShort: '需要操作',
    evReplyFinishedShort: '回复完成',
    evErrorShort: '异常中断',
    customWebhook: '自定义 POST JSON Webhook',
    btnTestExternal: '发送外部测试通知',
    secHistory: '最近通知记录',
    btnClearHistory: '清空记录',
    noHistory: '暂无通知记录。',
    testing: '正在发送测试…',
    testLocalOk: '已触发本地测试通知（{transport}）',
    testLocalFail: '本地测试通知失败：{error}',
    dismissed: '已清除所有活动通知与标题标记'
  },
  en: {
    subtitle: 'Approval, question, reply completion & external push alerts (Antigravity default sound)',
    statusCdp: 'CDP Hybrid Connected',
    statusFallback: 'Hooks Fallback (No CDP)',
    saved: 'Settings saved',
    secEvents: 'Trigger Events',
    evNeedsYou: 'Needs You (Approval / Plan / Question)',
    evNeedsYouHint: 'Alert immediately on permission prompts, plan review, or questions',
    evReplyFinished: 'Reply Finished (incl. background chats)',
    evReplyFinishedHint: 'Alert when a turn or background conversation completes',
    evError: 'Errors & Limit Interruptions',
    evErrorHint: 'Alert when a run stops due to an error or token/turn limit',
    evIgnoreSubagents: 'Ignore Subagent Internal Steps',
    evIgnoreSubagentsHint: 'Avoid noisy alerts from nested subagents',
    secLocal: 'Local Alerts & Default Sound',
    locInteractiveToast: 'Interactive Desktop Toast (Click-to-Focus / Quick Reply / Allow Once & Reject)',
    locInteractiveToastHint: 'Note: Turn off "Enable notifications for agent" in Antigravity Settings → Notifications to use without duplicate popups; switch off to reuse Antigravity built-in popups.',
    locEnabled: 'Enable Desktop Notifications',
    locEnabledHint: 'Click any notification to restore Antigravity and open the chat',
    sndEnabled: 'Play Antigravity Default Sound',
    sndEnabledHint: 'Uses native Antigravity/OS default sound; disable to mute',
    locQuietPolicy: 'Anti-Disturb Quiet Policy',
    locQuietPolicyHint: 'Control when local desktop notifications are suppressed',
    qpMuteActive: 'Mute Active Chat Only (Recommended)',
    qpBackground: 'Background Window Only',
    qpAlways: 'Always Notify',
    locAutoDismissMode: 'Auto-Dismiss Mode',
    locAutoDismissModeHint: 'Dismiss on timeout and/or when returning to the window',
    adBoth: 'Timed + Dismiss on Focus',
    adOnFocus: 'Dismiss on Focus Only',
    adTimed: 'Timed Only',
    locDismissOnFocus: 'Dismiss Stale Notifications on Focus',
    locDismissOnFocusHint: 'Automatically clear pending toasts when switching back to Antigravity',
    locTitleBadge: 'Window Title Status Badge',
    locTitleBadgeHint: 'Prefix window title with "Needs you · ", "Done · ", or "Error · "',
    locSuppressDup: 'Suppress Duplicate Built-in Alerts',
    locSuppressDupHint: 'Prevent double chimes with Antigravity built-in completion notifications',
    secPrivacy: 'Privacy & Local Test',
    privLocal: 'Hide Local Notification Details',
    privLocalHint: 'Show only status and conversation title on desktop toasts',
    privExternal: 'Hide External Push Details',
    privExternalHint: 'Strip command/question/reply snippets from external webhooks',
    btnTestLocal: 'Send Local Test',
    btnDismissAll: 'Dismiss All',
    secExternal: 'External Forwarding (Webhooks)',
    extRespectQuiet: 'Respect Local Quiet Policy',
    extRespectQuietHint: 'Turn off to always forward externally even when Antigravity is focused',
    evNeedsYouShort: 'Needs You',
    evReplyFinishedShort: 'Reply Finished',
    evErrorShort: 'Error',
    customWebhook: 'Custom POST JSON Webhook',
    btnTestExternal: 'Send External Test',
    secHistory: 'Recent Notifications',
    btnClearHistory: 'Clear',
    noHistory: 'No notifications recorded yet.',
    testing: 'Sending test…',
    testLocalOk: 'Local test sent ({transport})',
    testLocalFail: 'Local test failed: {error}',
    dismissed: 'Cleared active notifications and title badges'
  }
};

let currentConfig = null;
let currentBridgeStatus = { cdpConnected: false };
let currentHistory = [];
let saveTimer = null;

function resolveUiLang() {
  const pref = currentConfig?.language || 'auto';
  if (pref === 'zh-CN' || pref === 'en') return pref;
  return /^zh\b/i.test(navigator.language || '') ? 'zh-CN' : 'en';
}

function uiT(key, vars = {}) {
  const lang = resolveUiLang();
  let str = UI_STRINGS[lang]?.[key] ?? UI_STRINGS.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{${k}}`, String(v ?? ''));
  }
  return str;
}

function applyI18n() {
  document.getElementById('ui-subtitle').textContent = uiT('subtitle');
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = uiT(el.getAttribute('data-i18n'));
  });
  document.querySelectorAll('[data-i18n-opt]').forEach((el) => {
    el.textContent = uiT(el.getAttribute('data-i18n-opt'));
  });
  const pill = document.getElementById('status-pill');
  if (currentBridgeStatus?.cdpConnected) {
    pill.textContent = uiT('statusCdp');
    pill.className = 'pill pill-ok';
  } else {
    pill.textContent = uiT('statusFallback');
    pill.className = 'pill pill-warn';
  }
  renderHistory();
}

function renderHistory() {
  const listEl = document.getElementById('history-list');
  if (!listEl) return;
  if (!Array.isArray(currentHistory) || currentHistory.length === 0) {
    listEl.innerHTML = `<div class="hint">${uiT('noHistory')}</div>`;
    return;
  }
  listEl.innerHTML = currentHistory
    .map((item) => {
      const timeStr = new Date(item.time).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
      const div = document.createElement('div');
      div.className = 'history-item';
      const left = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = item.title || item.category;
      const bodyDiv = document.createElement('div');
      bodyDiv.className = 'hint';
      bodyDiv.textContent = item.body || '';
      left.append(strong, bodyDiv);
      const meta = document.createElement('div');
      meta.className = 'history-meta';
      meta.textContent = `${timeStr} · ${item.source || 'hook'}`;
      div.append(left, meta);
      return div.outerHTML;
    })
    .join('');
}

function bindConfigToDom(cfg) {
  currentConfig = structuredClone(cfg);
  const setChecked = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(v);
  };
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v ?? '';
  };

  setChecked('cfg-enabled', cfg.enabled);
  setVal('lang-select', cfg.language);

  setChecked('cfg-ev-needsYou', cfg.events?.needsYou);
  setChecked('cfg-ev-replyFinished', cfg.events?.replyFinished);
  setChecked('cfg-ev-error', cfg.events?.error);
  setChecked('cfg-ev-ignoreSubagents', cfg.events?.ignoreSubagents);

  setChecked('cfg-loc-enabled', cfg.local?.enabled);
  setChecked('cfg-loc-interactiveToast', cfg.local?.interactiveToast);
  setChecked('cfg-snd-enabled', cfg.sound?.enabled);
  setVal('cfg-loc-quietPolicy', cfg.local?.quietPolicy);
  setVal('cfg-loc-autoDismissMode', cfg.local?.autoDismissMode);
  setVal('cfg-loc-autoDismissSeconds', cfg.local?.autoDismissSeconds);
  setChecked('cfg-loc-dismissOnFocus', cfg.local?.dismissOnFocus);
  setChecked('cfg-loc-titleBadge', cfg.local?.titleBadge);
  setChecked('cfg-loc-suppressBuiltinDuplicates', cfg.local?.suppressBuiltinDuplicates);

  setChecked('cfg-priv-hideLocalDetails', cfg.privacy?.hideLocalDetails);
  setChecked('cfg-priv-hideExternalDetails', cfg.privacy?.hideExternalDetails);

  setChecked('cfg-ext-enabled', cfg.external?.enabled);
  setChecked('cfg-ext-respectQuietPolicy', cfg.external?.respectQuietPolicy);
  setChecked('cfg-ext-ev-needsYou', cfg.external?.events?.needsYou);
  setChecked('cfg-ext-ev-replyFinished', cfg.external?.events?.replyFinished);
  setChecked('cfg-ext-ev-error', cfg.external?.events?.error);

  setChecked('cfg-ext-discord-enabled', cfg.external?.discord?.enabled);
  setVal('cfg-ext-discord-webhookUrl', cfg.external?.discord?.webhookUrl);

  setChecked('cfg-ext-bark-enabled', cfg.external?.bark?.enabled);
  setVal('cfg-ext-bark-serverUrl', cfg.external?.bark?.serverUrl);
  setVal('cfg-ext-bark-deviceKey', cfg.external?.bark?.deviceKey);

  setChecked('cfg-ext-gotify-enabled', cfg.external?.gotify?.enabled);
  setVal('cfg-ext-gotify-serverUrl', cfg.external?.gotify?.serverUrl);
  setVal('cfg-ext-gotify-token', cfg.external?.gotify?.token);

  setChecked('cfg-ext-webhook-enabled', cfg.external?.webhook?.enabled);
  setVal('cfg-ext-webhook-url', cfg.external?.webhook?.url);
  setVal('cfg-ext-webhook-secretHeader', cfg.external?.webhook?.secretHeader);
  setVal('cfg-ext-webhook-secretValue', cfg.external?.webhook?.secretValue);

  applyI18n();
}

function readConfigFromDom() {
  const checked = (id) => Boolean(document.getElementById(id)?.checked);
  const val = (id) => String(document.getElementById(id)?.value ?? '').trim();
  return {
    ...(currentConfig || {}),
    enabled: checked('cfg-enabled'),
    language: val('lang-select') || 'auto',
    events: {
      needsYou: checked('cfg-ev-needsYou'),
      replyFinished: checked('cfg-ev-replyFinished'),
      error: checked('cfg-ev-error'),
      ignoreSubagents: checked('cfg-ev-ignoreSubagents')
    },
    sound: {
      enabled: checked('cfg-snd-enabled'),
      mode: 'antigravity_default'
    },
    local: {
      enabled: checked('cfg-loc-enabled'),
      interactiveToast: checked('cfg-loc-interactiveToast'),
      quietPolicy: val('cfg-loc-quietPolicy'),
      autoDismissMode: val('cfg-loc-autoDismissMode'),
      autoDismissSeconds: Number.parseInt(val('cfg-loc-autoDismissSeconds'), 10) || 10,
      dismissOnFocus: checked('cfg-loc-dismissOnFocus'),
      titleBadge: checked('cfg-loc-titleBadge'),
      suppressBuiltinDuplicates: checked('cfg-loc-suppressBuiltinDuplicates')
    },
    privacy: {
      hideLocalDetails: checked('cfg-priv-hideLocalDetails'),
      hideExternalDetails: checked('cfg-priv-hideExternalDetails')
    },
    external: {
      enabled: checked('cfg-ext-enabled'),
      respectQuietPolicy: checked('cfg-ext-respectQuietPolicy'),
      events: {
        needsYou: checked('cfg-ext-ev-needsYou'),
        replyFinished: checked('cfg-ext-ev-replyFinished'),
        error: checked('cfg-ext-ev-error')
      },
      discord: {
        enabled: checked('cfg-ext-discord-enabled'),
        webhookUrl: val('cfg-ext-discord-webhookUrl')
      },
      bark: {
        ...(currentConfig?.external?.bark || {}),
        enabled: checked('cfg-ext-bark-enabled'),
        serverUrl: val('cfg-ext-bark-serverUrl') || 'https://api.day.app',
        deviceKey: val('cfg-ext-bark-deviceKey')
      },
      gotify: {
        ...(currentConfig?.external?.gotify || {}),
        enabled: checked('cfg-ext-gotify-enabled'),
        serverUrl: val('cfg-ext-gotify-serverUrl'),
        token: val('cfg-ext-gotify-token')
      },
      webhook: {
        enabled: checked('cfg-ext-webhook-enabled'),
        url: val('cfg-ext-webhook-url'),
        secretHeader: val('cfg-ext-webhook-secretHeader'),
        secretValue: val('cfg-ext-webhook-secretValue')
      }
    }
  };
}

function showSavedBanner() {
  const banner = document.getElementById('save-banner');
  banner.textContent = uiT('saved');
  banner.classList.remove('hidden');
  setTimeout(() => banner.classList.add('hidden'), 1800);
}

const APP_VERSION = typeof __AGY_NOTIFY_VERSION__ === 'string' ? __AGY_NOTIFY_VERSION__ : '1.0.1';
const app = new App({ name: 'Notify Me', version: APP_VERSION }, {});

function applyStatePayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (payload.bridgeStatus) currentBridgeStatus = payload.bridgeStatus;
  if (Array.isArray(payload.history)) currentHistory = payload.history;
  if (payload.config) bindConfigToDom(payload.config);
}

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    applyStatePayload(result.structuredContent);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function persistConfig() {
  const next = readConfigFromDom();
  currentConfig = next;
  applyI18n();
  const res = await app.callServerTool({
    name: 'agy_notify_save_config',
    arguments: { config: next }
  });
  if (res?.structuredContent?.config) {
    currentConfig = res.structuredContent.config;
  }
  showSavedBanner();
}

function scheduleSave(delayMs = 250) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void persistConfig();
  }, delayMs);
}

document.querySelectorAll('input, select').forEach((el) => {
  const isText = el.type === 'text' || el.type === 'url' || el.type === 'password' || el.type === 'number';
  el.addEventListener(isText ? 'input' : 'change', () => {
    scheduleSave(isText ? 450 : 60);
  });
});

document.getElementById('btn-test-local').addEventListener('click', async () => {
  const out = document.getElementById('local-test-result');
  out.textContent = uiT('testing');
  out.classList.remove('hidden');
  const res = await app.callServerTool({ name: 'agy_notify_test_local', arguments: {} });
  const sc = res?.structuredContent || {};
  out.textContent = sc.ok
    ? uiT('testLocalOk', { transport: sc.transport || 'os' })
    : uiT('testLocalFail', { error: sc.error || 'unknown' });
});

document.getElementById('btn-dismiss-all').addEventListener('click', async () => {
  const out = document.getElementById('local-test-result');
  await app.callServerTool({ name: 'agy_notify_dismiss_all', arguments: {} });
  out.textContent = uiT('dismissed');
  out.classList.remove('hidden');
});

document.getElementById('btn-test-external').addEventListener('click', async () => {
  const out = document.getElementById('external-test-result');
  out.textContent = uiT('testing');
  out.classList.remove('hidden');
  await persistConfig();
  const res = await app.callServerTool({ name: 'agy_notify_test_external', arguments: {} });
  const sc = res?.structuredContent || {};
  if (Array.isArray(sc.results) && sc.results.length > 0) {
    out.textContent = sc.results
      .map((r) => `${r.channel}: ${r.ok ? `OK (${r.status}, ${r.latencyMs}ms)` : `FAIL (${r.error})`}`)
      .join('\n');
  } else {
    out.textContent = sc.message || 'Done';
  }
});

document.getElementById('btn-clear-history').addEventListener('click', async () => {
  await app.callServerTool({ name: 'agy_notify_clear_history', arguments: {} });
  currentHistory = [];
  renderHistory();
});

await app.connect();
const hostCtx = app.getHostContext();
if (hostCtx?.theme) applyDocumentTheme(hostCtx.theme);
if (hostCtx?.styles?.variables) applyHostStyleVariables(hostCtx.styles.variables);

try {
  const stateRes = await app.callServerTool({ name: 'agy_notify_get_state', arguments: {} });
  if (stateRes?.structuredContent) {
    applyStatePayload(stateRes.structuredContent);
  }
} catch {
  // Initial toolresult will populate state when opened via tool call
}
