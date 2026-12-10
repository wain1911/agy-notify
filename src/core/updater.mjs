/**
 * Safe self-updater for agy-notify via GitHub Releases (or optional mirror URL).
 * Supports Semver comparison, SHA-256 verification, staged bundle validation,
 * in-place directory sync, and automatic backup/rollback on failure.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const DEFAULT_REPO = 'wain1911/agy-notify';
const DEFAULT_MAX_BYTES = 30 * 1024 * 1024;
const REQUIRED_STAGED_FILES = [
  'plugin.json',
  'hooks.json',
  'mcp_config.json',
  path.join('mcp', 'server.mjs'),
  path.join('ui', 'settings.html'),
  path.join('daemon', 'cdp-bridge.mjs'),
  path.join('daemon', 'renderer-probe.js'),
  path.join('hooks', 'dispatch.mjs')
];

/**
 * Parse a SemVer string (e.g. "v1.0.4-rc.1") into numeric tuple + prerelease.
 */
export function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const m = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return {
    major: Number.parseInt(m[1], 10),
    minor: Number.parseInt(m[2], 10),
    patch: Number.parseInt(m[3], 10),
    prerelease: m[4] || '',
    normalized: `${m[1]}.${m[2]}.${m[3]}${m[4] ? `-${m[4]}` : ''}`
  };
}

/**
 * Compare two SemVer strings: returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.prerelease === pb.prerelease) return 0;
  if (!pa.prerelease) return 1;
  if (!pb.prerelease) return -1;
  return pa.prerelease.localeCompare(pb.prerelease) > 0 ? 1 : -1;
}

/**
 * Read installed plugin version from <pluginDir>/plugin.json.
 */
export function readInstalledPluginVersion(pluginDir) {
  if (!pluginDir) return '';
  try {
    const manifestPath = path.join(pluginDir, 'plugin.json');
    if (!fs.existsSync(manifestPath)) return '';
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    return String(raw?.version || '').trim();
  } catch {
    return '';
  }
}

/**
 * Rewrite an upstream GitHub URL using a custom mirror/proxy prefix or direct .json feed.
 */
