# agy-notify（Notify Me · 消息提醒）

[简体中文](README.md) | [English](README-en.md)

> 本项目基于 [chromoany/dsh-notify-me](https://github.com/chromoany/dsh-notify-me) 适配开发，适配 **Google Antigravity** 。

一款 **Antigravity** 智能通知插件：支持审批 / 方案确认 / 提问 / 回复完成 / 异常中断提醒、原生内置音效，以及 Discord / Bark / Gotify / 自定义 Webhook 外部转发。

---

## 项目用途与典型使用场景

1. **后台长任务与多会话并发的进度提醒** 
   当你在 Antigravity 中跑构建、测试、代码重构或多对话并行时，可以放心切到编辑器、浏览器或其他应用；一旦 Agent 需要**命令/工具审批**、**Artifact 方案确认**、**向你提问**、**完成本轮回复**或**报错/触达上限中断**，插件会第一时间提醒你，无需再担心反重力老是不弹消息。
2. **不切窗口直接交互（Windows 交互式桌面通知）**  
   - **点击通知本体**：强制将 Antigravity 窗口拉到前台，并自动跳转到触发通知的对应对话。  
   - **通知内直接回复**：通知卡片内置回复输入框与 **「发送」** 按钮，不用切回客户端即可直接向 Agent 发送指令。  
   - **快捷审批**：审批类通知附带 **「允许一次 / 拒绝」** 按钮（带 5 分钟一次性 `nonce` 防重放，且严格排除「总是允许」，避免误授永久权限）。
3. **防骚扰与隐私保护**  
   默认 **「总是提醒」**，也可一键切换为 **「仅当前对话静默」** 或 **「仅后台窗口提醒」**，避免正在盯屏的对话反复弹窗；支持定时（默认 `10s`）与切回窗口自动收起残留通知。投屏、录屏或接入公共群组时，可分别对本地弹窗与外部推送开启「隐藏细节」。
4. **离桌手机与群组转发**  
   支持将关键状态转发到 **Discord**、**Bark (iOS)**、**Gotify** 或任意自定义 `POST JSON Webhook`。
5. **零侵入安全边界**  
   **不修改 `app.asar`**、**不向客户端标题栏注入 DOM**（与船板、ContextViewer 等界面美化插件零冲突）、`PreToolUse` **绝不拦截 `run_command`**（不绕过官方命令安全审批）。

---

## 核心功能一览

- **事件覆盖**：
  - `needs_you`：工具审批卡片（CDP 实机扫描，**已适配 Antigravity 2.38.0+ 内联权限卡片与主聊天权限停靠栏**，支持中英文按钮文案）、Artifact 方案确认（`PostToolUse` `RequestFeedback`）、向用户提问（`PreToolUse` `ask_question`）。
  - **后台会话审批**：轮询全部对话的 `waitingSteps`，非当前打开的对话发生审批时同样提醒。
  - `reply_finished`：对话回复结束（`Stop` 钩子，自动提取末尾摘要，跳过用户主动取消 `USER_CANCELED`）。
  - `error`：`ERROR`、`MAX_INVOCATIONS`、`MAX_FORCED_INVOCATIONS`、`MAX_TOKEN_BUDGET_EXCEEDED` 等异常中断。
  - 通知标题自动带上真实对话名称（CDP `GetConversation` 补全，失败回退侧边栏名称），并识别子代理会话，可通过 `events.ignoreSubagents`（默认开启）忽略子代理内部步骤。
- **原生音效与去重**：
  - 通过 CDP 同源拉取并缓存 Antigravity 客户端内置 MP3（`/antigravityActionRequired.mp3` 与 `/antigravityCascadeDone.mp3`），同时将系统 Toast 设为 `<audio silent="true"/>`，不再响 Windows 默认提示音。
  - 自动拦截客户端 `window.fetch` 对内置提示音的重复拉取（不影响 `/voices/` 等其他音频），配合 2 秒同音效冷却时间，彻底消除双响。
- **声音自检与独立音轨兜底（免手动进系统设置）**：
  - Windows 启动与安装时自动检查并补全 `ToastEnabled` 与 Antigravity 的「允许通知播放声音」注册表开关，无需手动打开 `Win + I`。
  - 编曲用户常在 Windows 音量合成器静音「系统声音」——插件不强行取消你的静音，而是优先走独立音轨直接播放缓存的原生 MP3（无缓存时自动合成柔和双音提示音），保持无双响且清晰可闻。
- **防骚扰与标题标记**：
  - 默认采用 `always`（**总是提醒，含反重力页面打开时**，请求与答复都会实时发声并弹窗）；也可随时在面板切换为 `mute_active_conversation`（仅当前对话静默）或 `background_only`（仅后台窗口提醒）。
  - 支持 `both`（定时 + 切回立刻收起，默认 `10s`）、`on_focus`（仅切回收起）、`timed`（仅定时消失）。
  - 窗口标题自动添加状态前缀：`需要你·` / `完成·` / `出错·`（英文环境为 `Needs you · ` / `Done · ` / `Error · `），切回后自动清除。
- **精简可折叠设置面板**：
  - 原生 MCP App (`open_notify_settings`) 在 Antigravity 左侧栏与侧边栏 `+` 菜单提供 **Notify Me** 面板：首屏聚焦声音自检条与高频开关，低频进阶设置、Webhook 转发与最近记录默认折叠按需展开。

---

## 交互式通知模式与单弹窗配置（重要）

**Notify Me** 设置面板最顶部提供 **「交互式桌面通知（点击跳回 / 回复输入框 / 允许一次与拒绝）」** 总开关（对应配置项 `local.interactiveToast`，默认开启）：

- **开启时（默认）**：由 `agy-notify` 弹出完整的 Windows WinRT 交互式通知，支持点击前置跳回、回复输入框与审批按钮。  
  > **重要提示**：由于 Antigravity 客户端内置的 `window.nativeNotifications` 被 Electron 冻结，插件无法从外部代码屏蔽客户端自带弹窗。为避免同时出现两个弹窗，请在 Antigravity 客户端 **Settings → Notifications** 中手动关闭 **Enable notifications for agent**。
- **关闭时**：无需修改客户端设置，插件自动回退为 `builtin_deferred` 模式——后台与非当前对话复用 Antigravity 自带弹窗，插件仅负责补播单次原生音效、更新窗口标题前缀与触发外部转发。

---

## 架构与安全边界

`agy-notify` 采用三层混合架构，开箱即用，并在检测到 Antigravity CDP 调试端口时自动升级能力：

1. **原生插件层（`plugin.json` + `hooks.json` + MCP App UI）**
   - `hooks/dispatch.mjs` 处理 `PreToolUse`（仅匹配 `ask_question`）、`PostToolUse`（匹配 `write_file|edit_file` 且 `RequestFeedback: true`）与 `Stop`，事件投递采用异步确认，fail-open 返回，绝不阻塞智能体运行。
   - `mcp/server.mjs` 提供 `open_notify_settings` 与页面内部状态读写/测试工具，UI 单文件内联打包至 `ui/settings.html`。
2. **静默桌面 CDP 桥接守护进程（`daemon/cdp-bridge.mjs` + `daemon/renderer-probe.js`）**
   - 监听本地回环随机端口（信息写入 `bridge.json` 并受 `x-agy-notify-token` 校验与回环 CORS 白名单保护）。
   - 通过 CDP `Runtime.addBinding`（`__agyNotifyBridgeSend`）与页面通信，监测窗口聚焦状态、当前对话 ID、审批卡片边界（0 → 1 边缘触发）与内置音效去重。
3. **Windows 原生 WinRT Toast 宿主（`notifiers/win32-toast-host.cs` → `win32-toast-host.exe`）**
   - 构建时自动调用 Windows 自带的 `.NET Framework 4.8` 编译器（`csc.exe`）编译为轻量常驻进程，通过 stdin/stdout JSON 行协议与 `cdp-bridge.mjs` 通信。
   - 保活 `ToastNotification` 实例以接收 `Activated` / `Dismissed` / `Failed` 事件，并在激活回调中借助 `AttachThreadInput` + `SetForegroundWindow` 稳定拉起 Antigravity 窗口。
   - 以独立身份 **`Antigravity Notify Me`**（AUMID `Antigravity.NotifyMe`）发送通知，自动注册开始菜单快捷方式与 COM 激活器，通知进入操作中心后点击 / 回复 / 审批依然有效；卸载时一并清理。
   - 未连接 CDP 时自动降级为操作系统原生通知（Windows WinRT Toast / macOS `osascript` / Linux `notify-send`）。

---

## 平台支持与环境要求

- **运行环境**：**Node.js >= 22.0.0**
- **Antigravity 版本**：已适配 **2.38.0+** 新版权限审批界面，同时兼容旧版按钮式审批卡片。
- **Windows 10 / 11（完整支持）**：
  - 构建需系统自带 `.NET Framework 4.8`（`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 及系统 `WinMetadata`，无需额外安装 Visual Studio / .NET SDK）。
  - 安装脚本会自动注册并启动登录计划任务 `AgyNotifyCdpBridge`（失败时自动降级为 `HKCU\...\Run`）。
- **macOS / Linux（代码级支持）**：
  - 支持生命周期 Hooks、基础本地通知（`osascript` / `notify-send`）、自启动配置（`launchd` / `systemd --user`）与全部外部 Webhook；交互式按钮与输入框为 Windows 专属能力。
- **插件市场清单**：仓库根目录包含 `agy-market.json`，支持通过 AGY Market 发现与分发。

---

## 一键安装（推荐）与常用命令

### 方式一：远程一行命令安装（无需 `git clone` 和本地编译）

- **Windows (PowerShell)**：

```powershell
irm https://raw.githubusercontent.com/wain1911/agy-notify/main/scripts/install-online.ps1 | iex
```

- **macOS / Linux**：

```bash
curl -fsSL https://raw.githubusercontent.com/wain1911/agy-notify/main/scripts/install-online.sh | bash
```

> 若本机未安装 Node.js >= 22，安装脚本会交互询问是否通过 `winget` / `brew` 自动安装；已有环境则全程零交互完成下载、部署、开机自启、声音自检与测试弹窗。

### 方式二：下载源码后双击安装（Windows）

直接双击仓库根目录的 **[install.bat](install.bat)** 即可全自动完成环境检测、构建、部署、声音自检与测试通知；卸载可双击 **[uninstall.bat](uninstall.bat)**。

命令行调用时可附加参数：

```bat
install.bat --rebuild     :: 强制重新 npm install 并构建（更新源码后使用）
install.bat --no-pause    :: 结束时不暂停（适合脚本 / CI）
uninstall.bat --no-pause
```

### 方式三：开发者手动命令

```bash
npm install
npm run build
npm run install:local
npm run verify
```

- **立即发送一条本地交互式测试通知**（验证弹窗、原生提示音与自收起）：

```bash
node scripts/verify.mjs --test-toast
```

- **卸载插件**（如需一并清除 `~/.gemini/antigravity/agy-notify` 下的配置、历史与日志，请追加 `--purge-data`）：

```bash
npm run uninstall:local
# 或彻底清理运行数据：
node scripts/uninstall.mjs --purge-data
```

---

## 数据目录、结构化日志与错误码排查

插件运行时数据默认存储在 `~/.gemini/antigravity/agy-notify/`（可通过环境变量 `AGY_NOTIFY_DATA_DIR` 覆盖）：

| 文件 | 用途说明 |
| :--- | :--- |
| `config.json` | 持久化配置（默认 `local.autoDismissSeconds: 10`、`local.interactiveToast: true` 等） |
| `bridge.json` | 当前守护进程的本地随机端口、PID 与鉴权 Token |
| `history.jsonl` | 最近触发的通知历史记录（供设置面板展示） |
| `events.log.jsonl` | **结构化 JSONL 诊断与错误日志**（单文件上限 512 KB 自动滚动截断） |
| `daemon.log` | **可读文本日志**，与 `events.log.jsonl` 同步双写 |

### 常见事件与错误码

| 代码 | 级别 | 含义与排查方向 |
| :--- | :--- | :--- |
| `DAEMON` / `CDP_ATTACHED` | `INFO` | 守护进程启动监听与成功挂载 Antigravity 页面目标 |
| `TOAST_SHOWN` / `TOAST_ACTIVATED` / `TOAST_DISMISSED` | `INFO` | 交互式 WinRT Toast 展示、用户点击/回复/审批激活及收起原因 |
| `APPROVE_CLICKED` / `REPLY_SENT` | `INFO` | 已通过 CDP 点击审批按钮或向输入框发送回复 |
| `ERR_TOAST_SHOW` / `ERR_TOAST_FAILED` | `ERROR` | WinRT Toast 展示或触发失败，附带十六进制 `HRESULT`（如 `0x80070490`） |
| `ERR_TOAST_HOST_EXIT` / `ERR_TOAST_HOST_SPAWN` | `ERROR` | `win32-toast-host.exe` 异常退出或拉起失败 |
| `ERR_TOAST_ACTIVATED_HOST` | `ERROR` | 通知被点击后宿主处理激活（COM 激活器 / 参数解析）失败 |
| `ERR_APPROVE_NONCE` / `ERR_REPLY_NONCE` | `WARN` | 按钮/回复携带的一次性 `nonce` 已过期（超过 5 分钟）或被重复使用 |
| `ERR_APPROVE_BTN_NOT_FOUND` / `ERR_REPLY_INPUT_NOT_FOUND` | `ERROR` | 目标页面未找到匹配的审批按钮或聊天输入框（卡片可能已被手动处理） |
| `ERR_CDP_ATTACH` / `ERR_HOOK_DISPATCH` | `WARN`/`ERROR` | CDP 目标附着失败或 Hook 调度异常（Hook 会记录后自动 fail-open） |
| `ERR_EXTERNAL_SEND` / `ERR_OS_NOTIFY` | `ERROR` | 外部 Webhook 请求失败（含 HTTP 状态码）或 OS 兜底弹窗失败 |

---

## 外部推送与自定义 Webhook 格式

支持的外部通道：**Discord Webhook**、**Bark**（`serverUrl/push`）、**Gotify**（`serverUrl/message?token=...`）以及 **自定义 POST JSON Webhook**（支持自定义鉴权请求头）。

自定义 POST JSON Webhook 收到的请求体示例：

```json
{
  "source": "agy-notify",
  "event": "needs_you",
  "subtype": "approval",
  "title": "需要审批 · Auth refactor",
  "body": "有工具或命令正在等待你的批准。",
  "sessionId": "4e7581b6-...",
  "conversationTitle": "Auth refactor",
  "time": "2026-11-28T07:30:00.000Z"
}
```

---

## 开发与测试

```bash
npm run build
npm test
```

当前测试套件（`node --test test/*.test.mjs`）共包含 **38 项单元测试**，覆盖配置归一化与原子写入、策略评估与防骚扰、外部通道转发、Hook 载荷映射与 CLI 契约、回复摘要提取、MCP App 服务与资源打包、WinRT XML 构建、渲染器探针 DOM 识别（含 Antigravity 2.38.0+ 权限卡片 / 停靠栏、后台会话审批轮询）与音效去重，以及交互式 Bridge 审批、内联回复与会话标题补全。

更新历史见 [CHANGELOG.md](CHANGELOG.md)。

---

## 开源协议与致谢

- **License**：MIT —— 见 [LICENSE](LICENSE)
- **致谢**：本项目灵感与基础设计源自 [chromoany/dsh-notify-me](https://github.com/chromoany/dsh-notify-me)，在此感谢原作者。
