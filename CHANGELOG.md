# Changelog

All notable changes to **agy-notify** are documented in this file.

## [1.0.1] - 2026-11-29

### Added
- **Windows Interactive WinRT Toast Host** (`win32-toast-host.cs` compiled automatically during build via built-in `.NET Framework 4.8` `csc.exe`):
  - Reliable click-to-focus (`AttachThreadInput` + `SetForegroundWindow`) bringing Antigravity to the foreground and jumping to the originating conversation.
  - Inline reply input box (`Send` / `发送`) inserting text into Antigravity's chat composer via CDP `Input.insertText` + `Enter`.
  - Approval quick-action buttons (`Allow Once` / `Reject`) guarded by 5-minute single-use `nonce` tokens (explicitly excluding "Always Allow").
- **Top Interactive Toast Toggle** (`local.interactiveToast`) in the Notify Me UI with bilingual guidance for disabling Antigravity's built-in agent notifications to keep a single popup.
- **Structured Error-Code & Diagnostic Logging** (`events.log.jsonl` + `daemon.log`) capturing WinRT `HRESULT` codes, toast lifecycle events, CDP attachment errors, webhook errors, and hook exceptions.
- **Lazy Daemon Autostart** (`ensureDaemonRunning`) from the MCP server and lifecycle hooks so archive / AGY Market installs upgrade cleanly to `cdp-hybrid` mode.
- **Release Packaging & Bilingual Docs**: `npm run pack:release` (`dist/agy-notify.tar.gz`), complete Chinese [README.md](README.md) and English [README-en.md](README-en.md), and `agy-market.json` marketplace metadata.

### Changed
- Play Antigravity's native built-in MP3 chimes (`/antigravityActionRequired.mp3` and `/antigravityCascadeDone.mp3`) while muting OS toast chimes, and intercept duplicate `window.fetch` chime requests with a 2-second per-sound cooldown.
- Changed default `local.autoDismissSeconds` from `8s` to `10s`.
- Unified version `1.0.1` across `package.json`, `package-lock.json`, `plugin.json`, the MCP server, and the MCP App UI.

### Fixed
- Renderer-to-bridge callback reliability via CDP `Runtime.addBinding` (`__agyNotifyBridgeSend`) and loopback-only CORS/OPTIONS support.
- `position: fixed` approval card detection and Windows in-place plugin directory sync (`syncDirInPlace`) when overwriting an active MCP server folder.

## [1.0.0] - 2026-11-28

### Added
- Initial Antigravity notification plugin with lifecycle hooks (`PreToolUse`, `PostToolUse`, `Stop`), MCP App Settings UI (`open_notify_settings`), quiet policies, title badges, and Discord/Bark/Gotify/Custom Webhook forwarding.
