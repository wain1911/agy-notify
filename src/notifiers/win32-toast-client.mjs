import { spawn } from 'node:child_process';
import fs from 'node:fs';

const WIN_SHELL_AUMID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

/**
 * Persistent IPC client wrapping win32-toast-host.exe so WinRT ToastNotification
 * instances stay alive for inline text reply, Allow Once / Reject buttons, and click-to-focus.
 */
export function createWin32ToastClient({
  exePath,
  aumid = 'Antigravity.NotifyMe',
  fallbackAumid = WIN_SHELL_AUMID,
  onActivated = () => {},
  onEvent = () => {},
  onLog = () => {}
} = {}) {
  let proc = null;
  let stdoutBuf = '';
  let nextId = 1;
  let closing = false;
  const pending = new Map(); // id -> { resolve, timer }

  function settleAll(errMsg) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error: errMsg });
    }
    pending.clear();
  }

  function handleLine(line) {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
      return;
    }
    if (msg.event === 'activated') {
      try {
        const rawArgs = String(msg.arguments || '');
        const params = new URLSearchParams(rawArgs);
        onActivated({
          tag: msg.tag || '',
          params,
          rawArguments: rawArgs,
          userInput: msg.userInput || {}
        });
      } catch (err) {
        onLog('WARN', `Toast activation callback failed: ${err?.message || err}`, {
          code: 'ERR_TOAST_ACTIVATE_CB'
        });
      }
      return;
    }
    if (msg.event === 'activated_error') {
      onLog('ERROR', `Toast host activation error: ${msg.error || 'activated_error'}`, {
        code: 'ERR_TOAST_ACTIVATED_HOST',
        tag: msg.tag || '',
        error: msg.error || ''
      });
      return;
    }
    if (msg.event === 'failed' || msg.event === 'dismissed') {
      if (msg.event === 'failed') {
        onLog('ERROR', `WinRT toast failed: ${msg.error || 'toast_failed'}`, {
          code: 'ERR_TOAST_FAILED',
          errorCode: msg.errorCode || 'ERR_TOAST_FAILED',
          tag: msg.tag || ''
        });
      }
      try {
        onEvent(msg);
      } catch {}
    }
  }

  function ensureProcess() {
    if (closing || !exePath || !fs.existsSync(exePath)) return null;
    if (proc && !proc.killed && proc.exitCode === null) return proc;

    stdoutBuf = '';
    proc = spawn(exePath, [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
      let idx;
      while ((idx = stdoutBuf.indexOf('\n')) !== -1) {
        const line = stdoutBuf.slice(0, idx);
        stdoutBuf = stdoutBuf.slice(idx + 1);
        handleLine(line);
      }
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      const text = String(chunk || '').trim();
      if (text) onLog('WARN', `win32-toast-host stderr: ${text}`);
    });
    proc.on('exit', (code) => {
      proc = null;
      if (!closing && code !== 0) {
        onLog('ERROR', `win32-toast-host exited unexpectedly (code=${code})`, {
          code: 'ERR_TOAST_HOST_EXIT',
          exitCode: code
        });
      }
      settleAll(`toast_host_exited_${code ?? 'null'}`);
    });
    proc.on('error', (err) => {
      proc = null;
      onLog('ERROR', `win32-toast-host error: ${err?.message || err}`, {
        code: 'ERR_TOAST_HOST_SPAWN',
        errCode: err?.code || ''
      });
      settleAll(err?.message || 'toast_host_error');
    });
    return proc;
  }

  function sendCommand(payload, timeoutMs = 4500) {
    const child = ensureProcess();
    if (!child || !child.stdin || child.stdin.destroyed) {
      return Promise.resolve({ ok: false, error: 'toast_host_unavailable' });
    }
    const id = String(nextId++);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ ok: false, error: `toast_host_timeout_${payload.cmd}` });
      }, timeoutMs);
      pending.set(id, { resolve, timer });
      try {
        child.stdin.write(JSON.stringify({ ...payload, id }) + '\n', 'utf8');
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        resolve({ ok: false, error: err?.message || 'toast_host_write_failed' });
      }
    });
  }

  return {
    isAvailable() {
      return Boolean(exePath && fs.existsSync(exePath));
    },
    show({ tag = '', group = 'agy-notify', xml, expireSeconds = 0 } = {}) {
      return sendCommand({
        cmd: 'show',
        tag,
        group,
        aumid,
        fallbackAumid,
        xml,
        expireSeconds
      });
    },
    dismiss({ tags = [], group = 'agy-notify' } = {}) {
      return sendCommand({
        cmd: 'dismiss',
        tags,
        group,
        aumid,
        fallbackAumid
      });
    },
    focus() {
      return sendCommand({ cmd: 'focus' });
    },
    checkAudio() {
      return sendCommand({ cmd: 'check_audio', aumid });
    },
    fixAudio({
      fixNotifications = true,
      unmuteAntigravity = true,
      unmuteSystemSounds = false,
      unmuteMaster = false
    } = {}) {
      return sendCommand({
        cmd: 'fix_audio',
        aumid,
        fixNotifications: Boolean(fixNotifications),
        unmuteAntigravity: Boolean(unmuteAntigravity),
        unmuteSystemSounds: Boolean(unmuteSystemSounds),
        unmuteMaster: Boolean(unmuteMaster)
      });
    },
    playSound({ filePath = '', category = 'reply_finished', dryRun = false } = {}) {
      return sendCommand({
        cmd: 'play_sound',
        filePath: String(filePath || ''),
        category: String(category || 'reply_finished'),
        ...(dryRun ? { dryRun: true } : {})
      });
    },
    close() {
      closing = true;
      settleAll('toast_host_closed');
      if (proc) {
        try {
          proc.stdin?.end();
          proc.kill();
        } catch {}
        proc = null;
      }
    }
  };
}
