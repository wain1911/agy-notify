import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps';

const UI_SECTIONS_STORAGE_KEY = 'agy_notify_ui_sections_v1';

const UI_STRINGS = {
  'zh-CN': {
    subtitle: '智能体审批、提问、回复完成与外部推送提醒（使用 Antigravity 默认音效）',
    statusCdp: 'CDP 混合模式已连接',
    statusFallback: 'Hooks 降级模式（未检测到 CDP）',
    saved: '设置已自动保存',
    audioCheckTitle: '声音与通知环境自检',
    audioCheckBadgeOk: '正常',
    audioCheckBadgeBypass: '独立音轨已就绪',
    audioCheckBadgeWarn: '需要修复',
    audioCheckBadgeOff: '非 Windows / 离线',
    audioCheckBadgeStale: '需重载插件',
    audioCheckOk: 'Windows 通知开关、Antigravity 进程音量与提醒声音均正常，无需手动调整。',
    audioCheckBypass:
      '检测到 Windows「系统声音」处于静音/零音量，插件已自动启用独立音轨播报（不影响你的编曲静音设置）。',
    audioCheckWarn: '检测到以下项可能影响弹窗或提示音：',
    audioCheckOffline: '守护进程未连接或当前非 Windows 系统，仅在 Windows 桌面环境下执行音量与通知自检。',
    audioCheckStale: '插件 MCP 服务仍是旧版本进程，请在 Antigravity 中重载插件（或重启 Antigravity）后再点「重新检测」。',
    audioCheckError: '声音自检调用失败：{error}',
    audioChecking: '正在检测系统声音与通知设置…',
    audioFixing: '正在自动修复…',
    audioFixed: '已完成自动修复。',
    btnAudioRecheck: '重新检测',
    btnAudioFix: '一键修复 / 解除静音',
    issue_master_muted: 'Windows 主音量已被静音',
    issue_master_volume_zero: 'Windows 主音量为 0%',
    issue_system_sounds_muted: 'Windows 音量合成器「系统声音」已静音（独立音轨已自动绕过，点一键修复可解除）',
    issue_system_sounds_volume_zero: 'Windows「系统声音」音量为 0%（独立音轨已自动绕过）',
    issue_antigravity_session_muted: 'Antigravity 进程在音量合成器中被静音',
    issue_antigravity_session_volume_zero: 'Antigravity 进程音量为 0%',
    issue_global_toast_disabled: 'Windows 系统通知总开关被关闭',
    issue_app_notifications_disabled: 'Windows 中 Antigravity 通知权限被关闭',
    issue_app_sound_disabled: 'Windows 中 Antigravity「允许通知播放声音」未开启',
    updateCheckTitle: '版本更新与 Antigravity 兼容体检',
    updateBadgeOk: '已最新 · 兼容',
    updateBadgeAvail: '发现新版 v{version}',
    updateBadgeWarn: '兼容异常',
    updateBadgeOff: '离线 / 未检测',
    updateSummaryDefault: '插件 v{pluginVer} · Antigravity {agVer}（点击右侧立即执行深度体检与版本检查）',
    updateSummaryLatest: '当前已是最新 v{pluginVer} · Antigravity {agVer} 兼容体检正常',
    updateSummaryAvail: '发现新版本 v{latest}（当前 v{pluginVer}）· Antigravity {agVer}',
    updateSummaryCompatWarn: 'Antigravity {agVer} 兼容体检发现 {count} 项阻断异常，建议升级或查看详情：',
    updateSummaryError: '检查更新失败：{error}',
    updateChecking: '正在扫描 Antigravity 兼容状态并检查更新…',
    updateApplying: '正在下载、校验 SHA-256 并更新插件…',
    updateAppliedOk: '已更新至 v{version}（守护进程已热重启）！',
    updateAppliedReload: '已更新至 v{version}！建议重载插件或重启 Antigravity 以刷新 MCP 界面。',
    updateApplyFail: '更新失败：{error}',
    btnUpdateCheck: '检查更新 / 体检',
    btnUpdateApply: '一键更新',
    auMode: '随 Antigravity 更新检查策略',
    auModeHint: '检测到新版本时仅提醒还是自动下载校验并安装',
    auNotify: '仅提醒，手动一键更新（推荐）',
    auAuto: '静默自动更新并重启守护进程',
    auOff: '关闭自动检查',
    auCheckOnAg: 'Antigravity 升级时自动深度体检',
    auCheckOnAgHint: '检测到宿主版本号变化时自动校验关键界面选择器与 RPC',
    auCustomBaseUrl: '自定义镜像 / 更新源前缀（可选）',
    auCustomBaseUrlHint: '留空使用官方 GitHub Releases；可填写代理前缀或 Release JSON 地址',
    secEvents: '提醒事件',
    evNeedsYou: '需要你操作（审批 / 方案确认 / 提问）',
    evNeedsYouHint: '工具审批弹窗、Artifact 方案确认或提问等待输入时立即提醒',
    evReplyFinished: '回复完成（含后台并发会话）',
    evReplyFinishedHint: '智能体完成本轮回复或后台长任务结束时提醒',
    evError: '异常中断与上限提醒',
    evErrorHint: '执行报错或触达最大轮次 / Token 上限时提醒',
    evIgnoreSubagents: '忽略子代理内部步骤',
    evIgnoreSubagentsHint: '仅在主对话需要你或结束时提醒，避免子任务刷屏',
    secLocal: '本地通知与声音',
    secAdvanced: '进阶本地与隐私设置',
    locInteractiveToast: '交互式桌面通知（点击跳回 / 回复输入框 / 允许一次与拒绝）',
    locInteractiveToastHint:
      '开启后直接由插件弹出可点击跳回、可回复和审批的卡片；建议在客户端 Settings → Notifications 关闭 Enable notifications for agent 避免双弹窗。',
    locEnabled: '启用本地桌面通知',
    locEnabledHint: '支持点击通知唤起窗口，并自动跳转到对应会话',
    sndEnabled: '播放提醒提示音',
    sndEnabledHint: '优先复用 Antigravity 内置音效，失败时自动走独立音轨兜底',
    locQuietPolicy: '提醒时机',
    locQuietPolicyHint: '控制反重力页面打开时是否同样提醒',
    qpAlways: '总是提醒（含页面打开时，推荐）',
    qpMuteActive: '仅当前对话静默',
    qpBackground: '仅后台窗口时提醒',
    locAutoDismissMode: '自动收起策略',
    locAutoDismissModeHint: '定时自动消失或切回窗口后自动关闭',
    adBoth: '定时 + 切回立刻收起',
    adOnFocus: '仅切回后收起',
    adTimed: '仅定时自动消失',
    locDismissOnFocus: '后台切回页面收起残留通知',
    locDismissOnFocusHint: '从其他窗口切回 Antigravity 时自动清除旧通知',
    locTitleBadge: '窗口标题状态标记',
    locTitleBadgeHint: '在窗口标题前缀显示「需要你·」「完成·」「出错·」',
    locSuppressDup: '抑制官方重复完成提示',
    locSuppressDupHint: '避免与 Antigravity 自带完成通知同时发声或重复弹窗',
    privLocal: '本地通知隐藏细节',
    privLocalHint: '开启后桌面通知仅显示状态与会话名，隐藏命令/提问/回复摘要',
    privExternal: '外部推送隐藏细节',
    privExternalHint: '开启后 Discord / Bark / Gotify / Webhook 仅发送状态与会话名',
    btnTestLocal: '发送本地测试通知',
    btnDismissAll: '清除全部通知',
    secExternal: '外部通知转发 (Webhook)',
    extRespectQuiet: '遵循本地防骚扰策略',
    extRespectQuietHint: '关闭后即使窗口在前台也会始终向外转发提醒',
    extOff: '未启用',
    extActiveCount: '已启用 · {n} 通道',
    advSummary: '{sec}s · 标题标记{badge}',
    onText: '开',
    offText: '关',
    histCount: '{n} 条',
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
    audioCheckTitle: 'Audio & Notification Self-Check',
    audioCheckBadgeOk: 'Healthy',
    audioCheckBadgeBypass: 'Independent Audio Ready',
    audioCheckBadgeWarn: 'Action Needed',
    audioCheckBadgeOff: 'Offline / Non-Win32',
    audioCheckBadgeStale: 'Reload Required',
    audioCheckOk: 'Windows notification switches, Antigravity audio, and sounds are all healthy.',
    audioCheckBypass:
      'Windows "System Sounds" is muted/0%, so independent audio track playback is active automatically.',
    audioCheckWarn: 'Issues detected that may block popups or sounds:',
    audioCheckOffline: 'Daemon offline or non-Windows platform; Windows mixer/toast checks run on Windows desktop.',
    audioCheckStale: 'MCP server is still running an older version. Reload plugins or restart Antigravity, then click Re-check.',
    audioCheckError: 'Audio check failed: {error}',
    audioChecking: 'Checking Windows audio & notification settings…',
    audioFixing: 'Applying fixes…',
    audioFixed: 'Audio & notification settings updated.',
    btnAudioRecheck: 'Re-check',
    btnAudioFix: 'One-Click Fix / Unmute',
    issue_master_muted: 'Windows master output is muted',
    issue_master_volume_zero: 'Windows master volume is 0%',
    issue_system_sounds_muted: 'Windows "System Sounds" is muted (bypassed automatically; click Fix to unmute)',
    issue_system_sounds_volume_zero: 'Windows "System Sounds" volume is 0% (bypassed automatically)',
    issue_antigravity_session_muted: 'Antigravity audio session is muted in Volume Mixer',
    issue_antigravity_session_volume_zero: 'Antigravity audio session volume is 0%',
    issue_global_toast_disabled: 'Windows global notifications (ToastEnabled) are turned off',
    issue_app_notifications_disabled: 'Windows notifications for Antigravity are disabled',
    issue_app_sound_disabled: 'Windows "Allow notifications to play sounds" for Antigravity is off',
    updateCheckTitle: 'Updates & Antigravity Compatibility',
    updateBadgeOk: 'Up to date · Compatible',
    updateBadgeAvail: 'Update v{version}',
    updateBadgeWarn: 'Compat Warning',
    updateBadgeOff: 'Offline / Unchecked',
    updateSummaryDefault: 'Plugin v{pluginVer} · Antigravity {agVer} (click to run deep compatibility & release check)',
    updateSummaryLatest: 'Up to date (v{pluginVer}) · Antigravity {agVer} compatibility check passed',
    updateSummaryAvail: 'New version v{latest} available (current v{pluginVer}) · Antigravity {agVer}',
    updateSummaryCompatWarn: 'Antigravity {agVer} compatibility check found {count} blocking issue(s):',
    updateSummaryError: 'Update check failed: {error}',
    updateChecking: 'Scanning Antigravity compatibility & checking GitHub Releases…',
    updateApplying: 'Downloading, verifying SHA-256, and applying update…',
    updateAppliedOk: 'Updated to v{version} (daemon restarted)!',
    updateAppliedReload: 'Updated to v{version}! Reload plugin or restart Antigravity to refresh MCP UI.',
    updateApplyFail: 'Update failed: {error}',
    btnUpdateCheck: 'Check Updates / Compat',
    btnUpdateApply: 'Update Now',
    auMode: 'Update Check Policy',
    auModeHint: 'Choose whether to notify only or auto-install verified releases',
    auNotify: 'Notify only, manual one-click update (Recommended)',
    auAuto: 'Silent auto-update & restart daemon',
    auOff: 'Disable automatic checks',
    auCheckOnAg: 'Deep Compat Check on Antigravity Upgrade',
    auCheckOnAgHint: 'Automatically verify selectors and RPCs when Antigravity updates',
    auCustomBaseUrl: 'Custom Mirror / Release URL (Optional)',
    auCustomBaseUrlHint: 'Leave empty for official GitHub Releases, or enter a mirror prefix / JSON URL',
    secEvents: 'Trigger Events',
    evNeedsYou: 'Needs You (Approval / Plan / Question)',
    evNeedsYouHint: 'Alert immediately on permission prompts, plan review, or questions',
    evReplyFinished: 'Reply Finished (incl. background chats)',
    evReplyFinishedHint: 'Alert when a turn or background conversation completes',
    evError: 'Errors & Limit Interruptions',
    evErrorHint: 'Alert when a run stops due to an error or token/turn limit',
    evIgnoreSubagents: 'Ignore Subagent Internal Steps',
    evIgnoreSubagentsHint: 'Avoid noisy alerts from nested subagents',
    secLocal: 'Local Alerts & Sound',
    secAdvanced: 'Advanced Local & Privacy Settings',
    locInteractiveToast: 'Interactive Desktop Toast (Click-to-Focus / Quick Reply / Allow Once & Reject)',
    locInteractiveToastHint:
      'Interactive cards with focus jump, reply box, and approval buttons; turn off "Enable notifications for agent" in Antigravity Settings → Notifications to avoid duplicates.',
    locEnabled: 'Enable Desktop Notifications',
    locEnabledHint: 'Click any notification to restore Antigravity and open the chat',
    sndEnabled: 'Play Notification Sound',
    sndEnabledHint: 'Uses native Antigravity chime with independent audio track fallback',
    locQuietPolicy: 'Notify Timing',
    locQuietPolicyHint: 'Control whether alerts fire while Antigravity is open',
    qpAlways: 'Always Notify (incl. when open, Recommended)',
    qpMuteActive: 'Mute Active Chat Only',
    qpBackground: 'Background Window Only',
    locAutoDismissMode: 'Auto-Dismiss Mode',
    locAutoDismissModeHint: 'Dismiss on timeout and/or when returning to the window',
    adBoth: 'Timed + Dismiss on Focus',
    adOnFocus: 'Dismiss on Focus Only',
    adTimed: 'Timed Only',
    locDismissOnFocus: 'Dismiss Stale Toasts on Return',
    locDismissOnFocusHint: 'Automatically clear old toasts when switching back to Antigravity',
    locTitleBadge: 'Window Title Status Badge',
    locTitleBadgeHint: 'Prefix window title with "Needs you · ", "Done · ", or "Error · "',
    locSuppressDup: 'Suppress Duplicate Built-in Alerts',
    locSuppressDupHint: 'Prevent double chimes with Antigravity built-in completion notifications',
    privLocal: 'Hide Local Notification Details',
    privLocalHint: 'Show only status and conversation title on desktop toasts',
    privExternal: 'Hide External Push Details',
    privExternalHint: 'Strip command/question/reply snippets from external webhooks',
    btnTestLocal: 'Send Local Test',
    btnDismissAll: 'Dismiss All',
    secExternal: 'External Forwarding (Webhooks)',
    extRespectQuiet: 'Respect Local Quiet Policy',
    extRespectQuietHint: 'Turn off to always forward externally even when Antigravity is focused',
    extOff: 'Off',
    extActiveCount: 'Enabled · {n} active',
    advSummary: '{sec}s · Badge {badge}',
    onText: 'On',
    offText: 'Off',
    histCount: '{n}',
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
let currentAudioStatus = null;
let currentUpdateStatus = null;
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

function restoreCollapsibleState() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(UI_SECTIONS_STORAGE_KEY) || '{}') || {};
  } catch {
    saved = {};
  }
  ['sec-advanced', 'sec-external', 'sec-history'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.open = Boolean(saved[id]);
    el.addEventListener('toggle', () => {
      try {
        const cur = JSON.parse(localStorage.getItem(UI_SECTIONS_STORAGE_KEY) || '{}') || {};
        cur[id] = el.open;
        localStorage.setItem(UI_SECTIONS_STORAGE_KEY, JSON.stringify(cur));
      } catch {
        // Ignore storage restrictions
      }
    });
  });
}

