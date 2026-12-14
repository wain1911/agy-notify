import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWin32ToastXml, escapeXml } from '../src/notifiers/win32.mjs';
import { createWin32ToastClient } from '../src/notifiers/win32-toast-client.mjs';
import { detectAntigravityInstallation, extractEmbeddedSoundFiles } from '../src/core/compat.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HOST_EXE_PATH = path.resolve(__dirname, '..', 'dist', 'plugin', 'notifiers', 'win32-toast-host.exe');

test('escapeXml escapes special XML characters', () => {
  assert.equal(escapeXml(`A & B <tag> "x" 'y'`), 'A &amp; B &lt;tag&gt; &quot;x&quot; &apos;y&apos;');
});

test('buildWin32ToastXml uses Windows default sound when unmuted and silent="true" when muted', () => {
  const noisy = buildWin32ToastXml({ title: 'Hello', body: 'World & More', silent: false });
  assert.ok(noisy.includes('ms-winsoundevent:Notification.Default'));
  assert.ok(noisy.includes('World &amp; More'));

  const quiet = buildWin32ToastXml({ title: 'Hello', body: 'Muted', silent: true });
  assert.ok(quiet.includes('<audio silent="true"/>'));
  assert.ok(!quiet.includes('Notification.Default'));
});

test('buildWin32ToastXml renders launch, inline reply input, and Allow Once / Reject actions', () => {
  const xml = buildWin32ToastXml({
    title: '需要审批 · Demo',
    body: 'npm run build',
    silent: true,
    launch: 'action=focus&conv=c1&nonce=abc',
    input: {
      id: 'reply',
      placeholder: '输入回复发送给 Agent...',
      sendLabel: '发送',
      sendArguments: 'action=reply&conv=c1&nonce=abc'
    },
    actions: [
      { label: '允许一次', arguments: 'action=approve&decision=allow_once&conv=c1&nonce=abc' },
      { label: '拒绝', arguments: 'action=approve&decision=reject&conv=c1&nonce=abc' }
    ]
  });

  assert.ok(xml.includes('launch="action=focus&amp;conv=c1&amp;nonce=abc"'));
  assert.ok(xml.includes('<input id="reply" type="text" placeHolderContent="输入回复发送给 Agent..."/>'));
  assert.ok(xml.includes('hint-inputId="reply"'));
  assert.ok(xml.includes('content="允许一次"'));
  assert.ok(xml.includes('content="拒绝"'));
  assert.ok(xml.includes('<audio silent="true"/>'));
});

test(
  'win32-toast-host decodes Antigravity MP3s via Media Foundation in dryRun mode and reports fallback reasons',
  { skip: process.platform !== 'win32' || !fs.existsSync(HOST_EXE_PATH) },
  async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-host-audio-'));
    const client = createWin32ToastClient({ exePath: HOST_EXE_PATH });
    try {
      const missingRes = await client.playSound({
        filePath: '',
        category: 'reply_finished',
        dryRun: true
      });
      assert.equal(missingRes.ok, true);
      assert.equal(missingRes.mode, 'synth_wav');
      assert.equal(missingRes.fallbackReason, 'cache_missing');

      const badMp3Path = path.join(tmpDir, 'corrupt.mp3');
      fs.writeFileSync(badMp3Path, Buffer.from('not-a-valid-mp3-file'));
      const corruptRes = await client.playSound({
        filePath: badMp3Path,
        category: 'needs_you',
        dryRun: true
      });
      assert.equal(corruptRes.ok, true);
      assert.equal(corruptRes.mode, 'synth_wav');
      assert.ok(typeof corruptRes.fallbackReason === 'string' && corruptRes.fallbackReason.length > 0);

      const install = detectAntigravityInstallation();
      if (install.languageServerPath) {
        const extracted = await extractEmbeddedSoundFiles(install.languageServerPath);
        if (extracted.supported && Object.keys(extracted.files).length > 0) {
          for (const [name, buf] of Object.entries(extracted.files)) {
            const mp3Path = path.join(tmpDir, name);
            fs.writeFileSync(mp3Path, buf);
            const category = name.includes('ActionRequired') ? 'needs_you' : 'reply_finished';
            const res = await client.playSound({
              filePath: mp3Path,
              category,
              dryRun: true
            });
            assert.equal(res.ok, true, `${name} should decode ok`);
            assert.equal(res.mode, 'cached_mp3', `${name} should decode via Media Foundation`);
            assert.equal(res.sampleRate, 48000);
            assert.equal(res.channels, 2);
            assert.ok(res.pcmBytes > 100000);
            assert.equal(res.fallbackReason, undefined);
          }
        }
      }
    } finally {
      client.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
);
