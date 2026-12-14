# agy-notify 工作区工程规范

## 强制规则：每次代码修改与发版前必须执行 `agy-market` 合规检查

在本工作区（`agy-notify`）进行任何功能修改、修复或发版前，必须逐项对照以下 **AGY Market** 条例与安全红线完成校验，确保打包产物 `dist/plugin/` 始终合规、无违规拦截、无非预期权限升级。

### 1. 宿主红线（禁止违反）
- **禁止修改宿主配置或调用受限 RPC**：严禁直接修改 `~/.gemini/config/config.json`，严禁调用 `JetboxWriteState`、`DeletePlugin`、`InstallCustomization` 等受限宿主变更 RPC，严禁在文档或界面中输出 `plugin://` 或 `plugins://` 链接（仅可使用 `customization://<dir>` 与 `sidecar://<dir>/<folder>/`）。
- **严禁接触 `app.asar`**：运行时代码及构建/安装脚本中不得包含 `app.asar`、`asar.extractAll`、`asar.createPackage` 相关逻辑或字面量，防止在 `agy-market` 能力扫描中被误判为 `app-asar` 补丁插件。
- **严禁在插件分发目录新增 `rules/*.md`**：避免引入 `global-rules` 徽章、消耗用户常驻上下文预算或触发 24,000 字节/路径外泄检查。本工作区的开发约束仅保存在仓库根目录 `AGENTS.md`（不会由 `scripts/build.mjs` 复制进 `dist/plugin/`）。

### 2. 清单、安全门禁与二进制透明性
- **`plugin.json` 白名单校验**：`dist/plugin/plugin.json` 仅允许使用 Antigravity 白名单字段（`$schema`、`name`、`displayName`、`description`、`version`、`logo`、`author`、`homepage`、`repository`、`suggestedPrompts`、`disabled`、`skills`、`license`、`keywords`、`extensions`）；`logo` 必须为本地相对路径（禁止 `https://` 外链）。
- **`agy-market.json` 校验**：保持根目录 `agy-market.json` 合法且同步打包（`schemaVersion: 1`、`pluginRoot: "."`、`releaseAsset: "agy-notify.tar.gz"`）。
- **安全扫描门禁（`SECURITY_BLOCKED` 红线）**：代码与打包归档中严禁出现符号链接/硬链接、路径穿越（`..` 或绝对路径）、以及不可见 Unicode Tag（`U+E0000–U+E007F`）或 Bidi 双向控制字符（`U+202A–U+202E`、`U+2066–U+2069`）。
- **可执行文件可审计性**：若随插件分发 Windows 编译产物 `dist/plugin/notifiers/win32-toast-host.exe`，必须在同目录同步保留对应源码 `win32-toast-host.cs`，且仅 P/Invoke Windows 系统内置 DLL，不引入闭源第三方二进制依赖。

### 3. 能力徽章与每次修改后的必做验证
- **能力徽章无非预期升级**：确认 `dist/plugin/` 的扫描结果保持预期：`badges` 为 `["mcp-stdio", "lifecycle-hooks", "host-enhancement"]`，`hostEnhancementKind` 仅为 `["cdp"]`（绝不包含 `app-asar`）。
- **构建与测试门禁**：每次修改后必须执行 `npm run build` 和 `npm test` 并确认全部通过，同时确认 `AGENTS.md` 未被打包进 `dist/plugin/`。
- **本地 AGY Market 扫描校验**：若本机已安装 `~/.gemini/config/plugins/agy-market`，在提交或发版前必须使用其 `scanLocalPluginComponents` 与 `sanitizeNativePluginManifest` 检查 `dist/plugin/`（确认 `dropped: []`、无 `app-asar`）。
- **发版同步检查**：发布新版本到 GitHub Releases / AGY Market 前，检查 `package.json` 版本号与 `CHANGELOG.md` 一致，并执行 `npm run pack:release` 生成 `agy-notify.tar.gz` 与 `.sha256` 校验文件。
