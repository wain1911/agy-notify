import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

/**
 * Resolve persistent runtime data directory for agy-notify.
 */
export function resolveDataDir(overrideDir) {
  if (overrideDir) return path.resolve(overrideDir);
  if (process.env.AGY_NOTIFY_DATA_DIR) {
    return path.resolve(process.env.AGY_NOTIFY_DATA_DIR);
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'agy-notify');
}

/**
 * Resolve Antigravity plugin installation directory.
 */
export function resolvePluginInstallDir(overrideDir) {
  if (overrideDir) return path.resolve(overrideDir);
  if (process.env.AGY_NOTIFY_PLUGIN_DIR) {
    return path.resolve(process.env.AGY_NOTIFY_PLUGIN_DIR);
  }
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-notify');
}

export function resolveConfigPath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'config.json');
}

export function resolveBridgeFilePath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'bridge.json');
}

export function resolvePidFilePath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'daemon.pid');
}

export function resolveLogFilePath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'daemon.log');
}

export function resolveEventLogPath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'events.log.jsonl');
}

export function resolveHistoryFilePath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'history.jsonl');
}

export function resolveSoundsDir(dataDir) {
  return path.join(resolveDataDir(dataDir), 'sounds');
}

export function resolveUpdateStatePath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'update-state.json');
}

/**
 * Resolve candidate Antigravity desktop installation directories across platforms.
 */
export function resolveAntigravityInstallDirs() {
  const dirs = [];
  if (process.env.AGY_NOTIFY_ANTIGRAVITY_DIR) {
    dirs.push(path.resolve(process.env.AGY_NOTIFY_ANTIGRAVITY_DIR));
  }
  const home = os.homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    dirs.push(
      path.join(localAppData, 'Programs', 'Antigravity'),
      path.join(programFiles, 'Antigravity'),
      path.join(localAppData, 'Programs', 'Antigravity - Insiders')
    );
  } else if (process.platform === 'darwin') {
    dirs.push(
      '/Applications/Antigravity.app/Contents',
      path.join(home, 'Applications', 'Antigravity.app', 'Contents'),
      '/Applications/Antigravity - Insiders.app/Contents'
    );
  } else {
    dirs.push('/usr/share/antigravity', '/opt/Antigravity', '/usr/lib/antigravity');
  }
  return Array.from(new Set(dirs));
}

/**
 * Discover Antigravity Stable & Insiders DevToolsActivePort and argv.json fallback ports.
 */
export function resolveChannelEndpoints() {
  return ['stable', 'insiders'].map((channelName) => {
    const home = os.homedir();
    const isInsiders = channelName === 'insiders';
    const appDirName = isInsiders ? 'Antigravity - Insiders' : 'Antigravity';
    let portFile;
    if (process.platform === 'darwin') {
      portFile = path.join(home, 'Library', 'Application Support', appDirName, 'DevToolsActivePort');
    } else if (process.platform === 'win32') {
      const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      portFile = path.join(appData, appDirName, 'DevToolsActivePort');
    } else {
      const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
      portFile = path.join(xdgConfig, appDirName, 'DevToolsActivePort');
    }

    const dotDir = path.join(home, isInsiders ? '.antigravity-insiders' : '.antigravity');
    const argvPath = path.join(dotDir, 'argv.json');
    let fallbackPort = isInsiders ? 9223 : 9222;
    try {
      if (fs.existsSync(argvPath)) {
        const stripped = fs
          .readFileSync(argvPath, 'utf8')
          .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
        const match = stripped.match(/"remote-debugging-port"\s*:\s*(\d+)/);
        if (match && Number.parseInt(match[1], 10) > 0) {
          fallbackPort = Number.parseInt(match[1], 10);
        }
      }
    } catch {
      // Ignore malformed argv.json
    }

    const channelInstalled =
      fs.existsSync(portFile) || fs.existsSync(path.dirname(portFile)) || fs.existsSync(dotDir);

    return {
      channel: channelName,
      portFile,
      fallbackPort,
      channelInstalled
    };
  });
}
