# Changelog / 更新日志

本文档记录 **agy-notify** 的所有重要版本更新。  
All notable changes to **agy-notify** are documented in this file.

---

## [1.0.2] - 2026-12-01

### 中文更新说明

#### 新增与优化
- **反重力页面打开（前台）时同样发出提示音与通知**（默认策略调整为 `quietPolicy: "always"` + 配置 `v1 → v2` 自动迁移）：
  - 即使 Antigravity 窗口正在前台打开，遇到工具/命令审批、方案确认、向用户提问以及智能体给出答复时，均会实时响起提示音并弹出桌面通知。
  - 老用户旧版 `config.json` 若仍为默认 `mute_active_conversation`，升级后会自动一次性迁移为 `always`（后续用户主动修改的策略将永久保留）。
  - 新增前台通知焦点抖动保护（防止刚弹出即被焦点事件误清）及非交互模式下的 Windows 前台 WinRT 通知兜底。
- **Windows 声音与通知环境自检（无需手动设置）+ 独立音轨兜底**：
  - 在 `win32-toast-host.exe` 内新增 WASAPI 音量合成器与 `HKCU` 注册表自检（`check_audio` / `GET /audio-check`）及安全自动修复（`fix_audio` / `POST /audio-fix`），启动与安装时自动开启 Windows 全局通知及 Antigravity 的「允许通知播放声音」开关，彻底免去手动进 `Win + I` 调整。
  - 新增独立应用音轨播放兜底（`play_sound`），优先播放缓存的 Antigravity 原生 MP3（无缓存时自动合成柔和双音提示音）并保持 Toast 自身静音防双响——即使编曲用户在 Windows 音量合成器静音了「系统声音」，提示音依然正常清晰，且不强行取消你的系统声音静音。
- **精简可折叠设置面板**：
  - 顶部新增「声音与通知环境自检」状态条，支持实时状态展示、「重新检测」与「一键修复 / 解除静音」，并能自动识别未重载的旧版 MCP 进程。
  - 首屏聚焦高频核心设置（交互式通知总开关、核心提醒事件、本地通知/提示音/提醒时机与本地测试按钮）；进阶本地与隐私设置、外部 Webhook 转发（子通道按开关折叠）及最近通知记录均默认折叠，点击展开并记忆状态。
- **一键安装与卸载功能**：
  - 新增远程一行在线安装脚本：[scripts/install-online.ps1](scripts/install-online.ps1)（Windows PowerShell）与 [scripts/install-online.sh](scripts/install-online.sh)（macOS / Linux），无需 `git clone` 和本地编译，支持缺少 Node.js >= 22 时交互确认通过 `winget` / `brew` 自动安装。
  - 新增 Windows 根目录双击脚本 [install.bat](install.bat) 与 [uninstall.bat](uninstall.bat)，安装后自动执行健康与声音自检。

### English

