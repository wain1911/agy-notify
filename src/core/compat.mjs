/**
 * Layered compatibility inspector for Antigravity desktop updates.
 * - Detects Antigravity version from non-ASAR host metadata (Windows PE version resource,
 *   macOS Info.plist, unpacked package.json / product.json) with CDP runtime fallback.
 * - Combines lightweight CDP runtime checks with optional deep static inspection
 *   of language_server's embedded frontend ZIP bundle.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { resolveAntigravityInstallDirs } from '../shared/paths.mjs';

export const EMBEDDED_SOUND_FILES = [
  'antigravityActionRequired.mp3',
  'antigravityCascadeDone.mp3'
];

export const CRITICAL_STATIC_MARKERS = [
  'inline-permission-card',
  'inline-permission-scope-',
  'inline-permission-deny',
  'permission-title',
  'interaction-continue-button',
  'interaction-skip-button',
  'ask-question-option',
  'agent-input-box',
  'antigravityActionRequired.mp3',
  'antigravityCascadeDone.mp3'
];

export const CRITICAL_STATIC_MARKER_ALIASES = {
  'agent-input-box': ['agent-input-box', 'data-lexical-editor', 'Message input']
};

export const ADVISORY_STATIC_MARKERS = [
  'conversation-row-',
  'subagent-approve',
  'nativeNotifications',
  'waitingSteps',
  'GetConversation'
];

function formatQuadVersion(ms, ls) {
  const major = (ms >>> 16) & 0xffff;
  const minor = ms & 0xffff;
  const patch = (ls >>> 16) & 0xffff;
  const build = ls & 0xffff;
  if (major === 0 && minor === 0 && patch === 0 && build === 0) return '';
  return build === 0 ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch}.${build}`;
}

/**
 * Read FileVersion / ProductVersion from a Windows PE executable's `.rsrc` section.
 */
