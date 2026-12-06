# agy-notify (Notify Me)

[English](README-en.md) | [简体中文](README.md)

> Adapted from [chromoany/dsh-notify-me](https://github.com/chromoany/dsh-notify-me) for **Google Antigravity**.

A smart notification plugin for **Antigravity** featuring approval, plan review, question, reply-completion, and error alerts, native built-in notification chimes, and external forwarding via Discord, Bark, Gotify, or Custom Webhooks.

---

## Purpose & Typical Use Cases

1. **Progress Alerts for Background Long Tasks & Parallel Conversations**  
   Run builds, tests, refactors, or multiple concurrent chats in Antigravity while switching freely to your editor, browser, or other apps. Whenever an agent requests **tool/command approval**, waits for **Artifact plan review**, **asks a question**, **finishes a reply**, or **stops with an error/limit**, the plugin alerts you right away—so you no longer have to worry about Antigravity missing notifications.
2. **Zero-Switch Desktop Interaction (Windows Interactive Toasts)**  
   - **Click the toast body**: Forces Antigravity to the foreground and navigates directly to the originating conversation.  
   - **Inline reply box**: Type a follow-up directly in the Windows notification and click **Send** to submit it to the agent without switching windows.  
   - **Quick approval buttons**: Approval alerts include **Allow Once** and **Reject** actions (protected by 5-minute single-use `nonce` tokens, and strictly excluding "Always Allow" to prevent accidental permanent grants).
3. **Anti-Disturb & Privacy Controls**  
   Defaults to **Always Notify**, and can be switched to **Mute Active Chat Only** or **Background Window Only** so the conversation you are already watching stays quiet. Pending alerts auto-dismiss after **10 seconds** (default) and/or immediately when you return focus to Antigravity. Local and external privacy toggles let you hide command/reply details when screen-sharing or forwarding to shared channels.
4. **Away-from-Desk Mobile & Team Forwarding**  
   Forward critical notifications to **Discord**, **Bark (iOS)**, **Gotify**, or any custom `POST JSON Webhook`.
5. **Non-Invasive Security Boundaries**  
   Never modifies `app.asar`, never injects elements into the Antigravity titlebar DOM (staying compatible with UI themes/extensions such as Chuanban and ContextViewer), and never intercepts `run_command` in `PreToolUse` (never bypasses Antigravity's official command approval).

---

## Key Features

- **Covered Events**:
  - `needs_you`: Live approval prompt cards (via CDP DOM observer, **including Antigravity 2.38.0+ inline permission cards and the main chat permission dock**, with English and Chinese labels), Artifact plan reviews (`PostToolUse` `RequestFeedback`), and agent questions (`PreToolUse` `ask_question`).
  - **Background conversation approvals**: polls `waitingSteps` across all conversations so approvals in chats that are not currently open still alert you.
  - `reply_finished`: Turn completion (`Stop` hook with tail snippet extraction; automatically ignores `USER_CANCELED`).
  - `error`: Interruptions such as `ERROR`, `MAX_INVOCATIONS`, `MAX_FORCED_INVOCATIONS`, and `MAX_TOKEN_BUDGET_EXCEEDED`.
  - Toast titles show the real conversation name (enriched via CDP `GetConversation`, falling back to the sidebar label) and subagent conversations are detected, so nested subagent steps can be filtered with `events.ignoreSubagents` (enabled by default).
- **Native Antigravity Sound & Duplicate Suppression**:
  - Fetches and caches Antigravity's same-origin MP3 assets (`/antigravityActionRequired.mp3` and `/antigravityCascadeDone.mp3`) via CDP while keeping the OS toast muted (`<audio silent="true"/>`), avoiding the generic Windows chime.
  - Intercepts Antigravity's redundant `window.fetch` calls for those two alert MP3s (without affecting `/voices/` or other requests) and enforces a 2-second per-sound cooldown so chimes never double-play.
- **Audio & Notification Self-Check + Independent Audio Track**:
  - On Windows startup and install, `win32-toast-host.exe` automatically ensures Windows `ToastEnabled` and Antigravity's `SoundEnabled` notification registry keys are enabled—no manual `Win + I` tweaking required.
  - If Windows "System Sounds" is muted in the Volume Mixer (common for audio producers), `agy-notify` respects that preference without forcing System Sounds back on, and plays cached native chimes (or a gentle synthesized fallback chime) over an independent audio track.
- **Quiet Policies, Auto-Dismiss & Title Badges**:
  - Defaults to `always` (**Always Notify, including when Antigravity is open**, firing both sound and desktop notifications for requests and replies); you can also switch anytime in the panel to `mute_active_conversation` (Mute Active Chat Only) or `background_only` (Background Window Only).
  - Auto-dismiss modes: `both` (timed + dismiss on focus, default `10s`), `on_focus`, `timed`.
  - Window title prefixes (`Needs you · ` / `Done · ` / `Error · `, or localized Chinese equivalents) automatically clear on focus.
- **Compact Collapsible Settings Panel**:
  - Native MCP App (`open_notify_settings`) accessible as **Notify Me** in the left sidebar and side-pane `+` menu, featuring a top Audio Self-Check status bar, focused everyday controls, and default-collapsed drawers for advanced options, webhooks, and recent history.

---

## Interactive Toast Mode & Single-Popup Setup (Important)

At the very top of the **Notify Me** panel is the **Interactive Desktop Toast** master toggle (`local.interactiveToast`, enabled by default):

- **Enabled (default)**: `agy-notify` renders full interactive Windows WinRT toasts with click-to-focus, an inline reply input box, and Allow Once / Reject buttons.  
  > **Important**: Because Electron freezes `window.nativeNotifications`, external plugins cannot suppress Antigravity's built-in popups via code. To avoid seeing two popups, manually turn off **Enable notifications for agent** in Antigravity **Settings → Notifications**.
- **Disabled**: No Antigravity client setting change is required. The daemon falls back to `builtin_deferred` mode for background/non-active alerts—reusing Antigravity's built-in popup while still playing a single native chime, updating the window title badge, and dispatching external webhooks.

---

## Architecture & Safety Boundaries

`agy-notify` uses a three-layer hybrid architecture that works out of the box and upgrades automatically when Antigravity exposes CDP:

1. **Native Plugin Layer (`plugin.json` + `hooks.json` + MCP App UI)**
   - `hooks/dispatch.mjs` handles `PreToolUse` (`ask_question` only), `PostToolUse` (`write_file|edit_file` with `RequestFeedback: true`), and `Stop`, delivering events with asynchronous acknowledgement and failing open so agent execution is never blocked.
   - `mcp/server.mjs` serves `open_notify_settings`, internal app-only state/test tools, and the single-file bundled `ui/settings.html`.
2. **Silent Desktop CDP Bridge Daemon (`daemon/cdp-bridge.mjs` + `daemon/renderer-probe.js`)**
   - Listens on an ephemeral loopback HTTP port (`127.0.0.1`, persisted in `bridge.json` with `x-agy-notify-token` auth and loopback-only CORS).
   - Communicates via CDP `Runtime.addBinding` (`__agyNotifyBridgeSend`) to track window focus, active conversation ID, live approval card transitions, inline input focus/text insertion, and duplicate sound suppression.
3. **Windows Native WinRT Toast Host (`notifiers/win32-toast-host.cs` → `win32-toast-host.exe`)**
   - Compiled during `npm run build` using Windows' built-in `.NET Framework 4.8` `csc.exe` with zero external SDK dependencies.
   - Keeps `ToastNotification` objects alive over a persistent JSON-lines stdio IPC channel, captures `Activated` / `Dismissed` / `Failed` events, and uses `AttachThreadInput` + `SetForegroundWindow` on activation to reliably bring Antigravity to the foreground.
   - Sends toasts under its own **`Antigravity Notify Me`** identity (AUMID `Antigravity.NotifyMe`) with an auto-registered Start Menu shortcut and COM activator, so click / reply / approve still work after a toast moves into Action Center (all cleaned up on uninstall).
   - Falls back gracefully to standard OS notifications (WinRT Toast on Windows, `osascript` on macOS, `notify-send` on Linux) when CDP is unavailable.

---

## Platform Support & Prerequisites

- **Runtime**: **Node.js >= 22.0.0**
- **Antigravity**: supports the **2.38.0+** permission UI while remaining compatible with legacy button-based approval cards.
- **Windows 10 / 11 (Full Support)**:
  - Building `win32-toast-host.exe` uses built-in `.NET Framework 4.8` (`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` and system `WinMetadata`—no Visual Studio or extra SDK required).
  - `install.mjs` registers and starts the `AgyNotifyCdpBridge` logon Scheduled Task (falling back to `HKCU\...\Run` if needed).
- **macOS / Linux (Code-Level Support)**:
  - Supports lifecycle hooks, standard OS notifications (`osascript` / `notify-send`), autostart services (`launchd` / `systemd --user`), and all external webhooks; interactive toast buttons and inline reply inputs are Windows-specific.
- **Marketplace Metadata**: Includes `agy-market.json` for AGY Market discovery and distribution.

---

## One-Click Install (Recommended) & Common Commands

### Option 1: Remote One-Line Installer (No `git clone` or local build needed)

- **Windows (PowerShell)**:

```powershell
irm https://raw.githubusercontent.com/wain1911/agy-notify/main/scripts/install-online.ps1 | iex
```

- **macOS / Linux**:

```bash
curl -fsSL https://raw.githubusercontent.com/wain1911/agy-notify/main/scripts/install-online.sh | bash
```

> If Node.js >= 22 is missing, the installer interactively offers to install it via `winget` / `brew`; otherwise it installs non-interactively, configures autostart, runs the audio self-check, and sends a test toast.

### Option 2: Double-Click Installer (Windows Repo)

Double-click **[install.bat](install.bat)** in the repository root to auto-check Node.js, build, install, run the audio self-check, and send a test toast; double-click **[uninstall.bat](uninstall.bat)** to uninstall.

Optional command-line flags:

```bat
install.bat --rebuild     :: force npm install + rebuild (after pulling new sources)
install.bat --no-pause    :: do not pause at the end (scripts / CI)
uninstall.bat --no-pause
```

### Option 3: Developer Commands

```bash
npm install
npm run build
npm run install:local
npm run verify
```

- **Send an interactive local test toast right away**:

```bash
node scripts/verify.mjs --test-toast
```

- **Uninstall** (pass `--purge-data` to also remove `~/.gemini/antigravity/agy-notify`):

```bash
npm run uninstall:local
# Or remove runtime data as well:
node scripts/uninstall.mjs --purge-data
```

---

## Runtime Data, Structured Logs & Error Codes

Runtime files are stored under `~/.gemini/antigravity/agy-notify/` (override via `AGY_NOTIFY_DATA_DIR`):

| File | Purpose |
| :--- | :--- |
| `config.json` | Persisted settings (`local.autoDismissSeconds: 10`, `local.interactiveToast: true`, etc.) |
| `bridge.json` | Active daemon loopback port, PID, and bearer token |
| `history.jsonl` | Recent dispatched notifications shown in the Settings UI |
| `events.log.jsonl` | **Structured JSONL diagnostic & error log** (auto-rotates at 512 KB) |
| `daemon.log` | **Human-readable text log** mirrored in sync with `events.log.jsonl` |

### Key Event & Error Codes

| Code | Level | Meaning & Troubleshooting |
| :--- | :--- | :--- |
| `DAEMON` / `CDP_ATTACHED` | `INFO` | Daemon listening status and successful attachment to an Antigravity renderer target |
| `TOAST_SHOWN` / `TOAST_ACTIVATED` / `TOAST_DISMISSED` | `INFO` | WinRT toast display, activation (focus/reply/approve), and dismissal reason |
| `APPROVE_CLICKED` / `REPLY_SENT` | `INFO` | CDP click on an approval card button or inline reply submitted to chat input |
| `ERR_TOAST_SHOW` / `ERR_TOAST_FAILED` | `ERROR` | WinRT toast display or activation failure with hexadecimal `HRESULT` (e.g. `0x80070490`) |
| `ERR_TOAST_HOST_EXIT` / `ERR_TOAST_HOST_SPAWN` | `ERROR` | `win32-toast-host.exe` exited unexpectedly or failed to spawn |
| `ERR_TOAST_ACTIVATED_HOST` | `ERROR` | The toast host failed to handle an activation (COM activator / argument parsing) |
| `ERR_APPROVE_NONCE` / `ERR_REPLY_NONCE` | `WARN` | Single-use action `nonce` expired (> 5 minutes) or already consumed |
| `ERR_APPROVE_BTN_NOT_FOUND` / `ERR_REPLY_INPUT_NOT_FOUND` | `ERROR` | Matching approval button or chat input element not found in the active renderer |
| `ERR_CDP_ATTACH` / `ERR_HOOK_DISPATCH` | `WARN`/`ERROR` | CDP attachment failure or hook dispatcher exception (hooks still fail open) |
| `ERR_EXTERNAL_SEND` / `ERR_OS_NOTIFY` | `ERROR` | External webhook failure (with HTTP status) or OS fallback notification failure |

---

## External Webhook Payload

Supported channels: **Discord Webhook**, **Bark** (`serverUrl/push`), **Gotify** (`serverUrl/message?token=...`), and **Custom POST JSON Webhook** (with optional custom auth header).

Payload sent to custom `POST` JSON webhooks:

```json
{
  "source": "agy-notify",
  "event": "needs_you",
  "subtype": "approval",
  "title": "Approval needed · Auth refactor",
  "body": "A tool or command is waiting for your approval.",
  "sessionId": "4e7581b6-...",
  "conversationTitle": "Auth refactor",
  "time": "2026-11-28T07:30:00.000Z"
}
```

---

## Development & Tests

```bash
npm run build
npm test
```

The test suite (`node --test test/*.test.mjs`) includes **38 unit tests** covering config normalization and atomic persistence, quiet policy evaluation, external webhook dispatching, hook payload mapping and CLI fail-open behavior, reply snippet extraction, MCP App server/UI bundling, WinRT XML generation, renderer probe DOM matching (including Antigravity 2.38.0+ permission cards / dock and background approval polling) & sound dedupe, and interactive bridge approval/reply flows with conversation title enrichment.

See [CHANGELOG.md](CHANGELOG.md) for release history.

---

## License & Credits

- **License**: MIT — see [LICENSE](LICENSE)
- **Credits**: Inspired by and adapted from [chromoany/dsh-notify-me](https://github.com/chromoany/dsh-notify-me).