function syncSubcardVisibility() {
  document.querySelectorAll('.subcard[data-channel]').forEach((card) => {
    const toggle = card.querySelector('.subcard-head input[type="checkbox"]');
    card.classList.toggle('is-collapsed', Boolean(toggle && !toggle.checked));
  });
}

function renderSummaryBadges() {
  const advBadge = document.getElementById('adv-summary-badge');
  if (advBadge && currentConfig) {
    advBadge.textContent = uiT('advSummary', {
      sec: currentConfig.local?.autoDismissSeconds ?? 10,
      badge: currentConfig.local?.titleBadge !== false ? uiT('onText') : uiT('offText')
    });
  }

  const extBadge = document.getElementById('ext-summary-badge');
  if (extBadge && currentConfig) {
    const ext = currentConfig.external || {};
    if (!ext.enabled) {
      extBadge.textContent = uiT('extOff');
      extBadge.className = 'pill pill-muted';
    } else {
      const activeCount = ['discord', 'bark', 'gotify', 'webhook'].filter((k) => ext[k]?.enabled).length;
      extBadge.textContent = uiT('extActiveCount', { n: activeCount });
      extBadge.className = 'pill pill-ok';
    }
  }

  const histBadge = document.getElementById('hist-summary-badge');
  if (histBadge) {
    histBadge.textContent = uiT('histCount', { n: Array.isArray(currentHistory) ? currentHistory.length : 0 });
  }
}

