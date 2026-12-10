import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  CRITICAL_STATIC_MARKERS,
  detectAntigravityInstallation,
  inspectLanguageServerBundle,
  readAsarPackageJson,
  runCompatibilityCheck
} from '../src/core/compat.mjs';

function buildSyntheticAsar(pkgObj) {
  const pkgBytes = Buffer.from(JSON.stringify(pkgObj), 'utf8');
  const headerObj = {
    files: {
      'package.json': {
        size: pkgBytes.length,
        offset: '0'
      }
    }
  };
  const jsonBytes = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const pad = (4 - (jsonBytes.length % 4)) % 4;
  const headerSize = 4 + 4 + jsonBytes.length + pad;
  const hdr = Buffer.alloc(16);
  hdr.writeUInt32LE(4, 0);
  hdr.writeUInt32LE(headerSize, 4);
  hdr.writeUInt32LE(headerSize - 4, 8);
  hdr.writeUInt32LE(jsonBytes.length, 12);
  return Buffer.concat([hdr, jsonBytes, Buffer.alloc(pad), pkgBytes]);
}

function buildSyntheticEmbeddedZipBinary(mainJsText) {
  const nameBuf = Buffer.from('main.js', 'utf8');
  const compBuf = zlib.deflateRawSync(Buffer.from(mainJsText, 'utf8'));
  const prefixPad = Buffer.from('ELF_OR_PE_PREFIX_BYTES');

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt32LE(compBuf.length, 18);
  localHeader.writeUInt32LE(Buffer.byteLength(mainJsText, 'utf8'), 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(compBuf.length, 20);
  cdHeader.writeUInt32LE(Buffer.byteLength(mainJsText, 'utf8'), 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42); // localOff relative to zipBase

  const cdOffsetInZip = localHeader.length + nameBuf.length + compBuf.length;
  const cdSize = cdHeader.length + nameBuf.length;

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffsetInZip, 16);

  return Buffer.concat([prefixPad, localHeader, nameBuf, compBuf, cdHeader, nameBuf, eocd]);
}

test('readAsarPackageJson and detectAntigravityInstallation parse synthetic ASAR', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-compat-asar-'));
  try {
    const resDir = path.join(tmpDir, 'resources');
    const binDir = path.join(resDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const asarPath = path.join(resDir, 'app.asar');
    fs.writeFileSync(
      asarPath,
      buildSyntheticAsar({ name: 'antigravity', productName: 'Antigravity', version: '2.39.0' })
    );
    const binName = process.platform === 'win32' ? 'language_server.exe' : 'language_server';
    const lsPath = path.join(binDir, binName);
    fs.writeFileSync(lsPath, Buffer.from('stub'));

    const pkg = readAsarPackageJson(asarPath);
    assert.deepEqual(pkg, { name: 'antigravity', productName: 'Antigravity', version: '2.39.0' });

    const detected = detectAntigravityInstallation({ installDirs: [tmpDir] });
    assert.equal(detected.found, true);
    assert.equal(detected.version, '2.39.0');
    assert.equal(detected.languageServerPath, lsPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('inspectLanguageServerBundle validates critical markers, detects missing ones, and degrades cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-compat-ls-'));
  try {
    const okBin = path.join(tmpDir, 'ls-ok.exe');
    const validBundle =
      CRITICAL_STATIC_MARKERS.join(' ') +
      ' PermissionScope={UNSPECIFIED:0,ONCE:1,CONVERSATION:2,WORKSPACE:3}' +
      ' conversation-row- subagent-approve nativeNotifications waitingSteps GetConversation';
    fs.writeFileSync(okBin, buildSyntheticEmbeddedZipBinary(validBundle));

    const okRes = await inspectLanguageServerBundle(okBin);
    assert.equal(okRes.supported, true);
    assert.equal(okRes.degraded, false);
    assert.equal(okRes.ok, true);
    assert.deepEqual(okRes.missingCritical, []);
    assert.equal(okRes.scopeEnumValid, true);

    const badBin = path.join(tmpDir, 'ls-bad.exe');
    const brokenBundle =
      CRITICAL_STATIC_MARKERS.filter((m) => m !== 'inline-permission-card').join(' ') +
      ' PermissionScope={ONCE:9,CONVERSATION:2}';
    fs.writeFileSync(badBin, buildSyntheticEmbeddedZipBinary(brokenBundle));

    const badRes = await inspectLanguageServerBundle(badBin);
    assert.equal(badRes.supported, true);
    assert.equal(badRes.ok, false);
    assert.ok(badRes.missingCritical.includes('inline-permission-card'));
    assert.equal(badRes.scopeEnumValid, false);

    const nonZipBin = path.join(tmpDir, 'ls-nozip.exe');
    fs.writeFileSync(nonZipBin, Buffer.from('plain binary without zip'));
    const degRes = await inspectLanguageServerBundle(nonZipBin);
    assert.equal(degRes.ok, true);
    assert.equal(degRes.degraded, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runCompatibilityCheck combines runtime probe and deep static inspection', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-compat-full-'));
  try {
    const resDir = path.join(tmpDir, 'resources');
    const binDir = path.join(resDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(
      path.join(resDir, 'app.asar'),
      buildSyntheticAsar({ name: 'antigravity', productName: 'Antigravity', version: '2.40.0' })
    );
    const binName = process.platform === 'win32' ? 'language_server.exe' : 'language_server';
    fs.writeFileSync(
      path.join(binDir, binName),
      buildSyntheticEmbeddedZipBinary(
        CRITICAL_STATIC_MARKERS.join(' ') + ' PermissionScope={ONCE:1,CONVERSATION:2}'
      )
    );

    const healthyReport = await runCompatibilityCheck({
      installDirs: [tmpDir],
      deep: true,
      probeRuntime: async () => ({
        ok: true,
        hasHostApi: true,
        hasCsrfToken: true,
        hasChatInput: true,
        audioActionRequiredOk: true,
        audioCascadeDoneOk: true,
        trajectoriesRpcOk: true
      })
    });
    assert.equal(healthyReport.healthy, true);
    assert.equal(healthyReport.antigravityVersion, '2.40.0');
    assert.equal(healthyReport.mode, 'deep');

    const brokenReport = await runCompatibilityCheck({
      installDirs: [tmpDir],
      deep: false,
      probeRuntime: async () => ({
        ok: true,
        hasHostApi: true,
        hasCsrfToken: false,
        hasChatInput: false,
        audioActionRequiredOk: true,
        audioCascadeDoneOk: true,
        trajectoriesRpcOk: false
      })
    });
    assert.equal(brokenReport.healthy, false);
    const codes = brokenReport.issues.map((i) => i.code);
    assert.ok(codes.includes('runtime_csrf_missing'));
    assert.ok(codes.includes('runtime_trajectories_rpc_failed'));
    assert.ok(codes.includes('runtime_chat_input_missing'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
