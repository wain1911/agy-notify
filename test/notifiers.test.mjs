import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWin32ToastXml, escapeXml } from '../src/notifiers/win32.mjs';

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
