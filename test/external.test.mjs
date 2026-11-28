import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { normalizeConfig } from '../src/shared/config.mjs';
import { dispatchExternalNotifications, testExternalChannels } from '../src/core/external.mjs';

test('dispatchExternalNotifications sends Discord, Bark, Gotify, and Custom Webhook payloads', async () => {
  const received = [];
  const srv = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    received.push({
      url: req.url,
      headers: req.headers,
      body: JSON.parse(raw)
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const cfg = normalizeConfig({
      external: {
        enabled: true,
        discord: { enabled: true, webhookUrl: `${base}/discord` },
        bark: { enabled: true, serverUrl: `${base}/bark`, deviceKey: 'dev123', group: 'AGY' },
        gotify: { enabled: true, serverUrl: `${base}/gotify`, token: 'gtok', priority: 7 },
        webhook: {
          enabled: true,
          url: `${base}/custom`,
          secretHeader: 'X-Secret',
          secretValue: 'topsecret'
        }
      }
    });

    const results = await dispatchExternalNotifications(
      cfg,
      { externalTitle: 'Approval Needed', externalBody: 'Run npm test' },
      { category: 'needs_you', subtype: 'approval', conversationId: 'conv-99', conversationTitle: 'Repo', timestamp: 1700000000000 }
    );

    assert.equal(results.length, 4);
    assert.ok(results.every((r) => r.ok && r.status === 200));

    const byUrl = Object.fromEntries(received.map((r) => [r.url, r]));
    assert.equal(byUrl['/discord'].body.embeds[0].title, 'Approval Needed');
    assert.equal(byUrl['/bark/push'].body.device_key, 'dev123');
    assert.equal(byUrl['/gotify/message?token=gtok'].body.priority, 7);
    assert.equal(byUrl['/custom'].headers['x-secret'], 'topsecret');
    assert.equal(byUrl['/custom'].body.source, 'agy-notify');
    assert.equal(byUrl['/custom'].body.sessionId, 'conv-99');

    const emptyTest = await testExternalChannels(normalizeConfig({}), 'en');
    assert.equal(emptyTest.ok, false);
    assert.match(emptyTest.message, /No external channel/i);
  } finally {
    srv.close();
  }
});
