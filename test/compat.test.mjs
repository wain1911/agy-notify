import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  CRITICAL_STATIC_MARKERS,
  EMBEDDED_SOUND_FILES,
  detectAntigravityInstallation,
  extractEmbeddedSoundFiles,
  inspectLanguageServerBundle,
  readMacInfoPlistVersion,
  readPeExecutableVersion,
  readPlainJsonVersion,
  runCompatibilityCheck
} from '../src/core/compat.mjs';

function buildSyntheticPeWithVersion(major, minor, patch, build = 0) {
  const peOff = 0x80;
  const optHeaderSize = 224;
  const secOff = peOff + 24 + optHeaderSize;
  const rsrcRawPtr = 0x400;

  const vsFixed = Buffer.alloc(52);
  vsFixed.writeUInt32LE(0xfeef04bd, 0); // dwSignature
  vsFixed.writeUInt32LE(0x00010000, 4); // dwStrucVersion
  vsFixed.writeUInt32LE(((major & 0xffff) << 16) | (minor & 0xffff), 8); // dwFileVersionMS
  vsFixed.writeUInt32LE(((patch & 0xffff) << 16) | (build & 0xffff), 12); // dwFileVersionLS
  vsFixed.writeUInt32LE(((major & 0xffff) << 16) | (minor & 0xffff), 16); // dwProductVersionMS
  vsFixed.writeUInt32LE(((patch & 0xffff) << 16) | (build & 0xffff), 20); // dwProductVersionLS

  const rsrcPadding = Buffer.from('PADDING_BEFORE_VS_VERSION_INFO');
  const rsrcData = Buffer.concat([rsrcPadding, vsFixed]);

  const buf = Buffer.alloc(rsrcRawPtr + rsrcData.length);
  buf.writeUInt16LE(0x5a4d, 0); // MZ
  buf.writeUInt32LE(peOff, 0x3c); // e_lfanew
  buf.writeUInt32LE(0x00004550, peOff); // PE\0\0
  buf.writeUInt16LE(1, peOff + 6); // NumberOfSections
  buf.writeUInt16LE(optHeaderSize, peOff + 20); // SizeOfOptionalHeader

  buf.write('.rsrc', secOff, 'ascii');
  buf.writeUInt32LE(rsrcData.length, secOff + 16); // SizeOfRawData
  buf.writeUInt32LE(rsrcRawPtr, secOff + 20); // PointerToRawData

  rsrcData.copy(buf, rsrcRawPtr);
  return buf;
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

function buildMultiEntryEmbeddedZipBinary(entriesMap) {
  const prefixPad = Buffer.from('ELF_OR_PE_PREFIX_BYTES');
  const localParts = [];
  const cdParts = [];
  let offsetInZip = 0;
  const entries = Object.entries(entriesMap);

  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(8, 10);
    cdHeader.writeUInt32LE(compBuf.length, 20);
    cdHeader.writeUInt32LE(rawBuf.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offsetInZip, 42);

    localParts.push(localHeader, nameBuf, compBuf);
    cdParts.push(cdHeader, nameBuf);
    offsetInZip += localHeader.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offsetInZip, 16);

  return Buffer.concat([prefixPad, ...localParts, cdBuf, eocd]);
}