function renderAudioStatus() {
  const card = document.getElementById('audio-check-card');
  const badge = document.getElementById('audio-check-badge');
  const summary = document.getElementById('audio-check-summary');
  const list = document.getElementById('audio-check-issues');
  const fixBtn = document.getElementById('btn-audio-fix');
  if (!card || !badge || !summary || !list || !fixBtn) return;

  list.innerHTML = '';
  const st = currentAudioStatus;
  if (st?.staleMcp) {
    card.className = 'audio-banner audio-banner-warn';
    badge.className = 'pill pill-warn';
    badge.textContent = uiT('audioCheckBadgeStale');
    summary.textContent = uiT('audioCheckStale');
    list.classList.add('hidden');
    fixBtn.classList.add('hidden');
    return;
  }
  if (!st || st.supported === false || st.ok === false) {
    if (st && st.ok === false && st.error && !st.bridgeOffline) {
      card.className = 'audio-banner audio-banner-warn';
      badge.className = 'pill pill-warn';
      badge.textContent = uiT('audioCheckBadgeWarn');
      summary.textContent = uiT('audioCheckError', { error: st.error });
    } else {
      card.className = 'audio-banner audio-banner-muted';
      badge.className = 'pill pill-muted';
      badge.textContent = uiT('audioCheckBadgeOff');
      summary.textContent = uiT('audioCheckOffline');
    }
    list.classList.add('hidden');
    fixBtn.classList.add('hidden');
    return;
  }

  const issues = Array.isArray(st.issues) ? st.issues : [];
  const blocking = issues.filter((i) => i?.severity === 'blocking');
  const sysMuted = issues.some(
    (i) => i?.code === 'system_sounds_muted' || i?.code === 'system_sounds_volume_zero'
  );

  if (blocking.length > 0) {
    card.className = 'audio-banner audio-banner-warn';
    badge.className = 'pill pill-warn';
    badge.textContent = uiT('audioCheckBadgeWarn');
    summary.textContent = uiT('audioCheckWarn');
    issues.forEach((issue) => {
      const li = document.createElement('li');
      li.textContent = uiT(`issue_${issue.code}`) || issue.message || issue.code;
      list.appendChild(li);
    });
    list.classList.remove('hidden');
    fixBtn.classList.remove('hidden');
  } else if (sysMuted) {
    card.className = 'audio-banner audio-banner-ok';
    badge.className = 'pill pill-ok';
    badge.textContent = uiT('audioCheckBadgeBypass');
    summary.textContent = uiT('audioCheckBypass');
    list.classList.add('hidden');
    fixBtn.classList.remove('hidden');
  } else {
    card.className = 'audio-banner audio-banner-ok';
    badge.className = 'pill pill-ok';
    badge.textContent = uiT('audioCheckBadgeOk');
    summary.textContent = uiT('audioCheckOk');
    list.classList.add('hidden');
    fixBtn.classList.add('hidden');
  }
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
  renderSummaryBadges();
  renderAudioStatus();
  renderUpdateStatus();
  renderHistory();
}

