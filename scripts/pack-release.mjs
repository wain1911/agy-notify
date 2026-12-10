#!/usr/bin/env node
/**
 * Build and package dist/plugin/ into dist/agy-notify.tar.gz for GitHub Releases & AGY Market.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_PLUGIN = path.join(ROOT, 'dist', 'plugin');
const OUT_TAR = path.join(ROOT, 'dist', 'agy-notify.tar.gz');

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const skipBuild = process.argv.includes('--no-build') && fs.existsSync(path.join(DIST_PLUGIN, 'plugin.json'));

  if (!skipBuild) {
    const buildRes = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs')], {
      stdio: 'inherit',
      windowsHide: true
    });
    if (buildRes.status !== 0) {
      throw new Error('Build failed before packing release archive');
    }
  }

  const requiredFiles = [
    'plugin.json',
    'hooks.json',
    'mcp_config.json',
    'README.md',
    'README.en.md',
    'LICENSE',
    'agy-market.json',
    path.join('assets', 'logo.svg'),
    path.join('mcp', 'server.mjs'),
    path.join('ui', 'settings.html'),
    path.join('daemon', 'cdp-bridge.mjs'),
    path.join('daemon', 'renderer-probe.js'),
    path.join('hooks', 'dispatch.mjs'),
    path.join('shared', 'daemon-autostart.mjs'),
    path.join('shared', 'logger.mjs'),
    ...(process.platform === 'win32' ? [path.join('notifiers', 'win32-toast-host.exe')] : [])
  ];

  const missing = requiredFiles.filter((rel) => !fs.existsSync(path.join(DIST_PLUGIN, rel)));
  if (missing.length > 0) {
    throw new Error(`Missing required files in dist/plugin: ${missing.join(', ')}`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(DIST_PLUGIN, 'plugin.json'), 'utf8'));
  if (manifest.version !== pkg.version) {
    throw new Error(`Version mismatch: dist/plugin/plugin.json=${manifest.version} vs package.json=${pkg.version}`);
  }

  fs.rmSync(OUT_TAR, { force: true });
  const tarRes = spawnSync('tar', ['-czf', OUT_TAR, '-C', DIST_PLUGIN, '.'], {
    encoding: 'utf8',
    windowsHide: true
  });
  if (tarRes.status !== 0) {
    throw new Error(`tar pack failed: ${tarRes.stderr || tarRes.stdout}`);
  }

  const listRes = spawnSync('tar', ['-tzf', OUT_TAR], {
    encoding: 'utf8',
    windowsHide: true
  });
  if (listRes.status !== 0) {
    throw new Error(`tar verify failed: ${listRes.stderr || listRes.stdout}`);
  }
  const entries = String(listRes.stdout || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!entries.some((e) => e === './plugin.json' || e === 'plugin.json')) {
    throw new Error('Archive verification failed: plugin.json is not at archive root');
  }

  const buf = fs.readFileSync(OUT_TAR);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const sha256Path = `${OUT_TAR}.sha256`;
  fs.writeFileSync(sha256Path, `${sha256}  agy-notify.tar.gz\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        ok: true,
        version: manifest.version,
        archivePath: OUT_TAR,
        sha256Path,
        bytes: buf.length,
        sha256,
        fileCount: entries.length
      },
      null,
      2
    )
  );
}

try {
  main();
} catch (err) {
  console.error('[pack-release ERROR]', err?.message || err);
  process.exit(1);
}
