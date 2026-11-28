import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearLogs, readLogs, writeLog } from '../src/shared/logger.mjs';
import { resolveEventLogPath, resolveLogFilePath } from '../src/shared/paths.mjs';

test('writeLog writes structured JSONL and readable daemon.log entries, readLogs returns newest-first, clearLogs clears both', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-log-'));
  try {
    writeLog(
      {
        level: 'info',
        code: 'TOAST_SHOWN',
        component: 'cdp-bridge',
        message: 'Toast displayed',
        details: { tag: 't1', expireSeconds: 10 }
      },
      tmpDir
    );
    writeLog(
      {
        level: 'error',
        code: 'ERR_TOAST_SHOW',
        component: 'win32-toast-host',
        message: 'Failed to display toast',
        details: { errorCode: '0x80070490' }
      },
      tmpDir
    );

    const jsonlPath = resolveEventLogPath(tmpDir);
    const textPath = resolveLogFilePath(tmpDir);
    assert.ok(fs.existsSync(jsonlPath));
    assert.ok(fs.existsSync(textPath));

    const text = fs.readFileSync(textPath, 'utf8');
    assert.ok(text.includes('[INFO] [TOAST_SHOWN] [cdp-bridge] Toast displayed'));
    assert.ok(text.includes('[ERROR] [ERR_TOAST_SHOW] [win32-toast-host] Failed to display toast'));
    assert.ok(text.includes('0x80070490'));

    const all = readLogs(10, tmpDir);
    assert.equal(all.length, 2);
    assert.equal(all[0].code, 'ERR_TOAST_SHOW');
    assert.equal(all[0].details.errorCode, '0x80070490');
    assert.equal(all[1].code, 'TOAST_SHOWN');

    const limited = readLogs(1, tmpDir);
    assert.equal(limited.length, 1);
    assert.equal(limited[0].code, 'ERR_TOAST_SHOW');

    assert.equal(clearLogs(tmpDir), true);
    assert.deepEqual(readLogs(10, tmpDir), []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
