import { execFile, spawnSync } from 'node:child_process';
import { makeSafeToastTag } from '../core/engine.mjs';

const DEFAULT_GROUP = 'agy-notify';
const WIN_SHELL_AUMID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

export function escapeXml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Build Windows WinRT Toast XML using Windows default notification sound
 * (matching Electron Notification's default OS toast sound) or silent mode,
 * with optional launch arguments, inline reply input, and action buttons.
 */
export function buildWin32ToastXml({
  title,
  body,
  silent = false,
  launch = '',
  actions = null,
  input = null
}) {
  const safeTitle = escapeXml(title || 'Antigravity');
  const safeBody = escapeXml(body || '');
  const audioEl = silent
    ? '<audio silent="true"/>'
    : '<audio src="ms-winsoundevent:Notification.Default"/>';

  const openTag = launch ? `<toast launch="${escapeXml(launch)}">` : '<toast>';

  let actionsXml = '';
  const hasInput = Boolean(input && typeof input === 'object');
  const actionList = Array.isArray(actions) ? actions.filter((a) => a && a.label) : [];
  if (hasInput || actionList.length > 0) {
    let inner = '';
    if (hasInput) {
      const inputId = escapeXml(input.id || 'reply');
      const placeholder = escapeXml(input.placeholder || '');
      const sendLabel = escapeXml(input.sendLabel || 'Send');
      const sendArgs = escapeXml(input.sendArguments || '');
      inner += `<input id="${inputId}" type="text" placeHolderContent="${placeholder}"/>`;
      inner += `<action content="${sendLabel}" arguments="${sendArgs}" hint-inputId="${inputId}"/>`;
    }
    for (const act of actionList) {
      inner += `<action content="${escapeXml(act.label)}" arguments="${escapeXml(act.arguments || '')}"/>`;
    }
    actionsXml = `<actions>${inner}</actions>`;
  }

  return (
    openTag +
    `<visual><binding template="ToastGeneric">` +
    `<text>${safeTitle}</text>` +
    (safeBody ? `<text>${safeBody}</text>` : '') +
    `</binding></visual>` +
    actionsXml +
    audioEl +
    `</toast>`
  );
}

function toBase64Utf16(str) {
  return Buffer.from(str, 'utf16le').toString('base64');
}

function runPsEncoded(script, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', toBase64Utf16(script)],
      { windowsHide: true, timeout },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim()
        });
      }
    );
  });
}

function runPsEncodedSync(script, timeout = 3500) {
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', toBase64Utf16(script)],
    { encoding: 'utf8', windowsHide: true, timeout }
  );
  return {
    ok: res.status === 0,
    stdout: String(res.stdout || '').trim(),
    stderr: String(res.stderr || '').trim()
  };
}

/**
 * Resolve an AUMID that Windows Action Center accepts for ToastNotificationManager.
 * Prefers Antigravity's Start Menu shortcut AppUserModelId when registered, falling back
 * to PowerShell's built-in AUMID.
 */
function buildAumidResolverPs() {
  return `
$aumid = '${WIN_SHELL_AUMID}'
try {
  $apps = Get-StartApps | Where-Object { $_.Name -like '*Antigravity*' } | Select-Object -First 1
  if ($apps -and $apps.AppID) { $aumid = $apps.AppID }
} catch {}
`;
}

export async function sendWin32Toast({
  title,
  body,
  silent = false,
  tag = '',
  group = DEFAULT_GROUP,
  autoDismissSeconds = 0
}) {
  const safeTag = tag ? String(tag).slice(0, 16) : makeSafeToastTag(`${Date.now()}:${title}`);
  const safeGroup = String(group || DEFAULT_GROUP).slice(0, 16);
  const xml = buildWin32ToastXml({ title, body, silent });
  const xmlB64 = Buffer.from(xml, 'utf8').toString('base64');
  const expireLine =
    autoDismissSeconds > 0
      ? `$toast.ExpirationTime = [System.DateTimeOffset]::Now.AddSeconds(${Math.max(2, Math.min(300, Math.round(autoDismissSeconds)))})`
      : '';

  const ps = `
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
${buildAumidResolverPs()}
$xmlText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${xmlB64}'))
$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xmlText)
$toast = New-Object Windows.UI.Notifications.ToastNotification $doc
$toast.Tag = '${safeTag.replace(/'/g, '')}'
$toast.Group = '${safeGroup.replace(/'/g, '')}'
${expireLine}
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid)
$notifier.Show($toast)
`;

  const res = await runPsEncoded(ps, 6000);
  if (!res.ok) {
    // Fallback strictly to PowerShell AUMID in case Antigravity AUMID rejects unpackaged call
    const psFallback = ps.replace(buildAumidResolverPs(), `$aumid = '${WIN_SHELL_AUMID}'`);
    return runPsEncoded(psFallback, 6000);
  }
  return res;
}