test('readPeExecutableVersion and detectAntigravityInstallation parse synthetic PE executable', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-compat-pe-'));
  try {
    const resDir = path.join(tmpDir, 'resources');
    const binDir = path.join(resDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const exePath = path.join(tmpDir, 'Antigravity.exe');
    fs.writeFileSync(exePath, buildSyntheticPeWithVersion(2, 39, 0, 0));
    const binName = process.platform === 'win32' ? 'language_server.exe' : 'language_server';
    const lsPath = path.join(binDir, binName);
    fs.writeFileSync(lsPath, Buffer.from('stub'));

    const pkg = readPeExecutableVersion(exePath);
    assert.deepEqual(pkg, { name: 'antigravity', productName: 'Antigravity', version: '2.39.0' });

    const detected = detectAntigravityInstallation({ installDirs: [tmpDir] });
    assert.equal(detected.found, true);
    assert.equal(detected.version, '2.39.0');
    assert.equal(detected.executablePath, exePath);
    assert.equal(detected.languageServerPath, lsPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('readMacInfoPlistVersion and readPlainJsonVersion detect non-PE installations', () => {
  const tmpMac = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-compat-plist-'));
  const tmpLinux = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-compat-json-'));
  try {
    const plistPath = path.join(tmpMac, 'Info.plist');
    fs.writeFileSync(
      plistPath,
      '<?xml version="1.0"?><plist><dict><key>CFBundleDisplayName</key><string>Antigravity</string><key>CFBundleShortVersionString</key><string>2.41.2</string></dict></plist>',
      'utf8'
    );
    const macMeta = readMacInfoPlistVersion(plistPath);
    assert.deepEqual(macMeta, { name: 'antigravity', productName: 'Antigravity', version: '2.41.2' });
    const macDetected = detectAntigravityInstallation({ installDirs: [tmpMac] });
    assert.equal(macDetected.found, true);
    assert.equal(macDetected.version, '2.41.2');

    const appDir = path.join(tmpLinux, 'resources', 'app');
    fs.mkdirSync(appDir, { recursive: true });
    const pkgPath = path.join(appDir, 'package.json');
    fs.writeFileSync(pkgPath, JSON.stringify({ name: 'antigravity', productName: 'Antigravity', version: '2.42.0' }));
    const jsonMeta = readPlainJsonVersion(pkgPath);
    assert.deepEqual(jsonMeta, { name: 'antigravity', productName: 'Antigravity', version: '2.42.0' });
    const linuxDetected = detectAntigravityInstallation({ installDirs: [tmpLinux] });
    assert.equal(linuxDetected.found, true);
    assert.equal(linuxDetected.version, '2.42.0');
  } finally {
    fs.rmSync(tmpMac, { recursive: true, force: true });
    fs.rmSync(tmpLinux, { recursive: true, force: true });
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

    const legacyBin = path.join(tmpDir, 'ls-legacy.exe');
    const legacyBundle =
      CRITICAL_STATIC_MARKERS.filter((m) => m !== 'agent-input-box').join(' ') +
      ' Message input PermissionScope={ONCE:1,CONVERSATION:2}';
    fs.writeFileSync(legacyBin, buildSyntheticEmbeddedZipBinary(legacyBundle));
    const legacyRes = await inspectLanguageServerBundle(legacyBin);
    assert.equal(legacyRes.ok, true);
    assert.deepEqual(legacyRes.missingCritical, []);

    const lexicalOnlyBin = path.join(tmpDir, 'ls-lexical.exe');
    const lexicalBundle =
      CRITICAL_STATIC_MARKERS.filter((m) => m !== 'agent-input-box').join(' ') +
      ' data-lexical-editor PermissionScope={ONCE:1,CONVERSATION:2}';
    fs.writeFileSync(lexicalOnlyBin, buildSyntheticEmbeddedZipBinary(lexicalBundle));
    const lexicalRes = await inspectLanguageServerBundle(lexicalOnlyBin);
    assert.equal(lexicalRes.ok, true);
    assert.deepEqual(lexicalRes.missingCritical, []);

    const missingComposerBin = path.join(tmpDir, 'ls-nocomposer.exe');
    const noComposerBundle =
      CRITICAL_STATIC_MARKERS.filter((m) => m !== 'agent-input-box').join(' ') +
      ' PermissionScope={ONCE:1,CONVERSATION:2}';
    fs.writeFileSync(missingComposerBin, buildSyntheticEmbeddedZipBinary(noComposerBundle));
    const noComposerRes = await inspectLanguageServerBundle(missingComposerBin);
    assert.equal(noComposerRes.ok, false);
    assert.deepEqual(noComposerRes.missingCritical, ['agent-input-box']);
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
      path.join(tmpDir, 'Antigravity.exe'),
      buildSyntheticPeWithVersion(2, 40, 0, 0)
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

    const runtimeFallbackReport = await runCompatibilityCheck({
      installDirs: [path.join(tmpDir, 'missing-dir')],
      deep: false,
      probeRuntime: async () => ({
        ok: true,
        hasHostApi: true,
        hasCsrfToken: true,
        hasChatInput: true,
        audioActionRequiredOk: true,
        audioCascadeDoneOk: true,
        trajectoriesRpcOk: true,
        antigravityVersion: '2.40.1'
      })
    });
    assert.equal(runtimeFallbackReport.healthy, true);
    assert.equal(runtimeFallbackReport.antigravityVersion, '2.40.1');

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

test('extractEmbeddedSoundFiles extracts MP3 entries, enforces maxBytes, and degrades cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-compat-sounds-'));
  try {
    const binPath = path.join(tmpDir, 'language_server.exe');
    const actionBuf = Buffer.from('ID3-action-required-mp3-payload');
    const doneBuf = Buffer.from('ID3-cascade-done-mp3-payload-longer');
    fs.writeFileSync(
      binPath,
      buildMultiEntryEmbeddedZipBinary({
        'main.js': 'console.log("ok");',
        'antigravityActionRequired.mp3': actionBuf,
        'antigravityCascadeDone.mp3': doneBuf
      })
    );

    const okRes = await extractEmbeddedSoundFiles(binPath);
    assert.equal(okRes.supported, true);
    assert.deepEqual(Object.keys(okRes.files).sort(), [...EMBEDDED_SOUND_FILES].sort());
    assert.ok(okRes.files['antigravityActionRequired.mp3'].equals(actionBuf));
    assert.ok(okRes.files['antigravityCascadeDone.mp3'].equals(doneBuf));

    const cappedRes = await extractEmbeddedSoundFiles(binPath, { maxBytes: actionBuf.length });
    assert.equal(cappedRes.supported, true);
    assert.ok(cappedRes.files['antigravityActionRequired.mp3']);
    assert.equal(cappedRes.files['antigravityCascadeDone.mp3'], undefined);

    const missingRes = await extractEmbeddedSoundFiles(path.join(tmpDir, 'missing.exe'));
    assert.equal(missingRes.supported, false);
    assert.deepEqual(missingRes.files, {});
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
