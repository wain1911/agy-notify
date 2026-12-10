/**
 * Layered compatibility inspector for Antigravity desktop updates.
 * - Reads local app.asar header/package.json to detect Antigravity version.
 * - Combines lightweight CDP runtime checks with optional deep static inspection
 *   of language_server's embedded frontend ZIP bundle.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { resolveAntigravityInstallDirs } from '../shared/paths.mjs';

export const CRITICAL_STATIC_MARKERS = [
  'inline-permission-card',
  'inline-permission-scope-',
  'inline-permission-deny',
  'permission-title',
  'interaction-continue-button',
  'interaction-skip-button',
  'ask-question-option',
  'Message input',
  'antigravityActionRequired.mp3',
  'antigravityCascadeDone.mp3'
];

export const ADVISORY_STATIC_MARKERS = [
  'conversation-row-',
  'subagent-approve',
  'nativeNotifications',
  'waitingSteps',
  'GetConversation'
];

/**
 * Read package.json metadata directly from an Electron ASAR archive header.
 */
export function readAsarPackageJson(asarPath) {
  if (!asarPath || !fs.existsSync(asarPath)) return null;
  let fd = null;
  try {
    fd = fs.openSync(asarPath, 'r');
    const hdr = Buffer.alloc(16);
    if (fs.readSync(fd, hdr, 0, 16, 0) < 16) return null;
    const headerSize = hdr.readUInt32LE(4);
    const jsonLen = hdr.readUInt32LE(12);
    if (!jsonLen || jsonLen > 32 * 1024 * 1024) return null;
    const dataOffset = 8 + headerSize;
    const jsonBuf = Buffer.alloc(jsonLen);
    if (fs.readSync(fd, jsonBuf, 0, jsonLen, 16) < jsonLen) return null;
    const meta = JSON.parse(jsonBuf.toString('utf8'));
    const pkgNode = meta?.files?.['package.json'];
    if (!pkgNode || !Number.isFinite(Number(pkgNode.size)) || Number(pkgNode.size) <= 0) {
      return null;
    }
    const size = Number(pkgNode.size);
    if (size > 1024 * 1024) return null;
    const offset = dataOffset + Number(pkgNode.offset || 0);
    const pkgBuf = Buffer.alloc(size);
    if (fs.readSync(fd, pkgBuf, 0, size, offset) < size) return null;
    const parsed = JSON.parse(pkgBuf.toString('utf8'));
    return {
      name: String(parsed?.name || ''),
      productName: String(parsed?.productName || ''),
      version: String(parsed?.version || '').trim()
    };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

/**
 * Locate local Antigravity installation directory, app.asar, language_server binary, and version.
 */
export function detectAntigravityInstallation({ installDirs } = {}) {
  const candidates = Array.isArray(installDirs) && installDirs.length > 0
    ? installDirs
    : resolveAntigravityInstallDirs();

  for (const dir of candidates) {
    if (!dir) continue;
    for (const resSub of ['resources', 'Resources']) {
      const asarPath = path.join(dir, resSub, 'app.asar');
      if (!fs.existsSync(asarPath)) continue;
      const pkg = readAsarPackageJson(asarPath);
      const binName = process.platform === 'win32' ? 'language_server.exe' : 'language_server';
      const lsCandidate = path.join(dir, resSub, 'bin', binName);
      const lsAlt = path.join(dir, resSub, 'app', 'bin', binName);
      const languageServerPath = fs.existsSync(lsCandidate)
        ? lsCandidate
        : fs.existsSync(lsAlt)
          ? lsAlt
          : '';
      return {
        found: true,
        installDir: dir,
        asarPath,
        languageServerPath,
        version: pkg?.version || '',
        productName: pkg?.productName || pkg?.name || 'Antigravity'
      };
    }
  }

  return {
    found: false,
    installDir: '',
    asarPath: '',
    languageServerPath: '',
    version: '',
    productName: ''
  };
}

/**
 * Inspect language_server's embedded frontend ZIP (`main.js`) for critical/advisory markers.
 * Gracefully degrades when the binary is absent or uses a different packaging layout.
 */
export async function inspectLanguageServerBundle(languageServerPath) {
  const checkedAt = Date.now();
  if (!languageServerPath || !fs.existsSync(languageServerPath)) {
    return {
      ok: true,
      supported: false,
      degraded: true,
      reason: 'embedded_bundle_not_found',
      missingCritical: [],
      missingAdvisory: [],
      scopeEnumValid: true,
      checkedAt
    };
  }

  try {
    const buf = await fs.promises.readFile(languageServerPath);
    const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    const eocd = buf.lastIndexOf(eocdSig);
    if (eocd < 0 || eocd + 22 > buf.length) {
      return {
        ok: true,
        supported: false,
        degraded: true,
        reason: 'embedded_bundle_not_found',
        missingCritical: [],
        missingAdvisory: [],
        scopeEnumValid: true,
        checkedAt
      };
    }

    const cdSize = buf.readUInt32LE(eocd + 12);
    const cdOffsetInZip = buf.readUInt32LE(eocd + 16);
    const cdPos = eocd - cdSize;
    const zipBase = cdPos - cdOffsetInZip;
    if (cdPos < 0 || zipBase < 0) {
      return {
        ok: true,
        supported: false,
        degraded: true,
        reason: 'embedded_bundle_not_found',
        missingCritical: [],
        missingAdvisory: [],
        scopeEnumValid: true,
        checkedAt
      };
    }

    let p = cdPos;
    let mainEntry = null;
    while (p + 46 <= eocd && buf[p] === 0x50 && buf[p + 1] === 0x4b && buf[p + 2] === 0x01 && buf[p + 3] === 0x02) {
      const method = buf.readUInt16LE(p + 10);
      const compSize = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const localOff = buf.readUInt32LE(p + 42);
      const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      if (name === 'main.js') {
        mainEntry = { method, compSize, localOff };
        break;
      }
      p += 46 + nameLen + extraLen + commentLen;
    }

    if (!mainEntry) {
      return {
        ok: true,
        supported: false,
        degraded: true,
        reason: 'embedded_bundle_not_found',
        missingCritical: [],
        missingAdvisory: [],
        scopeEnumValid: true,
        checkedAt
      };
    }

    const lh = zipBase + mainEntry.localOff;
    if (lh < 0 || lh + 30 > buf.length) {
      return {
        ok: true,
        supported: false,
        degraded: true,
        reason: 'embedded_bundle_not_found',
        missingCritical: [],
        missingAdvisory: [],
        scopeEnumValid: true,
        checkedAt
      };
    }
    const nLen = buf.readUInt16LE(lh + 26);
    const xLen = buf.readUInt16LE(lh + 28);
    const start = lh + 30 + nLen + xLen;
    const raw = buf.subarray(start, start + mainEntry.compSize);
    const txt = (mainEntry.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8');

    const missingCritical = CRITICAL_STATIC_MARKERS.filter((m) => !txt.includes(m));
    const missingAdvisory = ADVISORY_STATIC_MARKERS.filter((m) => !txt.includes(m));
    const scopeEnumValid =
      /PermissionScope\s*=\s*\{[^}]*ONCE\s*:\s*1[^}]*CONVERSATION\s*:\s*2/.test(txt);

    return {
      ok: missingCritical.length === 0 && scopeEnumValid,
      supported: true,
      degraded: false,
      missingCritical,
      missingAdvisory,
      scopeEnumValid,
      checkedAt
    };
  } catch (err) {
    return {
      ok: true,
      supported: false,
      degraded: true,
      reason: err?.message || 'bundle_inspect_failed',
      missingCritical: [],
      missingAdvisory: [],
      scopeEnumValid: true,
      checkedAt
    };
  }
}

function buildIssue(code, severity, message, extra = {}) {
  return { code, severity, message, ...extra };
}

/**
 * Run layered compatibility check (CDP runtime + optional deep static inspection).
 */
export async function runCompatibilityCheck({
  installDirs,
  cdpSessions = [],
  deep = false,
  probeRuntime = null
} = {}) {
  const checkedAt = Date.now();
  const install = detectAntigravityInstallation({ installDirs });

  let runtime = null;
  if (typeof probeRuntime === 'function') {
    try {
      runtime = await probeRuntime();
    } catch {
      runtime = null;
    }
  } else if (Array.isArray(cdpSessions) && cdpSessions.length > 0) {
    for (const s of cdpSessions) {
      try {
        const res = await s.client.evaluate('window.__agyNotifyProbe?.runRuntimeSelfCheck?.()');
        if (res && typeof res === 'object') {
          runtime = res;
          break;
        }
      } catch {
        // Try next CDP session
      }
    }
  }

  let staticBundle = null;
  if (deep && install.languageServerPath) {
    staticBundle = await inspectLanguageServerBundle(install.languageServerPath);
  }

  const issues = [];
  if (runtime) {
    if (runtime.hasHostApi === false) {
      issues.push(buildIssue('runtime_host_api_missing', 'blocking', 'Antigravity host notification bridge unavailable'));
    }
    if (runtime.hasCsrfToken === false) {
      issues.push(buildIssue('runtime_csrf_missing', 'blocking', 'Antigravity session CSRF token unavailable'));
    }
    if (runtime.audioActionRequiredOk === false) {
      issues.push(buildIssue('runtime_audio_action_required_missing', 'blocking', '/antigravityActionRequired.mp3 unreachable'));
    }
    if (runtime.audioCascadeDoneOk === false) {
      issues.push(buildIssue('runtime_audio_cascade_done_missing', 'blocking', '/antigravityCascadeDone.mp3 unreachable'));
    }
    if (runtime.trajectoriesRpcOk === false) {
      issues.push(buildIssue('runtime_trajectories_rpc_failed', 'blocking', 'GetAllCascadeTrajectories RPC check failed'));
    }
    if (runtime.hasChatInput === false) {
      issues.push(buildIssue('runtime_chat_input_missing', 'advisory', 'Chat input selector did not match in active view'));
    }
  }

  if (staticBundle) {
    if (staticBundle.degraded) {
      issues.push(
        buildIssue(
          'static_bundle_degraded',
          'advisory',
          `Deep static bundle check degraded (${staticBundle.reason || 'unsupported'})`
        )
      );
    } else {
      for (const marker of staticBundle.missingCritical || []) {
        issues.push(
          buildIssue(`static_missing_${marker}`, 'blocking', `Missing critical UI/API marker: ${marker}`, {
            marker
          })
        );
      }
      if (staticBundle.scopeEnumValid === false) {
        issues.push(
          buildIssue(
            'static_permission_scope_changed',
            'blocking',
            'PermissionScope enum values (ONCE=1, CONVERSATION=2) changed'
          )
        );
      }
      for (const marker of staticBundle.missingAdvisory || []) {
        issues.push(
          buildIssue(`static_advisory_${marker}`, 'advisory', `Missing advisory UI/API marker: ${marker}`, {
            marker
          })
        );
      }
    }
  }

  const hasBlocking = issues.some((i) => i.severity === 'blocking');
  return {
    ok: true,
    healthy: !hasBlocking,
    mode: deep ? 'deep' : 'light',
    antigravityVersion: install.version || '',
    installFound: install.found,
    checkedAt,
    issues,
    runtime,
    staticBundle
  };
}
