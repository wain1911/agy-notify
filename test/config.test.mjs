import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CONFIG, loadConfig, normalizeConfig, saveConfig } from '../src/shared/config.mjs';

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
  assert.equal(DEFAULT_CONFIG.local.autoDismissSeconds, 10);
  assert.equal(normalizeConfig({}).local.autoDismissSeconds, 10);
  assert.equal(DEFAULT_CONFIG.local.interactiveToast, true);
  assert.equal(normalizeConfig({ local: { interactiveToast: false } }).local.interactiveToast, false);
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
