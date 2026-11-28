import {
  dismissWin32Toasts,
  focusWin32AntigravityWindow,
  getWin32ForegroundState,
  sendWin32Toast
} from './win32.mjs';
import { focusDarwinAntigravityWindow, sendDarwinNotification } from './darwin.mjs';
import { focusLinuxAntigravityWindow, sendLinuxNotification } from './linux.mjs';

export async function sendOsNotification(options) {
  if (process.platform === 'win32') {
    return sendWin32Toast(options);
  }
  if (process.platform === 'darwin') {
    return sendDarwinNotification(options);
  }
  return sendLinuxNotification(options);
}

export async function dismissOsNotifications(tags = []) {
  if (process.platform === 'win32') {
    return dismissWin32Toasts(tags);
  }
  return { ok: true };
}

export function getOsForegroundState() {
  if (process.platform === 'win32') {
    return getWin32ForegroundState();
  }
  return { isFocused: false, processName: '' };
}

export async function focusOsAntigravityWindow() {
  if (process.platform === 'win32') {
    return focusWin32AntigravityWindow();
  }
  if (process.platform === 'darwin') {
    return focusDarwinAntigravityWindow();
  }
  return focusLinuxAntigravityWindow();
}
