import crypto from 'node:crypto';
import { resolveLang, t } from '../shared/i18n.mjs';

export const EVENT_CATEGORIES = ['needs_you', 'reply_finished', 'error'];

/**
 * Truncate summary text cleanly to ~120 chars without cutting surrogate pairs.
 */
export function truncateSummary(text, maxLen = 120) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const chars = Array.from(cleaned);
  if (chars.length <= maxLen) return cleaned;
  return chars.slice(0, Math.max(1, maxLen - 1)).join('') + '…';
}

/**
 * Deterministic short notification tag (<= 16 chars) safe for Windows Toast Tag limits.
 */
export function makeSafeToastTag(rawKey) {
  const hash = crypto
    .createHash('sha256')
    .update(String(rawKey || 'default'))
    .digest('hex')
    .slice(0, 12);
  return `an_${hash}`;
}

/**
 * Normalize an incoming event from Hooks or CDP probe.
 */
export function normalizeEvent(raw = {}) {
  const category = EVENT_CATEGORIES.includes(raw.category) ? raw.category : 'reply_finished';
  const subtype = String(raw.subtype || '').trim() || (category === 'needs_you' ? 'needs_you' : category);
  return {
    category,
    subtype,
    conversationId: String(raw.conversationId || '').trim(),
    conversationTitle: truncateSummary(raw.conversationTitle || '', 60),
    summary: truncateSummary(raw.summary || '', 120),
    source: String(raw.source || 'hook'),
    isSubagent: Boolean(raw.isSubagent),
    reason: String(raw.reason || ''),
    timestamp: Number(raw.timestamp) || Date.now()
  };
}

export class DedupeCache {
  constructor(ttlMs = 3000) {
    this.ttlMs = ttlMs;
    this.seen = new Map();
  }

  isDuplicate(event, now = Date.now()) {
    // Prune expired entries lazily
    for (const [k, ts] of this.seen.entries()) {
      if (now - ts > this.ttlMs) this.seen.delete(k);
    }
    const conv = event.conversationId || 'global';
    const key = `${conv}:${event.category}:${event.subtype}`;
    const prev = this.seen.get(key);
    if (prev !== undefined && now - prev < this.ttlMs) {
      return true;
    }
    this.seen.set(key, now);
    return false;
  }

  clear() {
    this.seen.clear();
  }
}

function getTitleKeyForEvent(event) {
  if (event.category === 'needs_you') {
    if (event.subtype === 'approval') return 'titleApproval';
    if (event.subtype === 'plan_review') return 'titlePlanReview';
    if (event.subtype === 'question') return 'titleQuestion';
    return 'titleNeedsYou';
  }
  if (event.category === 'error') return 'titleError';
  return 'titleFinished';
}

function getDefaultBodyKey(event) {
  if (event.category === 'needs_you') {
    if (event.subtype === 'approval') return 'bodyApproval';
    if (event.subtype === 'plan_review') return 'bodyPlanReview';
    if (event.subtype === 'question') return 'bodyQuestion';
    return 'bodyNeedsYou';
  }
  if (event.category === 'error') return 'bodyError';
  return 'bodyFinished';
}

function getPrivacyBodyKey(event) {
  if (event.category === 'needs_you') return 'privacyBodyNeedsYou';
  if (event.category === 'error') return 'privacyBodyError';
  return 'privacyBodyFinished';
}

function getBadgeKey(event) {
  if (event.category === 'needs_you') return 'badgeNeedsYou';
  if (event.category === 'error') return 'badgeError';
  return 'badgeFinished';
}

function isCategoryEnabled(config, category) {
  if (category === 'needs_you') return Boolean(config.events?.needsYou);
  if (category === 'error') return Boolean(config.events?.error);
  return Boolean(config.events?.replyFinished);
}

function isExternalCategoryEnabled(config, category) {
  if (category === 'needs_you') return Boolean(config.external?.events?.needsYou);
  if (category === 'error') return Boolean(config.external?.events?.error);
  return Boolean(config.external?.events?.replyFinished);
}

/**
 * Evaluate quiet policy against current Antigravity window & active conversation state.
 */
