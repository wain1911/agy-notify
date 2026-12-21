# Changelog / 更新日志

本文档记录 **agy-notify** 的所有重要版本更新。  
All notable changes to **agy-notify** are documented in this file.

---

## [1.1.2] - 2026-12-21

### 中文更新说明

#### 兼容与修复（适配 Antigravity 2.42.0）
- **修复 CDP 无法连接 Antigravity `2.42.0` 本地 HTTP 窗口的问题**：
  - [src/daemon/cdp-bridge.mjs](src/daemon/cdp-bridge.mjs) 导出并更新 `isTargetAppPage`，将本地目标页面匹配规则从 `^https://` 放宽为 `^https?://(?:127\.0\.0\.1|localhost):\d+\/`，解决 Antigravity `2.42.0` 改用 `http://127.0.0.1:<port>/...` 后守护进程退化为 `hooks-fallback` 模式的问题。
- **修复内置多语言化导致静态兼容体检误报与输入框定位脆弱的问题**：
  - [src/core/compat.mjs](src/core/compat.mjs) 将 `CRITICAL_STATIC_MARKERS` 中的 `'Message input'` 替换为 `'agent-input-box'`，并引入 `CRITICAL_STATIC_MARKER_ALIASES`（兼容 `agent-input-box` / `data-lexical-editor` / 旧版 `Message input`），解决 `2.42.0` 将 `"Message input"` 迁入 `i18n/*.json` 后触发 `static_missing_Message input` 阻塞告警的问题。
  - [src/daemon/renderer-probe.js](src/daemon/renderer-probe.js) 统一采用 `CHAT_INPUT_SELECTOR`（优先匹配 `[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"]`，兼容中英文 `aria-label` 与 `combobox` / `textbox` 角色），并将探针升级至 `1.13.0`。
- **补全原生中文审批按钮与永久授权拦截规则**：
  - [src/daemon/renderer-probe.js](src/daemon/renderer-probe.js) 扩展 `STRONG_APPROVAL_RE`、`REJECT_SIBLING_RE`、`ALLOW_ONCE_PRIORITY_RE`、`ALLOW_ONCE_RE` 与 `DISALLOWED_ALLOW_RE`，支持 Antigravity `2.42.0` 原生中文审批文案（如 `是，仅允许这一次`、`是，允许`、`跳过`、`批准并继续`），并严格拦截 `是，并始终允许`、`是，在此项目中始终允许`、`是，全局保存规则`、`始终允许` 等永久授权项。
- **运行时版本号读取兼容 `appVersion`**：
  - [src/daemon/renderer-probe.js](src/daemon/renderer-probe.js) 的 `runRuntimeSelfCheck` 优先读取 `window.__APP_CONFIG__.appVersion`（并保留 `version` 与 `User-Agent` 回退）。

### English

#### Compatibility & Fixes (Antigravity 2.42.0)
- **Fixed CDP Attachment Failure on Antigravity `2.42.0` HTTP Renderer Targets**:
  - Exported and updated `isTargetAppPage` in [src/daemon/cdp-bridge.mjs](src/daemon/cdp-bridge.mjs) to match both `http://` and `https://` loopback renderer pages (`^https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/`), preventing fallback to `hooks-fallback` mode when Antigravity `2.42.0` serves the main window over `http://127.0.0.1:<port>/`.
- **Fixed Localization-Induced Static Check False Positive & Composer Selectors**:
  - Replaced literal `'Message input'` in `CRITICAL_STATIC_MARKERS` ([src/core/compat.mjs](src/core/compat.mjs)) with `'agent-input-box'` plus `CRITICAL_STATIC_MARKER_ALIASES` (`['agent-input-box', 'data-lexical-editor', 'Message input']`), eliminating false `static_missing_Message input` blocking alerts after Antigravity `2.42.0` moved `"Message input"` into `i18n/*.json`.
  - Unified chat composer lookup via `CHAT_INPUT_SELECTOR` in [src/daemon/renderer-probe.js](src/daemon/renderer-probe.js) (preferring `[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"]` with `combobox` / `textbox` fallbacks) and bumped renderer probe version to `1.13.0`.