function renderUpdateStatus() {
  const card = document.getElementById('update-check-card');
  const badge = document.getElementById('update-check-badge');
  const summary = document.getElementById('update-check-summary');
  const list = document.getElementById('update-check-issues');
  const applyBtn = document.getElementById('btn-update-apply');
  if (!card || !badge || !summary || !list || !applyBtn) return;

  list.innerHTML = '';
  const st = currentUpdateStatus;
  if (!st || st.bridgeOffline) {
    card.className = 'audio-banner audio-banner-muted';
    badge.className = 'pill pill-muted';
    badge.textContent = uiT('updateBadgeOff');
    summary.textContent = uiT('updateSummaryDefault', {
      pluginVer: APP_VERSION,
      agVer: '—'
    });
    list.classList.add('hidden');
    applyBtn.classList.add('hidden');
    return;
  }

  const pluginVer = st.currentVersion || APP_VERSION;
  const agVer = st.antigravityVersion || st.compat?.antigravityVersion || '—';
  const compatIssues = Array.isArray(st.compat?.issues) ? st.compat.issues : [];
  const blocking = compatIssues.filter((i) => i?.severity === 'blocking');
  const rel = st.release;
  const updateAvail = Boolean(rel?.ok && rel?.updateAvailable && rel?.latestVersion);

  if (blocking.length > 0) {
    card.className = 'audio-banner audio-banner-warn';
    badge.className = 'pill pill-warn';
    badge.textContent = uiT('updateBadgeWarn');
    summary.textContent = uiT('updateSummaryCompatWarn', { agVer, count: blocking.length });
    blocking.forEach((issue) => {
      const li = document.createElement('li');
      li.textContent = issue.message || issue.code;
      list.appendChild(li);
    });
    list.classList.remove('hidden');
  } else if (updateAvail) {
    card.className = 'audio-banner audio-banner-warn';
    badge.className = 'pill pill-warn';
    badge.textContent = uiT('updateBadgeAvail', { version: rel.latestVersion });
    summary.textContent = uiT('updateSummaryAvail', {
      latest: rel.latestVersion,
      pluginVer,
      agVer
    });
    list.classList.add('hidden');
  } else if (rel && rel.ok === false && rel.error) {
    card.className = 'audio-banner audio-banner-muted';
    badge.className = 'pill pill-muted';
    badge.textContent = uiT('updateBadgeOff');
    summary.textContent = uiT('updateSummaryError', { error: rel.error });
    list.classList.add('hidden');
  } else if (st.lastCheckAt) {
    card.className = 'audio-banner audio-banner-ok';
    badge.className = 'pill pill-ok';
    badge.textContent = uiT('updateBadgeOk');
    summary.textContent = uiT('updateSummaryLatest', { pluginVer, agVer });
    list.classList.add('hidden');
  } else {
    card.className = 'audio-banner audio-banner-muted';
    badge.className = 'pill pill-muted';
    badge.textContent = uiT('updateBadgeOff');
    summary.textContent = uiT('updateSummaryDefault', { pluginVer, agVer });
    list.classList.add('hidden');
  }

  applyBtn.classList.toggle('hidden', !updateAvail || !rel?.downloadUrl);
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

  setVal('cfg-au-mode', cfg.autoUpdate?.mode || 'notify');
  setChecked('cfg-au-checkOnAntigravityUpdate', cfg.autoUpdate?.checkOnAntigravityUpdate !== false);
  setVal('cfg-au-customBaseUrl', cfg.autoUpdate?.customBaseUrl || '');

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

  syncSubcardVisibility();
  applyI18n();
}

