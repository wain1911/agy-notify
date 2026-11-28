# agy-notify (Notify Me · 消息提醒)
> 本项目基于 [chromoany/dsh-notify-me](https://github.com/chromoany/dsh-notify-me) 修改。  
> Based on [chromoany/dsh-notify-me](https://github.com/chromoany/dsh-notify-me), adapted for Antigravity.

An Antigravity notification plugin inspired by [chromoany/dsh-notify-me](https://github.com/chromoany/dsh-notify-me), bringing reliable desktop alerts, Antigravity default notification sound, anti-disturb quiet rules, focus auto-dismiss, and external webhook forwarding (Discord / Bark / Gotify / Custom Webhook) to **Google Antigravity**.

> 灵感来自 `dsh-notify-me` 的 Antigravity 通知提醒插件：支持「需要你操作（审批 / 方案确认 / 提问）」「回复完成」「异常中断」提醒、复用 Antigravity 默认通知音效、防骚扰静默策略、切回自动收起、窗口标题状态标记与外部 Webhook 转发。

---

## Architecture / 架构设计

`agy-notify` uses a **hybrid architecture** that works out-of-the-box and upgrades automatically when Antigravity Desktop exposes CDP:

1. **Native Antigravity Plugin (`plugin.json` + `hooks.json` + MCP App UI)**
   - Captures `PreToolUse` (`ask_question`), `PostToolUse` (`ArtifactMetadata.RequestFeedback`), and `Stop` (`NO_TOOL_CALL`, `ERROR`, `MAX_*`).
   - Provides a native **MCP App** settings panel (`Notify Me` in the left sidebar and side-pane `+` menu) without injecting any elements into the Antigravity titlebar.
2. **Silent Desktop CDP Bridge Daemon (`daemon/cdp-bridge.mjs`)**
   - Zero `app.asar` modifications, zero titlebar DOM injection.
   - Tracks window focus, active conversation ID, live approval prompt cards, window title badges (`需要你·` / `完成·` / `出错·`), click-to-focus/jump, and auto-dismiss when returning to the window.
   - Automatically suppresses duplicate built-in completion notifications so you never hear double chimes.
   - Gracefully falls back to OS native notifications (`WinRT Toast` on Windows with `ms-winsoundevent:Notification.Default`, `osascript` on macOS, `notify-send` on Linux) when CDP is not enabled.

---

## Quick Start / 快速安装

Prerequisites: **Node.js >= 22.0.0**

```bash
npm install
npm run build
npm run install:local
npm run verify
```

To test a local toast notification immediately:

```bash
node scripts/verify.mjs --test-toast
```

To uninstall (add `--purge-data` to also delete `~/.gemini/antigravity/agy-notify`):

```bash
npm run uninstall:local
```

---

## External Webhook Payload / 自定义 Webhook 格式

Custom `POST` JSON webhooks receive:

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

Supported channels:
- **Discord Webhook**
- **Bark** (`serverUrl/push`)
- **Gotify** (`serverUrl/message?token=...`)
- **Custom POST JSON Webhook** (with optional custom auth header)

---

## Development & Tests / 开发与测试

```bash
npm run build
npm test
```

## License

<<<<<<< HEAD
MIT —— 见 LICENSE
=======
MIT —— 见 [LICENSE](LICENSE)
>>>>>>> ba6ff42 (补全原作者版权声明并添加项目来源与协议链接)
