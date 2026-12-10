#!/usr/bin/env node
/**
 * Build self-contained Antigravity plugin bundle into dist/plugin/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'dist', 'plugin');

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

async function build() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const appVersion = String(pkg.version || '1.0.1');

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1. Copy runtime source modules (pure Node.js >= 22, zero external deps)
  for (const sub of ['shared', 'core', 'notifiers', 'daemon', 'hooks']) {
    copyDirRecursive(path.join(ROOT, 'src', sub), path.join(OUT_DIR, sub));
  }

  // 1b. On Windows, compile native WinRT interactive toast host executable
  if (process.platform === 'win32') {
    const winRoot = process.env.WINDIR || 'C:\\Windows';
    const cscPath = path.join(winRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const srcCs = path.join(ROOT, 'src', 'notifiers', 'win32-toast-host.cs');
    const dstExe = path.join(OUT_DIR, 'notifiers', 'win32-toast-host.exe');
    if (fs.existsSync(cscPath) && fs.existsSync(srcCs)) {
      const cscRes = spawnSync(
        cscPath,
        [
          '/nologo',
          '/target:exe',
          '/optimize+',
          `/out:${dstExe}`,
          `/r:${path.join(winRoot, 'System32', 'WinMetadata', 'Windows.UI.winmd')}`,
          `/r:${path.join(winRoot, 'System32', 'WinMetadata', 'Windows.Data.winmd')}`,
          `/r:${path.join(winRoot, 'System32', 'WinMetadata', 'Windows.Foundation.winmd')}`,
          `/r:${path.join(winRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'System.Runtime.dll')}`,
          `/r:${path.join(winRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'System.Runtime.InteropServices.WindowsRuntime.dll')}`,
          `/r:${path.join(winRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'System.Runtime.WindowsRuntime.dll')}`,
          `/r:${path.join(winRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'System.Web.Extensions.dll')}`,
          srcCs
        ],
        { encoding: 'utf8', windowsHide: true }
      );
      if (cscRes.status !== 0) {
        throw new Error(`Failed to compile win32-toast-host.cs:\n${cscRes.stdout}\n${cscRes.stderr}`);
      }
    }
  }

  // 2. Copy logo, documentation, and marketplace metadata
  fs.mkdirSync(path.join(OUT_DIR, 'assets'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'assets', 'logo.svg'), path.join(OUT_DIR, 'assets', 'logo.svg'));
  const docCopies = [
    ['README.md', 'README.md'],
    ['README-en.md', 'README.en.md'],
    ['CHANGELOG.md', 'CHANGELOG.md'],
    ['LICENSE', 'LICENSE'],
    ['agy-market.json', 'agy-market.json']
  ];
  for (const [srcRel, dstRel] of docCopies) {
    const srcFile = path.join(ROOT, srcRel);
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, path.join(OUT_DIR, dstRel));
    }
  }

  // 3. Bundle UI (JS + CSS -> single self-contained settings.html for MCP App CSP)
  const uiBundle = await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'ui', 'app.js')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    define: {
      __AGY_NOTIFY_VERSION__: JSON.stringify(appVersion)
    },
    minify: true
  });
  const jsCode = uiBundle.outputFiles[0].text;
  const cssCode = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'styles.css'), 'utf8');
  const htmlTemplate = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'index.html'), 'utf8');
  const inlinedHtml = htmlTemplate
    .replace('__INLINED_CSS__', () => cssCode)
    .replace('__INLINED_JS__', () => jsCode);

  fs.mkdirSync(path.join(OUT_DIR, 'ui'), { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'ui', 'settings.html'), inlinedHtml, 'utf8');

  // 4. Bundle MCP server into a standalone ESM file (bundles @modelcontextprotocol/sdk & zod)
  fs.mkdirSync(path.join(OUT_DIR, 'mcp'), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'mcp', 'server.mjs')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node22'],
    outfile: path.join(OUT_DIR, 'mcp', 'server.mjs'),
    define: {
      __AGY_NOTIFY_VERSION__: JSON.stringify(appVersion)
    },
    banner: {
      js: `import { createRequire as __agyCreateRequire } from 'node:module';\nconst require = __agyCreateRequire(import.meta.url);\n`
    },
    minify: false
  });

  // 5. Generate plugin.json (strictly allowed top-level fields)
  const rawRepoUrl = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
  const cleanRepoUrl = rawRepoUrl.replace(/^git\+/, '').replace(/\.git$/i, '');
  const cleanHomepage = String(pkg.homepage || '').replace(/#readme$/i, '');
  const pluginManifest = {
    name: 'agy-notify',
    displayName: 'Notify Me · 消息提醒',
    description:
      'Antigravity notifications with built-in chimes, interactive Windows toast (click-to-focus, quick reply, Allow Once/Reject), 10s auto-dismiss, structured error logs, and Discord/Bark/Gotify/Webhook forwarding.',
    version: appVersion,
    logo: 'assets/logo.svg',
    author: {
      name: 'wain1911 / agy-notify contributors'
    },
    ...(cleanHomepage ? { homepage: cleanHomepage } : {}),
    ...(cleanRepoUrl ? { repository: cleanRepoUrl } : {}),
    suggestedPrompts: [
      'Open Notify Me settings to configure alerts and webhooks',
      'Enable Discord or Bark forwarding for Antigravity approval alerts',
      'Check notification history and quiet policy'
    ]
  };
  fs.writeFileSync(
    path.join(OUT_DIR, 'plugin.json'),
    JSON.stringify(pluginManifest, null, 2) + '\n',
    'utf8'
  );

  // 6. Generate mcp_config.json
  const mcpConfig = {
    mcpServers: {
      notify: {
        command: 'node',
        args: ['${PLUGIN_ROOT}/mcp/server.mjs']
      }
    }
  };
  fs.writeFileSync(
    path.join(OUT_DIR, 'mcp_config.json'),
    JSON.stringify(mcpConfig, null, 2) + '\n',
    'utf8'
  );

  // 7. Generate hooks.json (hooks run with cwd = plugin root)
  const hooksConfig = {
    'agy-notify': {
      PreToolUse: [
        {
          matcher: 'ask_question|ask_custom_permission',
          hooks: [
            {
              type: 'command',
              command: 'node ./hooks/dispatch.mjs --event pre_tool_use',
              timeout: 5
            }
          ]
        }
      ],
      PostToolUse: [
        {
          matcher: 'write_file|edit_file',
          hooks: [
            {
              type: 'command',
              command: 'node ./hooks/dispatch.mjs --event post_tool_use',
              timeout: 5
            }
          ]
        }
      ],
      Stop: [
        {
          type: 'command',
          command: 'node ./hooks/dispatch.mjs --event stop',
          timeout: 5
        }
      ]
    }
  };
  fs.writeFileSync(
    path.join(OUT_DIR, 'hooks.json'),
    JSON.stringify(hooksConfig, null, 2) + '\n',
    'utf8'
  );

  const htmlBytes = Buffer.byteLength(inlinedHtml, 'utf8');
  console.log(`[build] Built plugin bundle -> ${OUT_DIR} (settings.html: ${htmlBytes} bytes)`);
}

build().catch((err) => {
  console.error('[build ERROR]', err);
  process.exit(1);
});