export function readPeExecutableVersion(exePath) {
  if (!exePath || !fs.existsSync(exePath)) return null;
  let fd = null;
  try {
    fd = fs.openSync(exePath, 'r');
    const head = Buffer.alloc(8192);
    const headRead = fs.readSync(fd, head, 0, head.length, 0);
    if (headRead < 0x40 || head.readUInt16LE(0) !== 0x5a4d) return null;

    const peOff = head.readUInt32LE(0x3c);
    if (peOff < 0 || peOff + 24 > headRead) return null;
    if (head.readUInt32LE(peOff) !== 0x00004550) return null;

    const numSections = head.readUInt16LE(peOff + 6);
    const optHeaderSize = head.readUInt16LE(peOff + 20);
    if (!numSections || numSections > 256) return null;

    const secStart = peOff + 24 + optHeaderSize;
    const secTableSize = numSections * 40;
    let secBuf = null;
    if (secStart + secTableSize <= headRead) {
      secBuf = head.subarray(secStart, secStart + secTableSize);
    } else {
      secBuf = Buffer.alloc(secTableSize);
      if (fs.readSync(fd, secBuf, 0, secTableSize, secStart) < secTableSize) return null;
    }

    let rsrcRawSize = 0;
    let rsrcRawPtr = 0;
    for (let i = 0; i < numSections; i += 1) {
      const o = i * 40;
      const name = secBuf.subarray(o, o + 8).toString('ascii').replace(/\0+$/, '');
      if (name === '.rsrc') {
        rsrcRawSize = secBuf.readUInt32LE(o + 16);
        rsrcRawPtr = secBuf.readUInt32LE(o + 20);
        break;
      }
    }
    if (!rsrcRawSize || !rsrcRawPtr) return null;

    const readLen = Math.min(rsrcRawSize, 2 * 1024 * 1024);
    const rsrcBuf = Buffer.alloc(readLen);
    const actualRead = fs.readSync(fd, rsrcBuf, 0, readLen, rsrcRawPtr);
    if (actualRead < 52) return null;

    const sig = Buffer.from([0xbd, 0x04, 0xef, 0xfe]);
    let searchFrom = 0;
    while (searchFrom < actualRead) {
      const idx = rsrcBuf.indexOf(sig, searchFrom);
      if (idx < 0 || idx + 24 > actualRead) break;
      if (rsrcBuf.readUInt32LE(idx + 4) === 0x00010000) {
        const fileVer = formatQuadVersion(rsrcBuf.readUInt32LE(idx + 8), rsrcBuf.readUInt32LE(idx + 12));
        const prodVer = formatQuadVersion(rsrcBuf.readUInt32LE(idx + 16), rsrcBuf.readUInt32LE(idx + 20));
        const version = fileVer || prodVer;
        if (version) {
          return {
            name: 'antigravity',
            productName: 'Antigravity',
            version
          };
        }
      }
      searchFrom = idx + 4;
    }
    return null;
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
 * Read version metadata from a macOS Info.plist file.
 */
export function readMacInfoPlistVersion(plistPath) {
  if (!plistPath || !fs.existsSync(plistPath)) return null;
  try {
    const xml = fs.readFileSync(plistPath, 'utf8');
    const getKey = (key) => {
      const m = xml.match(new RegExp(`<key>\\s*${key}\\s*</key>\\s*<string>([^<]+)</string>`, 'i'));
      return m ? m[1].trim() : '';
    };
    const version = getKey('CFBundleShortVersionString') || getKey('CFBundleVersion');
    if (!version) return null;
    const productName = getKey('CFBundleDisplayName') || getKey('CFBundleName') || 'Antigravity';
    return {
      name: 'antigravity',
      productName,
      version
    };
  } catch {
    return null;
  }
}

/**
 * Read version metadata from a plain JSON manifest (package.json / product.json).
 */
export function readPlainJsonVersion(jsonPath) {
  if (!jsonPath || !fs.existsSync(jsonPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const version = String(parsed?.version || '').trim();
    if (!version) return null;
    return {
      name: String(parsed?.name || 'antigravity'),
      productName: String(parsed?.productName || parsed?.name || 'Antigravity'),
      version
    };
  } catch {
    return null;
  }
}

function findLanguageServerBinary(dir) {
  const binName = process.platform === 'win32' ? 'language_server.exe' : 'language_server';
  const candidates = [
    path.join(dir, 'resources', 'bin', binName),
    path.join(dir, 'Resources', 'bin', binName),
    path.join(dir, 'resources', 'app', 'bin', binName),
    path.join(dir, 'Resources', 'app', 'bin', binName)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

/**
 * Locate local Antigravity installation directory, binary paths, and version without touching ASAR archives.
 */
export function detectAntigravityInstallation({ installDirs } = {}) {
  const candidates = Array.isArray(installDirs) && installDirs.length > 0
    ? installDirs
    : resolveAntigravityInstallDirs();

  for (const dir of candidates) {
    if (!dir || !fs.existsSync(dir)) continue;

    const languageServerPath = findLanguageServerBinary(dir);

    let executablePath = '';
    let pkg = null;

    for (const exeName of ['Antigravity.exe', 'Antigravity - Insiders.exe']) {
      const exeCandidate = path.join(dir, exeName);
      if (!fs.existsSync(exeCandidate)) continue;
      executablePath = exeCandidate;
      pkg = readPeExecutableVersion(exeCandidate);
      if (pkg?.version) break;
    }

    if (!pkg?.version) {
      const plistCandidate = path.join(dir, 'Info.plist');
      if (fs.existsSync(plistCandidate)) {
        pkg = readMacInfoPlistVersion(plistCandidate);
      }
    }

    if (!pkg?.version) {
      const jsonCandidates = [
        path.join(dir, 'resources', 'app', 'package.json'),
        path.join(dir, 'Resources', 'app', 'package.json'),
        path.join(dir, 'resources', 'product.json'),
        path.join(dir, 'Resources', 'product.json'),
        path.join(dir, 'package.json')
      ];
      for (const jsonCandidate of jsonCandidates) {
        pkg = readPlainJsonVersion(jsonCandidate);
        if (pkg?.version) break;
      }
    }

    if (pkg?.version || languageServerPath) {
      return {
        found: true,
        installDir: dir,
        executablePath,
        languageServerPath,
        version: pkg?.version || '',
        productName: pkg?.productName || pkg?.name || 'Antigravity'
      };
    }
  }

  return {
    found: false,
    installDir: '',
    executablePath: '',
    languageServerPath: '',
    version: '',
    productName: ''
  };
}

/**
 * Extract specific named entries from language_server's embedded frontend ZIP bundle.
 */
async function readEmbeddedZipEntries(languageServerPath, wantedNames = []) {
  if (!languageServerPath || !fs.existsSync(languageServerPath)) {
    return { supported: false, reason: 'embedded_bundle_not_found', entries: {} };
  }

  try {
    const wanted = new Set(Array.isArray(wantedNames) ? wantedNames : []);
    const buf = await fs.promises.readFile(languageServerPath);
    const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    const eocd = buf.lastIndexOf(eocdSig);
    if (eocd < 0 || eocd + 22 > buf.length) {
      return { supported: false, reason: 'embedded_bundle_not_found', entries: {} };
    }

    const cdSize = buf.readUInt32LE(eocd + 12);
    const cdOffsetInZip = buf.readUInt32LE(eocd + 16);
    const cdPos = eocd - cdSize;
    const zipBase = cdPos - cdOffsetInZip;
    if (cdPos < 0 || zipBase < 0) {
      return { supported: false, reason: 'embedded_bundle_not_found', entries: {} };
    }

    let p = cdPos;
    const matched = [];
    while (p + 46 <= eocd && buf[p] === 0x50 && buf[p + 1] === 0x4b && buf[p + 2] === 0x01 && buf[p + 3] === 0x02) {
      const method = buf.readUInt16LE(p + 10);
      const compSize = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const localOff = buf.readUInt32LE(p + 42);
      const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      if (wanted.has(name)) {
        matched.push({ name, method, compSize, localOff });
        if (matched.length === wanted.size) break;
      }
      p += 46 + nameLen + extraLen + commentLen;
    }

    const entries = {};
    for (const item of matched) {
      const lh = zipBase + item.localOff;
      if (lh < 0 || lh + 30 > buf.length) continue;
      const nLen = buf.readUInt16LE(lh + 26);
      const xLen = buf.readUInt16LE(lh + 28);
      const start = lh + 30 + nLen + xLen;
      if (start < 0 || start + item.compSize > buf.length) continue;
      const raw = buf.subarray(start, start + item.compSize);
      entries[item.name] = item.method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
    }

    return { supported: true, reason: '', entries };
  } catch (err) {
    return {
      supported: false,
      reason: err?.message || 'bundle_inspect_failed',
      entries: {}
    };
  }
}

/**
 * Extract built-in notification MP3 assets from language_server's embedded frontend ZIP.
 */
export async function extractEmbeddedSoundFiles(
  languageServerPath,
  { names = EMBEDDED_SOUND_FILES, maxBytes = 512 * 1024 } = {}
) {
  const res = await readEmbeddedZipEntries(languageServerPath, names);
  if (!res.supported) {
    return {
      ok: true,
      supported: false,
      reason: res.reason || 'embedded_bundle_not_found',
      files: {}
    };
  }

  const files = {};
  for (const name of names) {
    const data = res.entries[name];
    if (Buffer.isBuffer(data) && data.length > 0 && data.length <= maxBytes) {
      files[name] = data;
    }
  }
  return {
    ok: true,
    supported: true,
    files
  };
}

/**
 * Inspect language_server's embedded frontend ZIP (`main.js`) for critical/advisory markers.
 * Gracefully degrades when the binary is absent or uses a different packaging layout.
 */
export async function inspectLanguageServerBundle(languageServerPath) {
  const checkedAt = Date.now();
  const res = await readEmbeddedZipEntries(languageServerPath, ['main.js']);
  if (!res.supported || !res.entries['main.js']) {
    return {
      ok: true,
      supported: false,
      degraded: true,
      reason: res.reason || 'embedded_bundle_not_found',
      missingCritical: [],
      missingAdvisory: [],
      scopeEnumValid: true,
      checkedAt
    };
  }

  try {
    const txt = res.entries['main.js'].toString('utf8');

    const missingCritical = CRITICAL_STATIC_MARKERS.filter((m) => {
      const candidates = CRITICAL_STATIC_MARKER_ALIASES[m] || [m];
      return !candidates.some((alias) => txt.includes(alias));
    });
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
  const antigravityVersion =
    install.version || String(runtime?.antigravityVersion || '').trim() || '';
  return {
    ok: true,
    healthy: !hasBlocking,
    mode: deep ? 'deep' : 'light',
    antigravityVersion,
    installFound: install.found,
    checkedAt,
    issues,
    runtime,
    staticBundle
  };
}
