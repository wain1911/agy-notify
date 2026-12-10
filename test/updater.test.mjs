import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  applyPluginUpdate,
  checkLatestRelease,
  compareSemver
} from '../src/core/updater.mjs';

function createSyntheticPluginTarGz(version, outTarPath) {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-upd-src-'));
  try {
    const files = {
      'plugin.json': JSON.stringify({ name: 'agy-notify', version }),
      'hooks.json': '{}',
      'mcp_config.json': '{}',
      'mcp/server.mjs': `export const ver = '${version}';`,
      'ui/settings.html': `<html><body>${version}</body></html>`,
      'daemon/cdp-bridge.mjs': '// bridge',
      'daemon/renderer-probe.js': '// probe',
      'hooks/dispatch.mjs': '// dispatch'
    };
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(stage, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync('tar', ['-czf', outTarPath, '-C', stage, '.'], {
      encoding: 'utf8',
      windowsHide: true
    });
    assert.equal(res.status, 0, `tar failed: ${res.stderr || res.stdout}`);
    return fs.readFileSync(outTarPath);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

test('compareSemver compares versions accurately and rejects downgrades', () => {
  assert.equal(compareSemver('1.0.4', '1.0.3'), 1);
  assert.equal(compareSemver('v1.1.0', '1.0.9'), 1);
  assert.equal(compareSemver('v1.0.3', '1.0.3'), 0);
  assert.equal(compareSemver('1.0.3', '1.0.4'), -1);
  assert.equal(compareSemver('1.0.4-rc.1', '1.0.4'), -1);
});

test('checkLatestRelease parses GitHub API payload and supports customBaseUrl mirror rewriting', async () => {
  const requestedUrls = [];
  const res = await checkLatestRelease({
    currentVersion: '1.0.3',
    customBaseUrl: 'https://mirror.example.test/',
    fetchImpl: async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: 'v1.0.4',
          published_at: '2026-12-10T10:00:00Z',
          html_url: 'https://github.com/wain1911/agy-notify/releases/tag/v1.0.4',
          body: 'Added Antigravity compat checks',
          assets: [
            {
              name: 'agy-notify.tar.gz',
              browser_download_url: 'https://github.com/wain1911/agy-notify/releases/download/v1.0.4/agy-notify.tar.gz',
              digest: 'sha256:' + 'a'.repeat(64)
            },
            {
              name: 'agy-notify.tar.gz.sha256',
              browser_download_url: 'https://github.com/wain1911/agy-notify/releases/download/v1.0.4/agy-notify.tar.gz.sha256'
            }
          ]
        })
      };
    }
  });

  assert.equal(res.ok, true);
  assert.equal(res.latestVersion, '1.0.4');
  assert.equal(res.updateAvailable, true);
  assert.equal(res.sha256Expected, 'a'.repeat(64));
  assert.equal(
    requestedUrls[0],
    'https://mirror.example.test/https://api.github.com/repos/wain1911/agy-notify/releases/latest'
  );
  assert.equal(
    res.downloadUrl,
    'https://mirror.example.test/https://github.com/wain1911/agy-notify/releases/download/v1.0.4/agy-notify.tar.gz'
  );
});

test('applyPluginUpdate verifies SHA-256, updates cleanly, aborts on mismatch, and rolls back on failure', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-upd-test-'));
  try {
    const pluginDir = path.join(tmpRoot, 'installed');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-notify', version: '1.0.3' }));
    fs.writeFileSync(path.join(pluginDir, 'marker.txt'), 'old-1.0.3');

    const tarPath = path.join(tmpRoot, 'release.tar.gz');
    const tarBuf = createSyntheticPluginTarGz('1.0.4', tarPath);
    const validSha = crypto.createHash('sha256').update(tarBuf).digest('hex');

    // 1. Checksum mismatch aborts before touching pluginDir
    await assert.rejects(
      () =>
        applyPluginUpdate({
          pluginDir,
          downloadUrl: 'https://releases.example.test/agy-notify.tar.gz',
          sha256Expected: '0'.repeat(64),
          currentVersion: '1.0.3',
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            arrayBuffer: async () => tarBuf
          })
        }),
      (err) => err?.code === 'ERR_UPDATE_CHECKSUM_MISMATCH'
    );
    assert.equal(fs.readFileSync(path.join(pluginDir, 'marker.txt'), 'utf8'), 'old-1.0.3');

    // 2. Rollback if staged bundle extraction corrupts pluginDir
    const failTarBuf = createSyntheticPluginTarGz('1.0.4', path.join(tmpRoot, 'release-rb.tar.gz'));
    const failSha = crypto.createHash('sha256').update(failTarBuf).digest('hex');
    // Corrupt destination by making mcp/server.mjs a directory so copyFileSync fails mid-sync
    fs.mkdirSync(path.join(pluginDir, 'mcp', 'server.mjs'), { recursive: true });
    await assert.rejects(
      () =>
        applyPluginUpdate({
          pluginDir,
          downloadUrl: 'https://releases.example.test/agy-notify.tar.gz',
          sha256Expected: failSha,
          currentVersion: '1.0.3',
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            arrayBuffer: async () => failTarBuf
          })
        }),
      (err) => err?.code === 'ERR_UPDATE_APPLY_ROLLED_BACK'
    );
    assert.equal(fs.readFileSync(path.join(pluginDir, 'marker.txt'), 'utf8'), 'old-1.0.3');
    fs.rmSync(path.join(pluginDir, 'mcp'), { recursive: true, force: true });

    // 3. Valid update succeeds with stopHelpers called and stale files pruned
    let stopped = false;
    const okRes = await applyPluginUpdate({
      pluginDir,
      downloadUrl: 'https://releases.example.test/agy-notify.tar.gz',
      sha256Expected: validSha,
      currentVersion: '1.0.3',
      stopHelpers: async () => {
        stopped = true;
      },
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => tarBuf
      })
    });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.fromVersion, '1.0.3');
    assert.equal(okRes.toVersion, '1.0.4');
    assert.equal(okRes.checksumVerified, true);
    assert.equal(stopped, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8')).version, '1.0.4');
    assert.equal(fs.existsSync(path.join(pluginDir, 'marker.txt')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