- **Expanded Native `zh-CN` Approval Matching & Permanent-Scope Guards**:
  - Updated approval regexes and `DISALLOWED_ALLOW_RE` in [src/daemon/renderer-probe.js](src/daemon/renderer-probe.js) to support localized Chinese prompts (`是，仅允许这一次`, `是，允许`, `跳过`, `批准并继续`) while strictly blocking permanent scopes (`是，并始终允许`, `是，在此项目中始终允许`, `是，全局保存规则`, `始终允许`).
- **Runtime Version Detection for `appVersion`**:
  - Updated `runRuntimeSelfCheck` in [src/daemon/renderer-probe.js](src/daemon/renderer-probe.js) to read `window.__APP_CONFIG__.appVersion` before falling back to `version` and `User-Agent`.

---

## [1.1.1] - 2026-12-15

### 中文更新说明

#### 修复与改进
- **Windows 独立音轨改用 Media Foundation 解码原声 MP3**：
  - [src/notifiers/win32-toast-host.cs](src/notifiers/win32-toast-host.cs) 移除会触发 MCI `rc=277` 错误的 `mciSendStringW`，改用 Windows Media Foundation（`mfplat.dll` / `mfreadwrite.dll`）将 Antigravity 原生 MP3 解码为 16-bit PCM WAV 并按文件时间戳与大小做内存缓存，彻底修复未连接 CDP / 独立播音模式下误回退为合成双音提示音的问题。
  - `HandlePlaySound` 改为在解码与回退状态确认后再返回 `sound_played`，真实上报 `mode`（`cached_mp3` / `cached_wav` / `synth_wav`）、`fallbackReason` 及采样率/声道数信息；[src/notifiers/win32-toast-client.mjs](src/notifiers/win32-toast-client.mjs) 新增 `dryRun` 透传用于静默校验。
- **自动同步本机 `language_server` 内嵌原声缓存**：
  - [src/core/compat.mjs](src/core/compat.mjs) 新增 `extractEmbeddedSoundFiles`，[src/daemon/cdp-bridge.mjs](src/daemon/cdp-bridge.mjs) 新增 `syncEmbeddedSoundCache`，在守护进程启动、首次独立播音缺失缓存及 Antigravity 版本更新时自动提取并更新 `antigravityActionRequired.mp3` 与 `antigravityCascadeDone.mp3`，并在 `TOAST_SHOWN` 日志与返回值中透传 `soundMode` / `soundFallbackReason`。
- **测试与工程规范**：
  - 补充 [test/compat.test.mjs](test/compat.test.mjs)、[test/bridge.test.mjs](test/bridge.test.mjs) 与 [test/notifiers.test.mjs](test/notifiers.test.mjs) 静默 Media Foundation 解码测试，新增仓库根目录 [AGENTS.md](AGENTS.md) 固化 AGY Market 合规检查规范。

### English

