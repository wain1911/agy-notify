import { execFile } from 'node:child_process';

function escapeAppleScript(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function sendDarwinNotification({ title, body, silent = false }) {
  return new Promise((resolve) => {
    const safeTitle = escapeAppleScript(title || 'Antigravity');
    const safeBody = escapeAppleScript(body || '');
    const soundPart = silent ? '' : ' sound name "default"';
    const script = `display notification "${safeBody}" with title "${safeTitle}"${soundPart}`;
    execFile('osascript', ['-e', script], { timeout: 5000 }, (err) => {
      resolve({ ok: !err, error: err?.message || '' });
    });
  });
}

export function focusDarwinAntigravityWindow() {
  return new Promise((resolve) => {
    execFile('open', ['-a', 'Antigravity'], { timeout: 4000 }, (err) => {
      resolve({ ok: !err, error: err?.message || '' });
    });
  });
}