function readConfigFromDom() {
  const checked = (id) => Boolean(document.getElementById(id)?.checked);
  const val = (id) => String(document.getElementById(id)?.value ?? '').trim();
  return {
    ...(currentConfig || {}),
    version: 2,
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
    autoUpdate: {
      ...(currentConfig?.autoUpdate || {}),
      mode: val('cfg-au-mode') || 'notify',
      checkOnAntigravityUpdate: checked('cfg-au-checkOnAntigravityUpdate'),
      customBaseUrl: val('cfg-au-customBaseUrl')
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

function showSavedBanner(msgKey = 'saved') {
  const banner = document.getElementById('save-banner');
  banner.textContent = uiT(msgKey);
  banner.classList.remove('hidden');
  setTimeout(() => banner.classList.add('hidden'), 1800);
}

const APP_VERSION = typeof __AGY_NOTIFY_VERSION__ === 'string' ? __AGY_NOTIFY_VERSION__ : '1.1.0';
const app = new App({ name: 'Notify Me', version: APP_VERSION }, {});

function applyStatePayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (payload.bridgeStatus) currentBridgeStatus = payload.bridgeStatus;
  if ('audioStatus' in payload) {
    currentAudioStatus = payload.audioStatus;
  } else if (payload.config) {
    currentAudioStatus = { ok: false, staleMcp: true };
  }
  if ('updateStatus' in payload) {
    currentUpdateStatus = payload.updateStatus;
  }
  if (Array.isArray(payload.history)) currentHistory = payload.history;
  if (payload.config) bindConfigToDom(payload.config);
  else applyI18n();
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
  syncSubcardVisibility();
  applyI18n();
  const res = await app.callServerTool({
    name: 'agy_notify_save_config',
    arguments: { config: next }
  });
  if (res?.structuredContent?.config) {
    currentConfig = res.structuredContent.config;
    renderSummaryBadges();
  }
  showSavedBanner();
}

function scheduleSave(delayMs = 250) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void persistConfig();
  }, delayMs);
}