export function isMutedByQuietPolicy(quietPolicy, event, windowState = {}) {
  const isFocused = Boolean(windowState.isFocused) && windowState.visibilityState !== 'hidden';
  if (quietPolicy === 'always') {
    return false;
  }
  if (quietPolicy === 'background_only') {
    return isFocused;
  }
  // mute_active_conversation (default)
  if (!isFocused) return false;
  if (!windowState.activeConversationId || !event.conversationId) {
    return true;
  }
  return windowState.activeConversationId === event.conversationId;
}

/**
 * Determine whether Antigravity's built-in desktop notification already pops a toast
 * for this event (background or non-active conversation for reply_finished / needs_you),
 * so agy-notify should defer the popup to avoid two desktop toasts while still playing
 * the single Antigravity chime, updating the title badge, and dispatching external webhooks.
 */
export function shouldDeferLocalPopupToBuiltin({ config, event, windowState = {} }) {
  if (!config?.local?.suppressBuiltinDuplicates) return false;
  if (!windowState?.cdpConnected) return false;
  if (event?.category !== 'reply_finished' && event?.category !== 'needs_you') return false;

  const isFocused = Boolean(windowState.isFocused) && windowState.visibilityState !== 'hidden';
  const sameConversationInView =
    isFocused &&
    (!windowState.activeConversationId ||
      !event.conversationId ||
      windowState.activeConversationId === event.conversationId);

  return !sameConversationInView;
}

/**
 * Evaluate whether an event should trigger local and/or external notifications
 * and produce formatted localized payloads.
 */
export function evaluateNotification({
  config,
  event: rawEvent,
  windowState = {},
  dedupeCache = null,
  now = Date.now()
}) {
  const event = normalizeEvent(rawEvent);
  const lang = resolveLang(config.language);
  const convName = event.conversationTitle || t(lang, 'defaultConvTitle');

  const titleKey = getTitleKeyForEvent(event);
  const title = t(lang, titleKey, { conv: convName });
  const defaultBody = t(lang, getDefaultBodyKey(event));
  const detailBody = event.summary || defaultBody;

  const localBody = config.privacy?.hideLocalDetails
    ? t(lang, getPrivacyBodyKey(event))
    : detailBody;
  const externalBody = config.privacy?.hideExternalDetails
    ? t(lang, getPrivacyBodyKey(event))
    : detailBody;

  const formatted = {
    lang,
    localTitle: title,
    localBody,
    externalTitle: title,
    externalBody,
    titlePrefix: config.local?.titleBadge ? t(lang, getBadgeKey(event)) : '',
    toastTag: makeSafeToastTag(`${event.conversationId || 'global'}:${event.category}`)
  };

  if (!config.enabled) {
    return { shouldNotifyLocal: false, shouldNotifyExternal: false, reason: 'plugin_disabled', event, formatted };
  }

  if (event.isSubagent && config.events?.ignoreSubagents) {
    return { shouldNotifyLocal: false, shouldNotifyExternal: false, reason: 'subagent_ignored', event, formatted };
  }

  if (!isCategoryEnabled(config, event.category)) {
    return { shouldNotifyLocal: false, shouldNotifyExternal: false, reason: 'category_disabled', event, formatted };
  }

  if (dedupeCache && dedupeCache.isDuplicate(event, now)) {
    return { shouldNotifyLocal: false, shouldNotifyExternal: false, reason: 'deduplicated', event, formatted };
  }

  const quietMuted = isMutedByQuietPolicy(config.local?.quietPolicy, event, windowState);
  const shouldNotifyLocal = Boolean(config.local?.enabled) && !quietMuted;

  const externalAllowedByPolicy = config.external?.respectQuietPolicy ? !quietMuted : true;
  const shouldNotifyExternal =
    Boolean(config.external?.enabled) &&
    isExternalCategoryEnabled(config, event.category) &&
    externalAllowedByPolicy;

  const reason = shouldNotifyLocal || shouldNotifyExternal
    ? 'ok'
    : quietMuted
      ? 'quiet_policy_muted'
      : 'channels_disabled';

  return {
    shouldNotifyLocal,
    shouldNotifyExternal,
    quietMuted,
    reason,
    event,
    formatted
  };
}
