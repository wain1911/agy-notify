import fs from 'node:fs';
import { resolveDataDir, resolveEventLogPath, resolveLogFilePath } from './paths.mjs';

const MAX_LOG_BYTES = 512 * 1024;

function rotateIfNeeded(filePath) {
  if (!fs.existsSync(filePath)) return;
  const stat = fs.statSync(filePath);
  if (stat.size <= MAX_LOG_BYTES) return;
  const old = fs.readFileSync(filePath, 'utf8');
  const trimmed = old.slice(-Math.floor(MAX_LOG_BYTES / 2));
  const firstNl = trimmed.indexOf('\n');
  fs.writeFileSync(filePath, firstNl >= 0 ? trimmed.slice(firstNl + 1) : trimmed, 'utf8');
}

/**
 * Append a structured diagnostic/error entry to events.log.jsonl and a readable line to daemon.log.
 */
export function writeLog(
  { level = 'INFO', code = 'LOG', component = 'core', message = '', details = null } = {},
  dataDir
) {
  const entry = {
    time: new Date().toISOString(),
    level: String(level || 'INFO').toUpperCase(),
    code: String(code || 'LOG'),
    component: String(component || 'core'),
    message: String(message || ''),
    ...(details && typeof details === 'object' ? { details } : {})
  };

  try {
    const dir = resolveDataDir(dataDir);
    fs.mkdirSync(dir, { recursive: true });

    const jsonlPath = resolveEventLogPath(dir);
    rotateIfNeeded(jsonlPath);
    fs.appendFileSync(jsonlPath, JSON.stringify(entry) + '\n', 'utf8');

    const logPath = resolveLogFilePath(dir);
    rotateIfNeeded(logPath);
    const detailSuffix = entry.details ? ` ${JSON.stringify(entry.details)}` : '';
    const line = `[${entry.time}] [${entry.level}] [${entry.code}] [${entry.component}] ${entry.message}${detailSuffix}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
  } catch {
    // Ignore log write failure in read-only sandboxes
  }

  return entry;
}

/**
 * Read recent structured log entries (newest first).
 */
export function readLogs(limit = 100, dataDir) {
  const jsonlPath = resolveEventLogPath(dataDir);
  try {
    if (!fs.existsSync(jsonlPath)) return [];
    const lines = fs.readFileSync(jsonlPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    const entries = [];
    for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
      try {
        entries.push(JSON.parse(lines[i]));
      } catch {
        // Ignore malformed line
      }
    }
    return entries;
  } catch {
    return [];
  }
}

/**
 * Clear structured and text diagnostic logs.
 */
export function clearLogs(dataDir) {
  try {
    for (const filePath of [resolveEventLogPath(dataDir), resolveLogFilePath(dataDir)]) {
      if (fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, '', 'utf8');
      }
    }
    return true;
  } catch {
    return false;
  }
}