#### Fixed & Improved
- **Windows Independent Audio Upgraded to Media Foundation MP3 Decoding**:
  - Replaced `mciSendStringW` (which failed with MCI `rc=277` on Antigravity's MP3 headers) in [src/notifiers/win32-toast-host.cs](src/notifiers/win32-toast-host.cs) with Windows Media Foundation (`mfplat.dll` / `mfreadwrite.dll`) decoding to 16-bit PCM WAV plus an in-memory cache keyed by file timestamp and size, eliminating unintended fallback to synthetic dual-tone chimes when CDP is disconnected.
  - `HandlePlaySound` now resolves decode/fallback status before emitting `sound_played`, accurately reporting `mode` (`cached_mp3` / `cached_wav` / `synth_wav`), `fallbackReason`, and decoded audio format metadata; [src/notifiers/win32-toast-client.mjs](src/notifiers/win32-toast-client.mjs) adds `dryRun` support for silent verification.
- **Automatic Embedded Sound Cache Sync**:
  - Added `extractEmbeddedSoundFiles` in [src/core/compat.mjs](src/core/compat.mjs) and `syncEmbeddedSoundCache` in [src/daemon/cdp-bridge.mjs](src/daemon/cdp-bridge.mjs) to automatically extract and keep `antigravityActionRequired.mp3` and `antigravityCascadeDone.mp3` synced from local `language_server` on daemon startup, lazy fallback, and Antigravity updates, surfacing `soundMode` / `soundFallbackReason` in `TOAST_SHOWN` logs and bridge responses.
- **Tests & Workspace Policy**:
  - Added unit and silent `dryRun` Media Foundation decode tests in [test/compat.test.mjs](test/compat.test.mjs), [test/bridge.test.mjs](test/bridge.test.mjs), and [test/notifiers.test.mjs](test/notifiers.test.mjs), and added workspace [AGENTS.md](AGENTS.md) codifying mandatory AGY Market compliance checks.

---

## [1.1.0] - 2026-12-11

### 中文更新说明

#### 变更与修复
- **零 ASAR 接触的 Antigravity 版本检测**：
  - [src/core/compat.mjs](src/core/compat.mjs) 移除对 `app.asar` 文件头的只读解析，改为纯 Node.js 读取多平台非 ASAR 元数据（Windows PE `.rsrc` 版本资源、macOS `Info.plist`、Linux/解包目录 `package.json` / `product.json`），并结合 CDP 运行时 `window.__APP_CONFIG__.version` / `User-Agent` 兜底识别 Antigravity 版本号，彻底避免在 AGY Market 能力扫描中被误判为 `app-asar` 补丁插件。
  - 渲染进程探针升级至 `1.12.0`（[src/daemon/renderer-probe.js](src/daemon/renderer-probe.js) 与 [src/daemon/cdp-bridge.mjs](src/daemon/cdp-bridge.mjs) 同步），`runRuntimeSelfCheck` 附带返回运行时检测到的 `antigravityVersion`。

### English

#### Changed & Fixed
- **Zero-ASAR Antigravity Version Detection**:
  - Replaced ASAR header reading in [src/core/compat.mjs](src/core/compat.mjs) with pure-Node non-ASAR metadata readers (Windows PE `.rsrc` version resource, macOS `Info.plist`, unpacked `package.json` / `product.json`) plus CDP runtime fallback via `window.__APP_CONFIG__.version` / `User-Agent`, ensuring `agy-notify` never touches `app.asar` and avoids false `app-asar` capability tagging in AGY Market.
  - Bumped renderer probe to `1.12.0` ([src/daemon/renderer-probe.js](src/daemon/renderer-probe.js) and [src/daemon/cdp-bridge.mjs](src/daemon/cdp-bridge.mjs)), returning `antigravityVersion` from `runRuntimeSelfCheck`.

---

## [1.0.4] - 2026-12-10

### 中文更新说明

#### 新增
- **Antigravity 更新联动兼容体检 + 安全自更新**：
  - 新增分层兼容性体检（[src/core/compat.mjs](src/core/compat.mjs)）：自动读取本机 `app.asar` 获取 Antigravity 版本；平时执行轻量 CDP 运行时检测（音频、CSRF、RPC、输入框），检测到 Antigravity 版本号变更或手动点击时执行深度静态扫描（校验 `language_server` 内嵌前端包中的关键 DOM 选择器与 `PermissionScope` 枚举，不兼容打包格式时优雅降级）。
  - 新增安全自更新引擎（[src/core/updater.mjs](src/core/updater.mjs)）：支持从 GitHub Releases（或自定义镜像前缀 / Release JSON 源）检查新版本，打包产物同步生成 `.sha256` 校验文件；支持 SHA-256 校验、暂存包完整性检查、备份与失败自动回滚、更新后热重启守护进程并尝试通过 CDP 调用 `RefreshMcpServers` 刷新 MCP。
  - 新增默认「仅提醒，手动一键更新」策略（设置页可切换为「静默自动更新」或「关闭」，同一新版本 / 兼容异常去重仅提醒一次），并在设置面板顶部新增「版本更新与 Antigravity 兼容体检」横幅与一键操作按钮。
- **适配 Antigravity 2.39.0 细节**：
  - 通用按钮审批扫描跳过 `subagent-approve` / `subagent-deny` 及 `[data-testid="subagent-node"]` 内按钮，确保 `events.ignoreSubagents` 稳定生效。
  - `pollWaitingTrajectories` 使用 `workflowCall.callIndex` 联合去重，防止 `run_workflow` 同步骤多审批漏报，并补全 `workflowCall` 摘要提取。
  - `getConversationMeta` 与 `pollWaitingTrajectories` 增加 `localStorage('agy_session_csrf_token')` 兜底与双 CSRF 请求头。
  - `hooks.json` 的 `PreToolUse` 扩展匹配 `ask_question|ask_custom_permission`，补全纯 Hooks 降级模式对自定义权限请求的支持。

#### 修复
- **修复 `agy-market` 中看不到 `agy-notify` README 说明的问题**：
  - 构建脚本 [scripts/build.mjs](scripts/build.mjs) 打包输出同步复制 `README.md`、`README-en.md`（输出为 `README.en.md` 以匹配 `agy-market` 英文检索规则）、`CHANGELOG.md`、`LICENSE` 与 `agy-market.json`，并在 `plugin.json` 中补全 `homepage` 与 `repository`。

### English

#### Added
- **Antigravity Update-Triggered Compatibility Checks & Safe Self-Updater**:
  - Added layered compatibility inspection ([src/core/compat.mjs](src/core/compat.mjs)): reads local `app.asar` for Antigravity's version, runs lightweight CDP runtime checks (audio endpoints, CSRF token, trajectories RPC, chat input), and triggers deep static inspection of `language_server`'s embedded frontend bundle when Antigravity upgrades or when requested manually (gracefully degrading if bundle layout changes).
  - Added safe self-updater ([src/core/updater.mjs](src/core/updater.mjs)): checks GitHub Releases (or an optional mirror prefix / custom JSON URL), verifies SHA-256 checksums (with `.sha256` sidecar generated by `pack:release`), validates staged bundles, backs up and automatically rolls back on failure, hot-restarts the daemon, and attempts best-effort `RefreshMcpServers` via CDP.
  - Added configurable `autoUpdate` settings (default `notify` with one-click UI update, optional `auto` silent update, or `off`), deduplicated desktop alerts, and a new top status banner in the Notify Me Settings UI.
- **Antigravity 2.39.0 Compatibility Refinements**:
  - Skip `subagent-approve` / `subagent-deny` and `[data-testid="subagent-node"]` buttons in generic approval DOM scans so `events.ignoreSubagents` is respected reliably.
  - Deduplicate `waitingSteps` by `workflowCall.callIndex` on the same `stepIndex` and extract `workflowCall` summaries.
  - Fall back to `localStorage('agy_session_csrf_token')` and send both `x-antigravity-csrf-token` and `x-codeium-csrf-token` headers.
  - Extend `PreToolUse` hook matcher to `ask_question|ask_custom_permission` for hooks-fallback mode.

#### Fixed
- **Fixed missing `agy-notify` README in `agy-market`**:
  - [scripts/build.mjs](scripts/build.mjs) now bundles `README.md`, `README-en.md` (as `README.en.md` for `agy-market` locale matching), `CHANGELOG.md`, `LICENSE`, and `agy-market.json`, and populates `homepage` and `repository` in `plugin.json`.

---

## [1.0.3] - 2026-12-06

### 中文更新说明

#### 新增
- **适配 Antigravity 2.38.0+ 新版权限审批界面**：
  - 识别内联权限卡片 `inline-permission-card`（「允许一次」优先点击 `scope-1`，仅回退到「本对话」作用域，绝不点击工作区 / 全局 / 项目级永久授权）。
  - 识别主聊天区权限停靠栏（`permission-title` + `interaction-continue-button` / `interaction-skip-button`），支持深层嵌套（> 8 层）与窗口最小化时的不可见兜底。
  - 支持中文上下文审批文案（如「运行 + 拒绝」）以及超过 48 字符的长按钮文案（如 `Yes, allow this time`）。
- **后台会话审批检测**：通过 `GetAllCascadeTrajectories` 轮询所有对话的 `waitingSteps`，即使审批发生在非当前打开的对话中也能及时提醒（自动忽略 `ask_question` 并去重）。
- **通知显示对话标题与子代理标记**：守护进程经 CDP 调用 `GetConversation` 补全会话标题与 `isSubagent`（带缓存，失败时回退侧边栏 `aria-label`），子代理事件可被 `events.ignoreSubagents` 正确过滤。
- **独立通知身份 `Antigravity Notify Me`**：Toast 宿主注册专属 AUMID `Antigravity.NotifyMe`、开始菜单快捷方式与 COM 激活器（`INotificationActivationCallback`），通知进入操作中心后点击 / 回复 / 审批依然可靠生效；新增 `ERR_TOAST_ACTIVATED_HOST` 激活错误日志。
- `install.bat` 新增 `--rebuild` 参数（强制重新 `npm install` + 构建），并支持与 `--no-pause` 任意组合。

#### 变更与修复
- Hook 向守护进程投递事件改为异步确认（`x-agy-notify-async`），超时由 `500ms` 放宽到 `1500ms`，避免慢机器丢事件且不阻塞智能体。
- 修复「回复完成」摘要误取用户输入 / 系统消息的问题：仅提取 `PLANNER_RESPONSE`，读取窗口由 16 KB 增至 64 KB。
- `PostToolUse` 方案确认兼容小写 `requestFeedback` / `summary` / `path` 字段。
- `install.bat` / `uninstall.bat` 移除 `chcp 65001` 与中文输出，修复部分系统下双击乱码与闪退；增强 Node.js 版本解析健壮性，统一使用延迟变量展开。
- 新增 `.gitattributes`，强制 `*.bat` / `*.cmd` / `*.ps1` 使用 CRLF、`*.sh` 使用 LF，避免跨平台换行导致脚本无法执行。
- 卸载时同步清理 `Antigravity.NotifyMe` AUMID、COM CLSID 注册表项与开始菜单快捷方式。
- 单元测试由 25 项增至 38 项。

### English

#### Added
- **Antigravity 2.38.0+ permission UI support**:
  - Detects the new `inline-permission-card` (Allow Once clicks `scope-1`, only falling back to conversation scope — never workspace / global / project-wide grants).
  - Detects the main chat permission dock (`permission-title` + `interaction-continue-button` / `interaction-skip-button`), including deeply nested (> 8 levels) layouts and an ignore-visibility fallback when the window is minimized.
  - Recognizes Chinese contextual approval labels (e.g. `运行` + `拒绝`) and long button labels over 48 characters (e.g. `Yes, allow this time`).
- **Background conversation approvals**: polls `GetAllCascadeTrajectories` for `waitingSteps` so approvals in conversations that are not currently open still trigger alerts (ignoring `ask_question`, deduplicated).
- **Conversation title & subagent tagging**: the daemon enriches events via CDP `GetConversation` (cached, with a sidebar `aria-label` fallback), so toasts show the real conversation title and `events.ignoreSubagents` works reliably.
- **Dedicated `Antigravity Notify Me` toast identity**: the toast host registers its own AUMID `Antigravity.NotifyMe`, a Start Menu shortcut and a COM activator (`INotificationActivationCallback`), so click / reply / approve still work after a toast moves into Action Center. Adds the `ERR_TOAST_ACTIVATED_HOST` log code.
- `install.bat` gains a `--rebuild` flag (forces `npm install` + build) that can be combined with `--no-pause`.

#### Changed & Fixed
- Hook-to-daemon delivery is now acknowledged asynchronously (`x-agy-notify-async`) with the timeout relaxed from `500ms` to `1500ms`, preventing dropped events on slow machines without blocking the agent.
- Reply-finished snippets no longer pick up user input / system messages: only `PLANNER_RESPONSE` entries are used and the tail window grew from 16 KB to 64 KB.
- `PostToolUse` plan review accepts lowercase `requestFeedback` / `summary` / `path` fields.
- `install.bat` / `uninstall.bat` drop `chcp 65001` and non-ASCII output to fix garbled text / instant-close on some systems, with more robust Node.js version parsing and delayed variable expansion.
- Added `.gitattributes` enforcing CRLF for `*.bat` / `*.cmd` / `*.ps1` and LF for `*.sh`.
- Uninstall now also removes the `Antigravity.NotifyMe` AUMID, COM CLSID registry keys and the Start Menu shortcut.
- Unit tests increased from 25 to 38.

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