export function buildMirroredUrl(rawUrl, customBaseUrl) {
  const base = String(customBaseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return rawUrl;
  if (/\.json$/i.test(base)) return base;
  return `${base}/${rawUrl}`;
}

/**
 * Extract lowercase 64-char SHA-256 hex digest from a checksum string or .sha256 file text.
 */
export function parseSha256Text(text) {
  const match = String(text || '').match(/(?:sha256\s*:\s*)?([a-fA-F0-9]{64})\b/);
  return match ? match[1].toLowerCase() : '';
}

function isAllowedReleaseUrl(urlStr) {
  try {
    const u = new URL(String(urlStr || ''));
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url, fetchImpl, timeoutMs, options = {}) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {})
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Check GitHub Releases (or customBaseUrl) for a newer agy-notify release.
 */
export async function checkLatestRelease({
  currentVersion = '',
  repo = DEFAULT_REPO,
  customBaseUrl = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000
} = {}) {
  const checkedAt = Date.now();
  const cleanCurrent = String(currentVersion || '').trim();
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      error: 'fetch_unavailable',
      currentVersion: cleanCurrent,
      checkedAt
    };
  }

  const upstreamApiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const trimmedBase = String(customBaseUrl || '').trim().replace(/\/+$/, '');
  const isDirectJson = /\.json$/i.test(trimmedBase);
  const candidateUrls = trimmedBase
    ? isDirectJson
      ? [trimmedBase]
      : [buildMirroredUrl(upstreamApiUrl, trimmedBase), upstreamApiUrl]
    : [upstreamApiUrl];

  let releaseJson = null;
  let lastError = 'release_fetch_failed';

  for (const url of candidateUrls) {
    if (!isAllowedReleaseUrl(url)) {
      lastError = 'disallowed_update_url';
      continue;
    }
    try {
      const res = await fetchWithTimeout(url, fetchImpl, timeoutMs, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'agy-notify-updater'
        }
      });
      if (!res || !res.ok) {
        lastError = `http_${res?.status || 'error'}`;
        continue;
      }
      const parsed = await res.json();
      if (parsed && typeof parsed === 'object') {
        releaseJson = parsed;
        break;
      }
    } catch (err) {
      lastError = err?.message || 'network_error';
    }
  }

  if (!releaseJson) {
    return {
      ok: false,
      error: lastError,
      currentVersion: cleanCurrent,
      checkedAt
    };
  }

  const tagName = String(releaseJson.tag_name || releaseJson.version || '').trim();
  const parsedTag = parseSemver(tagName);
  const latestVersion = parsedTag ? parsedTag.normalized : tagName.replace(/^v/i, '');
  const assets = Array.isArray(releaseJson.assets) ? releaseJson.assets : [];

  const tarAsset =
    assets.find((a) => String(a?.name || '').toLowerCase() === 'agy-notify.tar.gz') ||
    assets.find((a) => /\.tar\.gz$/i.test(String(a?.name || '')));
  const shaAsset = assets.find((a) =>
    /\.sha256$/i.test(String(a?.name || ''))
  );

  const rawDownloadUrl = String(
    tarAsset?.browser_download_url || releaseJson.downloadUrl || ''
  ).trim();
  const rawShaUrl = String(
    shaAsset?.browser_download_url || releaseJson.sha256Url || ''
  ).trim();

  const rewritePrefix = trimmedBase && !isDirectJson ? trimmedBase : '';
  const downloadUrl = rawDownloadUrl ? buildMirroredUrl(rawDownloadUrl, rewritePrefix) : '';
  const sha256Url = rawShaUrl ? buildMirroredUrl(rawShaUrl, rewritePrefix) : '';
  const sha256Expected = parseSha256Text(tarAsset?.digest || releaseJson.sha256 || '');

  const rawNotes = String(releaseJson.body || releaseJson.releaseNotes || '')
    .replace(/\r\n/g, '\n')
    .trim();
  const releaseNotes = rawNotes.length > 400 ? `${rawNotes.slice(0, 399)}…` : rawNotes;
  const updateAvailable = Boolean(
    latestVersion && cleanCurrent && compareSemver(latestVersion, cleanCurrent) > 0
  );

  return {
    ok: true,
    currentVersion: cleanCurrent,
    latestVersion,
    tagName,
    updateAvailable,
    downloadUrl,
    sha256Expected,
    sha256Url,
    releaseNotes,
    htmlUrl: String(releaseJson.html_url || '').trim(),
    publishedAt: String(releaseJson.published_at || '').trim(),
    checkedAt
  };
}

/**
 * Recursively sync src directory into dst in place, pruning stale files when unlocked.
 */
export function syncDirInPlace(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  const srcEntries = fs.readdirSync(src, { withFileTypes: true });
  const expected = new Set(srcEntries.map((e) => e.name));

  for (const entry of srcEntries) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      syncDirInPlace(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }

  for (const entry of fs.readdirSync(dst, { withFileTypes: true })) {
    if (!expected.has(entry.name)) {
      try {
        fs.rmSync(path.join(dst, entry.name), { recursive: true, force: true });
      } catch {
        // Ignore locked stale entries on Windows
      }
    }
  }
}

/**
 * Download, verify SHA-256, validate staged bundle, and atomically update pluginDir
 * with automatic rollback from backup if syncing fails.
 */
