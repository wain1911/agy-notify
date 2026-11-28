import { execFile } from 'node:child_process';

export function sendLinuxNotification({ title, body, silent = false, autoDismissSeconds = 10 }) {
  return new Promise((resolve) => {
    const args = [];
    if (autoDismissSeconds > 0) {
      args.push('-t', String(Math.round(autoDismissSeconds * 1000)));
    }
    args.push('-a', 'Antigravity', String(title || 'Antigravity'), String(body || ''));
    execFile('notify-send', args, { timeout: 4000 }, (err) => {
      if (!silent) {
        execFile('canberra-gtk-play', ['--id=message-new-instant'], { timeout: 2500 }, () => {});
      }
      resolve({ ok: !err, error: err?.message || '' });
    });
  });
}

export function focusLinuxAntigravityWindow() {
  return new Promise((resolve) => {
    execFile('wmctrl', ['-a', 'Antigravity'], { timeout: 3000 }, (err) => {
      resolve({ ok: !err, error: err?.message || '' });
    });
  });
}