export async function dismissWin32Toasts(tags = [], group = DEFAULT_GROUP) {
  const safeGroup = String(group || DEFAULT_GROUP).slice(0, 16).replace(/'/g, '');
  const cleanTags = Array.isArray(tags)
    ? tags.map((t) => String(t || '').slice(0, 16).replace(/'/g, '')).filter(Boolean)
    : [];

  const removeBlock =
    cleanTags.length > 0
      ? cleanTags
          .map(
            (t) =>
              `try { [Windows.UI.Notifications.ToastNotificationManager]::History.Remove('${t}', '${safeGroup}', $aumid) } catch {}`
          )
          .join('\n')
      : `try { [Windows.UI.Notifications.ToastNotificationManager]::History.RemoveGroup('${safeGroup}', $aumid) } catch {}`;

  const ps = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
${buildAumidResolverPs()}
${removeBlock}
try { [Windows.UI.Notifications.ToastNotificationManager]::History.RemoveGroup('${safeGroup}', '${WIN_SHELL_AUMID}') } catch {}
`;
  return runPsEncoded(ps, 4500);
}

export function getWin32ForegroundState() {
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class AgyFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@
$h = [AgyFg]::GetForegroundWindow()
if ($h -eq [IntPtr]::Zero) { Write-Output ''; exit 0 }
[uint32]$p = 0
[AgyFg]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
$proc = Get-Process -Id $p -ErrorAction SilentlyContinue
if ($proc) { Write-Output $proc.ProcessName }
`;
  const res = runPsEncodedSync(ps, 3500);
  if (!res.ok) return { isFocused: false, processName: '' };
  const name = res.stdout || '';
  return {
    isFocused: /antigravity/i.test(name),
    processName: name
  };
}

export async function focusWin32AntigravityWindow() {
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class AgyWinFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like '*Antigravity*' -and $_.MainWindowHandle -ne [IntPtr]::Zero }
foreach ($p in $procs) {
  $h = $p.MainWindowHandle
  $fg = [AgyWinFocus]::GetForegroundWindow()
  [uint32]$fgPid = 0
  $fgTid = if ($fg -ne [IntPtr]::Zero) { [AgyWinFocus]::GetWindowThreadProcessId($fg, [ref]$fgPid) } else { [uint32]0 }
  [uint32]$tPid = 0
  $tTid = [AgyWinFocus]::GetWindowThreadProcessId($h, [ref]$tPid)
  $curTid = [AgyWinFocus]::GetCurrentThreadId()
  if ($fgTid -ne 0 -and $fgTid -ne $curTid) { [AgyWinFocus]::AttachThreadInput($curTid, $fgTid, $true) | Out-Null }
  if ($tTid -ne 0 -and $tTid -ne $curTid -and $tTid -ne $fgTid) { [AgyWinFocus]::AttachThreadInput($curTid, $tTid, $true) | Out-Null }
  if ([AgyWinFocus]::IsIconic($h)) { [AgyWinFocus]::ShowWindow($h, 9) | Out-Null } else { [AgyWinFocus]::ShowWindow($h, 5) | Out-Null }
  [AgyWinFocus]::BringWindowToTop($h) | Out-Null
  [AgyWinFocus]::SetForegroundWindow($h) | Out-Null
  if ($tTid -ne 0 -and $tTid -ne $curTid -and $tTid -ne $fgTid) { [AgyWinFocus]::AttachThreadInput($curTid, $tTid, $false) | Out-Null }
  if ($fgTid -ne 0 -and $fgTid -ne $curTid) { [AgyWinFocus]::AttachThreadInput($curTid, $fgTid, $false) | Out-Null }
  break
}
`;
  return runPsEncoded(ps, 4000);
}
