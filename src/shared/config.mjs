import fs from 'node:fs';
import path from 'node:path';
import {
  resolveBridgeFilePath,
  resolveConfigPath,
  resolveDataDir,
  resolveUpdateStatePath
} from './paths.mjs';

export const QUIET_POLICIES = ['background_only', 'mute_active_conversation', 'always'];
export const AUTO_DISMISS_MODES = ['on_focus', 'timed', 'both'];
export const LANGUAGES = ['auto', 'zh-CN', 'en'];
export const UPDATE_MODES = ['notify', 'auto', 'off'];

export const DEFAULT_CONFIG = {
  version: 2,
  enabled: true,
  language: 'auto',
  events: {
    needsYou: true,
    replyFinished: true,
    error: true,
    ignoreSubagents: true
  },
  sound: {
    enabled: true,
    mode: 'antigravity_default'
  },
  local: {
    enabled: true,
    interactiveToast: true,
    quietPolicy: 'always',
    autoDismissMode: 'both',
    autoDismissSeconds: 10,
    dismissOnFocus: true,
    titleBadge: true,
    suppressBuiltinDuplicates: true
  },
  privacy: {
    hideLocalDetails: false,
    hideExternalDetails: false
  },
  autoUpdate: {
    mode: 'notify',
    checkOnAntigravityUpdate: true,
    checkIntervalHours: 24,
    customBaseUrl: ''
  },
  external: {
    enabled: false,
    respectQuietPolicy: true,
    events: {
      needsYou: true,
      replyFinished: true,
      error: true
    },
    discord: {
      enabled: false,
      webhookUrl: ''
    },
    bark: {
      enabled: false,
      serverUrl: 'https://api.day.app',
      deviceKey: '',
      sound: '',
      group: 'Antigravity'
    },
    gotify: {
      enabled: false,
      serverUrl: '',
      token: '',
      priority: 5
    },
    webhook: {
      enabled: false,
      url: '',
      secretHeader: '',
      secretValue: ''
    }
  }
};

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function clampInt(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function asBool(val, fallback) {
  return typeof val === 'boolean' ? val : fallback;
}

function asStr(val, fallback = '') {
  return typeof val === 'string' ? val.trim() : fallback;
}

function asHttpUrl(val, fallback = '') {
  const s = asStr(val, '').replace(/\/+$/, '');
  if (!s) return fallback;
  return /^https?:\/\//i.test(s) ? s : fallback;
}

/**
 * Normalize partial/raw configuration into a validated complete config object.
 */
export function normalizeConfig(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const rawVersion = Number(src.version) || 1;
  const ev = isPlainObject(src.events) ? src.events : {};
  const snd = isPlainObject(src.sound) ? src.sound : {};
  const loc = isPlainObject(src.local) ? src.local : {};
  const priv = isPlainObject(src.privacy) ? src.privacy : {};
  const au = isPlainObject(src.autoUpdate) ? src.autoUpdate : {};
  const ext = isPlainObject(src.external) ? src.external : {};
  const extEv = isPlainObject(ext.events) ? ext.events : {};
  const discord = isPlainObject(ext.discord) ? ext.discord : {};
  const bark = isPlainObject(ext.bark) ? ext.bark : {};
  const gotify = isPlainObject(ext.gotify) ? ext.gotify : {};
  const webhook = isPlainObject(ext.webhook) ? ext.webhook : {};

  let quietPolicy = QUIET_POLICIES.includes(loc.quietPolicy)
    ? loc.quietPolicy
    : DEFAULT_CONFIG.local.quietPolicy;
  if (rawVersion < 2 && quietPolicy === 'mute_active_conversation') {
    quietPolicy = 'always';
  }

  return {
    version: 2,
    enabled: asBool(src.enabled, DEFAULT_CONFIG.enabled),
    language: LANGUAGES.includes(src.language) ? src.language : DEFAULT_CONFIG.language,
    events: {
      needsYou: asBool(ev.needsYou, DEFAULT_CONFIG.events.needsYou),
      replyFinished: asBool(ev.replyFinished, DEFAULT_CONFIG.events.replyFinished),
      error: asBool(ev.error, DEFAULT_CONFIG.events.error),
      ignoreSubagents: asBool(ev.ignoreSubagents, DEFAULT_CONFIG.events.ignoreSubagents)
    },
    sound: {
      enabled: asBool(snd.enabled, DEFAULT_CONFIG.sound.enabled),
      mode: 'antigravity_default'
    },
    local: {
      enabled: asBool(loc.enabled, DEFAULT_CONFIG.local.enabled),
      interactiveToast: asBool(loc.interactiveToast, DEFAULT_CONFIG.local.interactiveToast),
      quietPolicy,
      autoDismissMode: AUTO_DISMISS_MODES.includes(loc.autoDismissMode)
        ? loc.autoDismissMode
        : DEFAULT_CONFIG.local.autoDismissMode,
      autoDismissSeconds: clampInt(
        loc.autoDismissSeconds,
        2,
        120,
        DEFAULT_CONFIG.local.autoDismissSeconds
      ),
      dismissOnFocus: asBool(loc.dismissOnFocus, DEFAULT_CONFIG.local.dismissOnFocus),
      titleBadge: asBool(loc.titleBadge, DEFAULT_CONFIG.local.titleBadge),
      suppressBuiltinDuplicates: asBool(
        loc.suppressBuiltinDuplicates,
        DEFAULT_CONFIG.local.suppressBuiltinDuplicates
      )
    },
    privacy: {
      hideLocalDetails: asBool(priv.hideLocalDetails, DEFAULT_CONFIG.privacy.hideLocalDetails),
      hideExternalDetails: asBool(
        priv.hideExternalDetails,
        DEFAULT_CONFIG.privacy.hideExternalDetails
      )
    },
    autoUpdate: {
      mode: UPDATE_MODES.includes(au.mode) ? au.mode : DEFAULT_CONFIG.autoUpdate.mode,
      checkOnAntigravityUpdate: asBool(
        au.checkOnAntigravityUpdate,
        DEFAULT_CONFIG.autoUpdate.checkOnAntigravityUpdate
      ),
      checkIntervalHours: clampInt(
        au.checkIntervalHours,
        1,
        168,
        DEFAULT_CONFIG.autoUpdate.checkIntervalHours
      ),
      customBaseUrl: asHttpUrl(au.customBaseUrl, DEFAULT_CONFIG.autoUpdate.customBaseUrl)
    },
    external: {
      enabled: asBool(ext.enabled, DEFAULT_CONFIG.external.enabled),
      respectQuietPolicy: asBool(ext.respectQuietPolicy, DEFAULT_CONFIG.external.respectQuietPolicy),
      events: {
        needsYou: asBool(extEv.needsYou, DEFAULT_CONFIG.external.events.needsYou),
        replyFinished: asBool(extEv.replyFinished, DEFAULT_CONFIG.external.events.replyFinished),
        error: asBool(extEv.error, DEFAULT_CONFIG.external.events.error)
      },
      discord: {
        enabled: asBool(discord.enabled, DEFAULT_CONFIG.external.discord.enabled),
        webhookUrl: asStr(discord.webhookUrl, '')
      },
      bark: {
        enabled: asBool(bark.enabled, DEFAULT_CONFIG.external.bark.enabled),
        serverUrl: asStr(bark.serverUrl, DEFAULT_CONFIG.external.bark.serverUrl).replace(/\/+$/, ''),
        deviceKey: asStr(bark.deviceKey, ''),
        sound: asStr(bark.sound, ''),
        group: asStr(bark.group, DEFAULT_CONFIG.external.bark.group)
      },
      gotify: {
        enabled: asBool(gotify.enabled, DEFAULT_CONFIG.external.gotify.enabled),
        serverUrl: asStr(gotify.serverUrl, '').replace(/\/+$/, ''),
        token: asStr(gotify.token, ''),
        priority: clampInt(gotify.priority, 0, 10, DEFAULT_CONFIG.external.gotify.priority)
      },
      webhook: {
        enabled: asBool(webhook.enabled, DEFAULT_CONFIG.external.webhook.enabled),
        url: asStr(webhook.url, ''),
        secretHeader: asStr(webhook.secretHeader, ''),
        secretValue: asStr(webhook.secretValue, '')
      }
    }
  };
}

export function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp_${process.pid}_${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

export function loadConfig(dataDir) {
  const filePath = resolveConfigPath(dataDir);
  try {
    if (!fs.existsSync(filePath)) {
      return normalizeConfig(DEFAULT_CONFIG);
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const normalized = normalizeConfig(raw);
    if ((Number(raw?.version) || 1) < 2) {
      try {
        atomicWriteJson(filePath, normalized);
      } catch {
        // Ignore read-only config dir during migration
      }
    }
    return normalized;
  } catch {
    return normalizeConfig(DEFAULT_CONFIG);
  }
}

export function saveConfig(nextConfig, dataDir) {
  const dir = resolveDataDir(dataDir);
  const normalized = normalizeConfig(nextConfig);
  atomicWriteJson(resolveConfigPath(dir), normalized);
  return normalized;
}

export function loadBridgeState(dataDir) {
  const filePath = resolveBridgeFilePath(dataDir);
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw || !raw.port || !raw.token) return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveBridgeState(state, dataDir) {
  atomicWriteJson(resolveBridgeFilePath(dataDir), state);
}

export function loadUpdateState(dataDir) {
  const filePath = resolveUpdateStatePath(dataDir);
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return isPlainObject(raw) ? raw : {};
  } catch {
    return {};
  }
}

export function saveUpdateState(state, dataDir) {
  const next = isPlainObject(state) ? state : {};
  atomicWriteJson(resolveUpdateStatePath(dataDir), next);
  return next;
}
