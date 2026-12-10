import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

function startMcpClient(serverPath, dataDir) {
  const child = spawn(process.execPath, [serverPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, AGY_NOTIFY_DATA_DIR: dataDir, AGY_NOTIFY_NO_AUTOSTART: '1' }
  });
  let buf = '';
  const pending = new Map();

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'MCP error'));
        else resolve(msg.result);
      }
    }
  });

  let nextId = 1;
  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }, 5000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        }
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  function notify(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  return { child, request, notify };
}

test('bundled MCP server exposes open_notify_settings, app-only tools, and settings.html UI resource', async () => {
  const bundleServer = path.resolve('dist/plugin/mcp/server.mjs');
  assert.ok(fs.existsSync(bundleServer), 'dist/plugin/mcp/server.mjs must exist (run npm run build first)');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-mcp-'));
  const client = startMcpClient(bundleServer, tmpDir);

  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(path.resolve('dist/plugin/plugin.json'), 'utf8'));
    assert.equal(manifest.version, pkg.version);
    assert.ok(manifest.repository, 'dist/plugin/plugin.json must include repository');
    assert.ok(manifest.homepage, 'dist/plugin/plugin.json must include homepage');
    assert.ok(fs.existsSync(path.resolve('dist/plugin/README.md')), 'dist/plugin/README.md must exist');
    assert.ok(fs.existsSync(path.resolve('dist/plugin/README.en.md')), 'dist/plugin/README.en.md must exist');

    const init = await client.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-harness', version: pkg.version }
    });
    assert.equal(init.serverInfo.name, 'agy-notify');
    assert.equal(init.serverInfo.version, pkg.version);
    client.notify('notifications/initialized', {});

    const toolsRes = await client.request('tools/list', {});
    const openTool = toolsRes.tools.find((t) => t.name === 'open_notify_settings');
    assert.ok(openTool, 'open_notify_settings tool must be registered');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://agy-notify/settings.html');
    assert.equal(openTool._meta?.['com.google.antigravity/ui']?.entrypoints?.length, 2);

    const saveTool = toolsRes.tools.find((t) => t.name === 'agy_notify_save_config');
    assert.deepEqual(saveTool?._meta?.ui?.visibility, ['app']);

    const checkAudioTool = toolsRes.tools.find((t) => t.name === 'agy_notify_check_audio');
    const fixAudioTool = toolsRes.tools.find((t) => t.name === 'agy_notify_fix_audio');
    const checkUpdatesTool = toolsRes.tools.find((t) => t.name === 'agy_notify_check_updates');
    const applyUpdateTool = toolsRes.tools.find((t) => t.name === 'agy_notify_apply_update');
    assert.deepEqual(checkAudioTool?._meta?.ui?.visibility, ['app']);
    assert.deepEqual(fixAudioTool?._meta?.ui?.visibility, ['app']);
    assert.deepEqual(checkUpdatesTool?._meta?.ui?.visibility, ['app']);
    assert.deepEqual(applyUpdateTool?._meta?.ui?.visibility, ['app']);

    const resRead = await client.request('resources/read', { uri: 'ui://agy-notify/settings.html' });
    assert.equal(resRead.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(resRead.contents[0].text.includes('Notify Me'));
    assert.ok(resRead.contents[0].text.includes('audio-check-card'));
    assert.ok(resRead.contents[0].text.includes('update-check-card'));
    assert.ok(resRead.contents[0].text.includes('<details id="sec-advanced"'));
    assert.ok(resRead.contents[0].text.includes('<details id="sec-external"'));
    assert.ok(resRead.contents[0].text.includes('<details id="sec-history"'));
    assert.ok(resRead.contents[0].text.length < 10 * 1024 * 1024);

    const callRes = await client.request('tools/call', {
      name: 'agy_notify_save_config',
      arguments: { config: { language: 'zh-CN', sound: { enabled: true } } }
    });
    assert.equal(callRes.structuredContent.ok, true);
    assert.equal(callRes.structuredContent.config.language, 'zh-CN');

    const stateRes = await client.request('tools/call', {
      name: 'agy_notify_get_state',
      arguments: {}
    });
    assert.ok('audioStatus' in stateRes.structuredContent);
    assert.ok('updateStatus' in stateRes.structuredContent);

    const audioRes = await client.request('tools/call', {
      name: 'agy_notify_check_audio',
      arguments: {}
    });
    assert.equal(audioRes.structuredContent.ok, false);
    assert.equal(audioRes.structuredContent.bridgeOffline, true);
    assert.equal(audioRes.structuredContent.error, 'bridge_timeout_or_offline');
  } finally {
    client.child.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
