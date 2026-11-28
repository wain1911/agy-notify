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
