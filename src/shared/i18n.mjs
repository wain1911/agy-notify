/**
 * Bilingual i18n helpers for notifications, badges, and UI status text.
 */

export function resolveLang(setting = 'auto') {
  if (setting === 'zh-CN' || setting === 'en') return setting;
  const envLang =
    process.env.LC_ALL ||
    process.env.LANG ||
    Intl.DateTimeFormat().resolvedOptions().locale ||
    'en';
  return /^zh\b/i.test(String(envLang)) ? 'zh-CN' : 'en';
}

const MESSAGES = {
  'zh-CN': {
    defaultConvTitle: 'Antigravity 对话',
    badgeNeedsYou: '需要你·',
    badgeFinished: '完成·',
    badgeError: '出错·',
    titleApproval: '需要审批 · {conv}',
    titlePlanReview: '方案待确认 · {conv}',
    titleQuestion: '等待你回答 · {conv}',
    titleNeedsYou: '需要你操作 · {conv}',
    titleFinished: '回复已完成 · {conv}',
    titleError: '执行中断 · {conv}',
    bodyApproval: '有工具或命令正在等待你的批准。',
    bodyPlanReview: '实施计划或产物已准备好，请审阅并确认。',
    bodyQuestion: '智能体向你提出了问题，需要你回复后继续。',
    bodyNeedsYou: '智能体正在等待你的确认或输入。',
    bodyFinished: '当前对话回复已结束，可随时查看结果。',
    bodyError: '智能体因错误或上限提前结束，请查看详情。',
    privacyBodyNeedsYou: '智能体正在等待你的处理（已开启隐私保护，细节已隐藏）。',
    privacyBodyFinished: '后台任务或对话已完成（已开启隐私保护，细节已隐藏）。',
    privacyBodyError: '对话异常中断（已开启隐私保护，细节已隐藏）。',
    testLocalTitle: '测试通知 · Antigravity Notify Me',
    testLocalBody: '这是一条本地测试提醒，使用 Antigravity 默认通知音效。',
    testExternalTitle: '测试转发 · Antigravity Notify Me',
    testExternalBody: '如果你看到这条消息，说明外部通知通道配置成功。',
    noExternalEnabled: '未启用任何外部通知通道，请先开启 Discord / Bark / Gotify / Webhook 并填写配置。',
    actionAllowOnce: '允许一次',
    actionReject: '拒绝',
    actionSend: '发送',
    replyPlaceholder: '输入回复发送给 Agent...',
    titleUpdateAvailable: 'Notify Me 有新版本 v{version}',
    bodyUpdateAvailable: '检测到新版本（当前 v{current}），请在 Notify Me 设置面板一键更新。',
    titleUpdateApplied: 'Notify Me 已自动更新至 v{version}',
    bodyUpdateApplied: '守护进程已热重启生效；若设置面板未刷新，请重载插件或重启 Antigravity。',
    titleCompatWarning: 'Antigravity {agVersion} 兼容体检发现异常',
    bodyCompatWarning: '检测到 {count} 项关键界面/接口变更（{summary}），建议检查插件更新。'
  },
  en: {
    defaultConvTitle: 'Antigravity Chat',
    badgeNeedsYou: 'Needs you · ',
    badgeFinished: 'Done · ',
    badgeError: 'Error · ',
    titleApproval: 'Approval needed · {conv}',
    titlePlanReview: 'Plan review · {conv}',
    titleQuestion: 'Question for you · {conv}',
    titleNeedsYou: 'Needs your input · {conv}',
    titleFinished: 'Reply finished · {conv}',
    titleError: 'Interrupted · {conv}',
    bodyApproval: 'A tool or command is waiting for your approval.',
    bodyPlanReview: 'A plan or artifact is ready for your review.',
    bodyQuestion: 'The agent asked a question and is waiting for your reply.',
    bodyNeedsYou: 'The agent is waiting for your confirmation or input.',
    bodyFinished: 'The agent has finished replying.',
    bodyError: 'The agent stopped due to an error or limit.',
    privacyBodyNeedsYou: 'Waiting for your action (details hidden by privacy mode).',
    privacyBodyFinished: 'Task completed (details hidden by privacy mode).',
    privacyBodyError: 'Task stopped with an error (details hidden by privacy mode).',
    testLocalTitle: 'Test Alert · Antigravity Notify Me',
    testLocalBody: 'This is a local test notification using the Antigravity default sound.',
    testExternalTitle: 'Test Forward · Antigravity Notify Me',
    testExternalBody: 'External notification forwarding is working properly.',
    noExternalEnabled: 'No external channel is enabled. Enable Discord, Bark, Gotify, or Webhook first.',
    actionAllowOnce: 'Allow Once',
    actionReject: 'Reject',
    actionSend: 'Send',
    replyPlaceholder: 'Reply to Agent...',
    titleUpdateAvailable: 'Notify Me v{version} available',
    bodyUpdateAvailable: 'New release available (current v{current}). Open Notify Me settings to update with one click.',
    titleUpdateApplied: 'Notify Me updated to v{version}',
    bodyUpdateApplied: 'Daemon restarted automatically. Reload the plugin or restart Antigravity if the settings panel looks stale.',
    titleCompatWarning: 'Antigravity {agVersion} compatibility warning',
    bodyCompatWarning: 'Detected {count} critical UI/API change(s) ({summary}). Check for a plugin update.'
  }
};

export function t(lang, key, vars = {}) {
  const resolved = lang === 'zh-CN' || lang === 'en' ? lang : resolveLang(lang);
  const dict = MESSAGES[resolved] || MESSAGES.en;
  let text = dict[key] ?? MESSAGES.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    text = text.replaceAll(`{${k}}`, String(v ?? ''));
  }
  return text;
}