restoreCollapsibleState();

document.querySelectorAll('.collapse-summary .switch, .collapse-summary button').forEach((el) => {
  el.addEventListener('click', (e) => {
    e.stopPropagation();
  });
});

document.querySelectorAll('input, select').forEach((el) => {
  const isText = el.type === 'text' || el.type === 'url' || el.type === 'password' || el.type === 'number';
  el.addEventListener(isText ? 'input' : 'change', () => {
    syncSubcardVisibility();
    scheduleSave(isText ? 450 : 60);
  });
});

function extractToolErrorMessage(res, err) {
  if (err?.message) return String(err.message);
  if (Array.isArray(res?.content)) {
    const txt = res.content.map((c) => c?.text || '').filter(Boolean).join(' ').trim();
    if (txt) return txt;
  }
  return 'unknown_error';
}

function isUnknownToolError(msg) {
  return /not found|unknown tool|unsupported|method not found/i.test(String(msg || ''));
}

document.getElementById('btn-audio-recheck').addEventListener('click', async () => {
  const btn = document.getElementById('btn-audio-recheck');
  const summary = document.getElementById('audio-check-summary');
  if (btn) btn.disabled = true;
  if (summary) summary.textContent = uiT('audioChecking');
  try {
    const res = await app.callServerTool({ name: 'agy_notify_check_audio', arguments: {} });
    if (res?.isError || !res?.structuredContent) {
      const msg = extractToolErrorMessage(res, null);
      currentAudioStatus = isUnknownToolError(msg)
        ? { ok: false, staleMcp: true }
        : { ok: false, error: msg };
    } else {
      currentAudioStatus = res.structuredContent;
    }
  } catch (err) {
    const msg = extractToolErrorMessage(null, err);
    currentAudioStatus = isUnknownToolError(msg)
      ? { ok: false, staleMcp: true }
      : { ok: false, error: msg };
  } finally {
    if (btn) btn.disabled = false;
    renderAudioStatus();
  }
});

