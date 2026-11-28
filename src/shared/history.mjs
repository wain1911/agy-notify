import fs from 'node:fs';
import path from 'node:path';
import { resolveHistoryFilePath } from './paths.mjs';

const MAX_HISTORY_ENTRIES = 100;

export function appendHistory(entry, dataDir) {
  const filePath = resolveHistoryFilePath(dataDir);
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const record = {
      id: entry.id || `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      time: entry.time || new Date().toISOString(),
      category: entry.category || 'reply_finished',
      subtype: entry.subtype || '',
      conversationId: entry.conversationId || '',
      title: entry.title || '',
      body: entry.body || '',
      source: entry.source || 'hook',
      localDispatched: Boolean(entry.localDispatched),
      externalResults: Array.isArray(entry.externalResults) ? entry.externalResults : []
    };
    const existing = readHistory(MAX_HISTORY_ENTRIES - 1, dataDir);
    const next = [record, ...existing].slice(0, MAX_HISTORY_ENTRIES);
    const lines = next.map((item) => JSON.stringify(item)).join('\n') + '\n';
    const tmp = `${filePath}.tmp_${process.pid}_${Date.now()}`;
    fs.writeFileSync(tmp, lines, 'utf8');
    fs.renameSync(tmp, filePath);
    return record;
  } catch {
    return null;
  }
}

export function readHistory(limit = 30, dataDir) {
  const filePath = resolveHistoryFilePath(dataDir);
  try {
    if (!fs.existsSync(filePath)) return [];
    const lines = fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    const items = [];
    for (const line of lines) {
      try {
        items.push(JSON.parse(line));
      } catch {
        // Ignore corrupt line
      }
      if (items.length >= limit) break;
    }
    return items;
  } catch {
    return [];
  }
}

export function clearHistory(dataDir) {
  const filePath = resolveHistoryFilePath(dataDir);
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return true;
  } catch {
    return false;
  }
}