#### Added & Changed
- **Foreground Alerts by Default (`quietPolicy: "always"`, Config v1 → v2 Migration)**: Alerts and chimes now fire for approval/question/plan-review requests and agent replies even when the Antigravity window is open in the foreground, with automatic one-time migration from v1 default `mute_active_conversation` → `always`, foreground toast focus-jitter protection, and non-interactive WinRT foreground toast fallback.
- **Windows Audio & Notification Self-Check + Independent Audio Track**:
  - Added WASAPI volume mixer + `HKCU` notification registry inspection (`check_audio` / `GET /audio-check`) and safe auto-fix (`fix_audio` / `POST /audio-fix`) in `win32-toast-host.exe` to automatically ensure Windows & Antigravity notification sound settings are enabled without manual `Win+I` setup.
  - Added independent audio track playback (`play_sound`) using cached native Antigravity MP3s (or synthesized dual-tone WAV chime) so notifications still sound cleanly even when Windows "System Sounds" is muted (preserving music producers' System Sounds mute preference unless explicitly unmuted in the UI).
- **Compact Collapsible Settings UI**: Moved secondary local/privacy toggles, external webhooks, and notification history into default-collapsed drawers with summary badges and `localStorage` persistence, and added an inline Audio & Notification Self-Check status banner with Re-check & One-Click Fix buttons (plus stale MCP process detection).
- **One-Click Installers**: Added remote one-line installers ([scripts/install-online.ps1](scripts/install-online.ps1) and [scripts/install-online.sh](scripts/install-online.sh)) with interactive `winget`/`brew` Node.js >= 22 setup, plus double-clickable Windows [install.bat](install.bat) and [uninstall.bat](uninstall.bat).

---

## [1.0.1] - 2026-11-29

### 中文更新说明

#### 新增
- **Windows 交互式 WinRT Toast 宿主**（构建时通过系统自带 `.NET Framework 4.8` `csc.exe` 自动编译 `win32-toast-host.cs`）：
  - 点击通知本体可靠拉起 Antigravity 窗口到前台（`AttachThreadInput` + `SetForegroundWindow`）并跳转至对应会话。
  - 通知内置回复输入框与「发送」按钮，通过 CDP `Input.insertText` + `Enter` 直接回复智能体。
  - 审批类通知提供「允许一次 / 拒绝」快捷按钮，受 5 分钟一次性 `nonce` 保护且严格排除「总是允许」。
- **顶部交互式通知总开关**（`local.interactiveToast`），附双语单弹窗配置提示。
- **结构化错误码与诊断日志**（`events.log.jsonl` + `daemon.log`），记录 WinRT `HRESULT`、弹窗生命周期、CDP 挂载、Webhook 及 Hook 异常。
- **守护进程懒启动**（`ensureDaemonRunning`），适配压缩包与 AGY Market 安装自动升级 `cdp-hybrid` 模式。
- **Release 打包与双语文档**：新增 `npm run pack:release`（`dist/agy-notify.tar.gz`）、完善 [README.md](README.md) 与 [README-en.md](README-en.md) 及 `agy-market.json`。

#### 变更与修复
- 优先播放 Antigravity 原生内置提示音 MP3（`/antigravityActionRequired.mp3` 与 `/antigravityCascadeDone.mp3`）并将系统 Toast 静音，拦截重复 `window.fetch` 请求并加入 2 秒同音效冷却。
- 默认 `local.autoDismissSeconds` 由 `8s` 调整为 `10s`，统一各处版本号为 `1.0.1`。
- 修复通过 CDP `Runtime.addBinding` 回传回调的可靠性、`position: fixed` 审批卡片检测以及 Windows 覆盖安装运行中 MCP 目录的同步逻辑。

### English

#### Added
- **Windows Interactive WinRT Toast Host** (`win32-toast-host.cs` compiled automatically during build via built-in `.NET Framework 4.8` `csc.exe`):
  - Reliable click-to-focus (`AttachThreadInput` + `SetForegroundWindow`) bringing Antigravity to the foreground and jumping to the originating conversation.
  - Inline reply input box (`Send` / `发送`) inserting text into Antigravity's chat composer via CDP `Input.insertText` + `Enter`.
  - Approval quick-action buttons (`Allow Once` / `Reject`) guarded by 5-minute single-use `nonce` tokens (explicitly excluding "Always Allow").
- **Top Interactive Toast Toggle** (`local.interactiveToast`) in the Notify Me UI with bilingual guidance for disabling Antigravity's built-in agent notifications to keep a single popup.
- **Structured Error-Code & Diagnostic Logging** (`events.log.jsonl` + `daemon.log`) capturing WinRT `HRESULT` codes, toast lifecycle events, CDP attachment errors, webhook errors, and hook exceptions.
- **Lazy Daemon Autostart** (`ensureDaemonRunning`) from the MCP server and lifecycle hooks so archive / AGY Market installs upgrade cleanly to `cdp-hybrid` mode.
- **Release Packaging & Bilingual Docs**: `npm run pack:release` (`dist/agy-notify.tar.gz`), complete Chinese [README.md](README.md) and English [README-en.md](README-en.md), and `agy-market.json` marketplace metadata.

#### Changed
- Play Antigravity's native built-in MP3 chimes (`/antigravityActionRequired.mp3` and `/antigravityCascadeDone.mp3`) while muting OS toast chimes, and intercept duplicate `window.fetch` chime requests with a 2-second per-sound cooldown.
- Changed default `local.autoDismissSeconds` from `8s` to `10s`.
- Unified version `1.0.1` across `package.json`, `package-lock.json`, `plugin.json`, the MCP server, and the MCP App UI.

#### Fixed
- Renderer-to-bridge callback reliability via CDP `Runtime.addBinding` (`__agyNotifyBridgeSend`) and loopback-only CORS/OPTIONS support.
- `position: fixed` approval card detection and Windows in-place plugin directory sync (`syncDirInPlace`) when overwriting an active MCP server folder.

---

## [1.0.0] - 2026-11-28

### 中文更新说明
- 初始发布 Antigravity 通知插件，支持生命周期 Hooks（`PreToolUse`、`PostToolUse`、`Stop`）、MCP App 可视化设置面板（`open_notify_settings`）、防骚扰策略、窗口标题标记，以及 Discord / Bark / Gotify / 自定义 Webhook 转发。

### English
- Initial Antigravity notification plugin with lifecycle hooks (`PreToolUse`, `PostToolUse`, `Stop`), MCP App Settings UI (`open_notify_settings`), quiet policies, title badges, and Discord/Bark/Gotify/Custom Webhook forwarding.