document.getElementById('btn-audio-fix').addEventListener('click', async () => {
  const btn = document.getElementById('btn-audio-fix');
  const summary = document.getElementById('audio-check-summary');
  if (btn) btn.disabled = true;
  if (summary) summary.textContent = uiT('audioFixing');
  try {
    const res = await app.callServerTool({
      name: 'agy_notify_fix_audio',
      arguments: {
        fixNotifications: true,
        unmuteAntigravity: true,
        unmuteSystemSounds: true,
        unmuteMaster: true
      }
    });
    if (res?.isError || !res?.structuredContent) {
      const msg = extractToolErrorMessage(res, null);
      currentAudioStatus = isUnknownToolError(msg)
        ? { ok: false, staleMcp: true }
        : { ok: false, error: msg };
    } else if (res.structuredContent.status) {
      currentAudioStatus = res.structuredContent.status;
      showSavedBanner('audioFixed');
    } else if (res.structuredContent.ok === false) {
      currentAudioStatus = {
        ok: false,
        error: res.structuredContent.error || 'audio_fix_failed'
      };
    }
  } catch (err) {
    const msg = extractToolErrorMessage(null, err);
    currentAudioStatus = isUnknownToolError(msg)
      ? { ok: false, staleMcp: true }
      : { ok: false, error: msg };
  } finally {
    if (btn) btn.disabled = false;
    renderAudioStatus();
  }
});