export async function applyPluginUpdate({
  pluginDir,
  downloadUrl,
  sha256Expected = '',
  sha256Url = '',
  currentVersion = '',
  allowSameVersion = false,
  fetchImpl = globalThis.fetch,
  stopHelpers = null,
  extractTar = null,
  maxBytes = DEFAULT_MAX_BYTES,
  timeoutMs = 20000
} = {}) {
  if (!pluginDir) {
    const err = new Error('Missing pluginDir');
    err.code = 'ERR_UPDATE_INVALID_TARGET';
    throw err;
  }
  if (!isAllowedReleaseUrl(downloadUrl)) {
    const err = new Error(`Disallowed download URL: ${downloadUrl || ''}`);
    err.code = 'ERR_UPDATE_DISALLOWED_URL';
    throw err;
  }
  if (typeof fetchImpl !== 'function') {
    const err = new Error('fetch is unavailable');
    err.code = 'ERR_UPDATE_NO_FETCH';
    throw err;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-upd-'));
  const archivePath = path.join(tmpRoot, 'agy-notify.tar.gz');
  const stageDir = path.join(tmpRoot, 'stage');
  const backupDir = path.join(tmpRoot, 'backup');

  try {
    const res = await fetchWithTimeout(downloadUrl, fetchImpl, timeoutMs, {
      headers: { 'User-Agent': 'agy-notify-updater' }
    });
    if (!res || !res.ok) {
      const err = new Error(`Download failed with status ${res?.status || 'error'}`);
      err.code = 'ERR_UPDATE_DOWNLOAD';
      throw err;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > maxBytes) {
      const err = new Error(`Archive size out of bounds: ${buf.length} bytes`);
      err.code = 'ERR_UPDATE_SIZE';
      throw err;
    }

    const actualSha256 = crypto.createHash('sha256').update(buf).digest('hex');
    let expectedSha = parseSha256Text(sha256Expected);
    if (!expectedSha && sha256Url && isAllowedReleaseUrl(sha256Url)) {
      try {
        const shaRes = await fetchWithTimeout(sha256Url, fetchImpl, 8000, {
          headers: { 'User-Agent': 'agy-notify-updater' }
        });
        if (shaRes && shaRes.ok) {
          expectedSha = parseSha256Text(await shaRes.text());
        }
      } catch {
        // Ignore sha256 asset fetch errors if unavailable
      }
    }

    if (expectedSha && expectedSha !== actualSha256) {
      const err = new Error(`SHA-256 mismatch: expected ${expectedSha}, got ${actualSha256}`);
      err.code = 'ERR_UPDATE_CHECKSUM_MISMATCH';
      throw err;
    }

    fs.writeFileSync(archivePath, buf);
    fs.mkdirSync(stageDir, { recursive: true });

    if (typeof extractTar === 'function') {
      await extractTar(archivePath, stageDir);
    } else {
      const tarRes = spawnSync('tar', ['-xzf', archivePath, '-C', stageDir], {
        encoding: 'utf8',
        windowsHide: true
      });
      if (tarRes.status !== 0) {
        const err = new Error(`tar extract failed: ${tarRes.stderr || tarRes.stdout || 'unknown'}`);
        err.code = 'ERR_UPDATE_EXTRACT';
        throw err;
      }
    }

    const missingFiles = REQUIRED_STAGED_FILES.filter(
      (rel) => !fs.existsSync(path.join(stageDir, rel))
    );
    if (missingFiles.length > 0) {
      const err = new Error(`Incomplete staged plugin bundle: ${missingFiles.join(', ')}`);
      err.code = 'ERR_UPDATE_INVALID_BUNDLE';
      throw err;
    }

    const stagedVersion = readInstalledPluginVersion(stageDir);
    const resolvedCurrent = currentVersion || readInstalledPluginVersion(pluginDir);
    if (!stagedVersion) {
      const err = new Error('Staged plugin.json is missing version');
      err.code = 'ERR_UPDATE_INVALID_BUNDLE';
      throw err;
    }
    if (!allowSameVersion && resolvedCurrent && compareSemver(stagedVersion, resolvedCurrent) <= 0) {
      const err = new Error(
        `Refusing non-upgrade version ${stagedVersion} (current: ${resolvedCurrent})`
      );
      err.code = 'ERR_UPDATE_NOT_NEWER';
      throw err;
    }

    if (typeof stopHelpers === 'function') {
      await stopHelpers();
    }

    const hadExisting = fs.existsSync(pluginDir);
    if (hadExisting) {
      syncDirInPlace(pluginDir, backupDir);
    }

    try {
      syncDirInPlace(stageDir, pluginDir);
    } catch (syncErr) {
      if (hadExisting && fs.existsSync(backupDir)) {
        try {
          syncDirInPlace(backupDir, pluginDir);
        } catch {
          // Best-effort rollback
        }
      }
      const rbErr = new Error(`Update apply failed (rolled back): ${syncErr?.message || syncErr}`);
      rbErr.code = 'ERR_UPDATE_APPLY_ROLLED_BACK';
      rbErr.cause = syncErr;
      throw rbErr;
    }

    return {
      ok: true,
      fromVersion: resolvedCurrent,
      toVersion: stagedVersion,
      checksumVerified: Boolean(expectedSha),
      sha256: actualSha256,
      appliedAt: Date.now()
    };
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on Windows
    }
  }
}
