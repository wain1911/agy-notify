import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CONFIG,
  loadConfig,
  loadUpdateState,
  normalizeConfig,
  saveConfig,
  saveUpdateState
} from '../src/shared/config.mjs';

test('normalizeConfig applies defaults and clamps invalid values', () => {
  const cfg = normalizeConfig({
    enabled: false,
    language: 'invalid-lang',
    local: {
      quietPolicy: 'nope',
      autoDismissSeconds: 999
    },
    external: {
      bark: { serverUrl: 'https://api.day.app///', deviceKey: '  abc  ' },
      gotify: { priority: -5 }
    }
  });

  assert.equal(cfg.enabled, false);
  assert.equal(cfg.language, DEFAULT_CONFIG.language);
  assert.equal(cfg.local.quietPolicy, DEFAULT_CONFIG.local.quietPolicy);
  assert.equal(cfg.local.autoDismissSeconds, 120);
  assert.equal(cfg.external.bark.serverUrl, 'https://api.day.app');
  assert.equal(cfg.external.bark.deviceKey, 'abc');
  assert.equal(cfg.external.gotify.priority, 0);
  assert.equal(DEFAULT_CONFIG.version, 2);
  assert.equal(DEFAULT_CONFIG.local.quietPolicy, 'always');
  assert.equal(DEFAULT_CONFIG.local.autoDismissSeconds, 10);
  assert.equal(normalizeConfig({}).local.autoDismissSeconds, 10);
  assert.equal(DEFAULT_CONFIG.local.interactiveToast, true);
  assert.equal(normalizeConfig({ local: { interactiveToast: false } }).local.interactiveToast, false);
});

test('config migrates legacy v1 mute_active_conversation to always while preserving explicit v2 or background_only', () => {
  const legacyDefault = normalizeConfig({ version: 1, local: { quietPolicy: 'mute_active_conversation' } });
  assert.equal(legacyDefault.version, 2);
  assert.equal(legacyDefault.local.quietPolicy, 'always');

  const legacyBg = normalizeConfig({ version: 1, local: { quietPolicy: 'background_only' } });
  assert.equal(legacyBg.version, 2);
  assert.equal(legacyBg.local.quietPolicy, 'background_only');

  const v2Explicit = normalizeConfig({ version: 2, local: { quietPolicy: 'mute_active_conversation' } });
  assert.equal(v2Explicit.version, 2);
  assert.equal(v2Explicit.local.quietPolicy, 'mute_active_conversation');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-migrate-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'config.json'),
      JSON.stringify({ version: 1, local: { quietPolicy: 'mute_active_conversation' } }),
      'utf8'
    );
    const loaded = loadConfig(tmpDir);
    assert.equal(loaded.version, 2);
    assert.equal(loaded.local.quietPolicy, 'always');
    const persisted = JSON.parse(fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf8'));
    assert.equal(persisted.version, 2);
    assert.equal(persisted.local.quietPolicy, 'always');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('saveConfig and loadConfig persist atomically', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-cfg-'));
  try {
    const saved = saveConfig({ language: 'zh-CN', sound: { enabled: false } }, tmpDir);
    assert.equal(saved.language, 'zh-CN');
    assert.equal(saved.sound.enabled, false);

    const loaded = loadConfig(tmpDir);
    assert.deepEqual(loaded, saved);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('config normalizes autoUpdate defaults and persists update-state.json', () => {
  assert.equal(DEFAULT_CONFIG.autoUpdate.mode, 'notify');
  assert.equal(DEFAULT_CONFIG.autoUpdate.checkOnAntigravityUpdate, true);
  assert.equal(DEFAULT_CONFIG.autoUpdate.checkIntervalHours, 24);
  assert.equal(DEFAULT_CONFIG.autoUpdate.customBaseUrl, '');

  const sanitized = normalizeConfig({
    autoUpdate: {
      mode: 'invalid-mode',
      checkOnAntigravityUpdate: false,
      checkIntervalHours: 999,
      customBaseUrl: 'javascript:alert(1)'
    }
  });
  assert.equal(sanitized.autoUpdate.mode, 'notify');
  assert.equal(sanitized.autoUpdate.checkOnAntigravityUpdate, false);
  assert.equal(sanitized.autoUpdate.checkIntervalHours, 168);
  assert.equal(sanitized.autoUpdate.customBaseUrl, '');

  const validMirror = normalizeConfig({
    autoUpdate: { mode: 'auto', customBaseUrl: 'https://ghfast.top///' }
  });
  assert.equal(validMirror.autoUpdate.mode, 'auto');
  assert.equal(validMirror.autoUpdate.customBaseUrl, 'https://ghfast.top');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-updstate-'));
  try {
    saveUpdateState({ lastSeenAntigravityVersion: '2.39.0', lastNotifiedRelease: '1.0.4' }, tmpDir);
    const loadedState = loadUpdateState(tmpDir);
    assert.equal(loadedState.lastSeenAntigravityVersion, '2.39.0');
    assert.equal(loadedState.lastNotifiedRelease, '1.0.4');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