document.getElementById('btn-test-local').addEventListener('click', async () => {
  const out = document.getElementById('local-test-result');
  out.textContent = uiT('testing');
  out.classList.remove('hidden');
  try {
    const res = await app.callServerTool({ name: 'agy_notify_test_local', arguments: {} });
    const sc = res?.structuredContent || {};
    out.textContent = sc.ok
      ? uiT('testLocalOk', { transport: sc.transport || 'os' })
      : uiT('testLocalFail', { error: sc.error || extractToolErrorMessage(res, null) });
  } catch (err) {
    out.textContent = uiT('testLocalFail', { error: extractToolErrorMessage(null, err) });
  }
});

document.getElementById('btn-dismiss-all').addEventListener('click', async () => {
  const out = document.getElementById('local-test-result');
  try {
    await app.callServerTool({ name: 'agy_notify_dismiss_all', arguments: {} });
    out.textContent = uiT('dismissed');
  } catch (err) {
    out.textContent = extractToolErrorMessage(null, err);
  }
  out.classList.remove('hidden');
});

document.getElementById('btn-test-external').addEventListener('click', async () => {
  const out = document.getElementById('external-test-result');
  out.textContent = uiT('testing');
  out.classList.remove('hidden');
  try {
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
  } catch (err) {
    out.textContent = extractToolErrorMessage(null, err);
  }
});

document.getElementById('btn-clear-history').addEventListener('click', async () => {
  await app.callServerTool({ name: 'agy_notify_clear_history', arguments: {} });
  currentHistory = [];
  renderSummaryBadges();
  renderHistory();
});

document.getElementById('btn-update-check')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-update-check');
  const summary = document.getElementById('update-check-summary');
  if (btn) btn.disabled = true;
  if (summary) summary.textContent = uiT('updateChecking');
  try {
    const res = await app.callServerTool({ name: 'agy_notify_check_updates', arguments: { deep: true } });
    if (res?.structuredContent && res.structuredContent.ok !== false) {
      currentUpdateStatus = res.structuredContent;
    } else {
      currentUpdateStatus = {
        ...(currentUpdateStatus || {}),
        bridgeOffline: Boolean(res?.structuredContent?.bridgeOffline),
        release: { ok: false, error: extractToolErrorMessage(res, null) }
      };
    }
  } catch (err) {
    currentUpdateStatus = {
      ...(currentUpdateStatus || {}),
      release: { ok: false, error: extractToolErrorMessage(null, err) }
    };
  } finally {
    if (btn) btn.disabled = false;
    renderUpdateStatus();
  }
});

document.getElementById('btn-update-apply')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-update-apply');
  const summary = document.getElementById('update-check-summary');
  if (btn) btn.disabled = true;
  if (summary) summary.textContent = uiT('updateApplying');
  try {
    const res = await app.callServerTool({ name: 'agy_notify_apply_update', arguments: {} });
    const sc = res?.structuredContent || {};
    if (sc.ok) {
      currentUpdateStatus = {
        ...(currentUpdateStatus || {}),
        currentVersion: sc.toVersion || currentUpdateStatus?.currentVersion,
        release: { ...(currentUpdateStatus?.release || {}), updateAvailable: false }
      };
      renderUpdateStatus();
      if (summary) {
        summary.textContent = sc.mcpRefreshed
          ? uiT('updateAppliedOk', { version: sc.toVersion })
          : uiT('updateAppliedReload', { version: sc.toVersion });
      }
      showSavedBanner('saved');
    } else if (summary) {
      summary.textContent = uiT('updateApplyFail', {
        error: sc.error || extractToolErrorMessage(res, null)
      });
    }
  } catch (err) {
    if (summary) {
      summary.textContent = uiT('updateApplyFail', { error: extractToolErrorMessage(null, err) });
    }
  } finally {
    if (btn) btn.disabled = false;
  }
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
