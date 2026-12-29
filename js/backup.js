import {
  APP_VERSION,
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  SCENE_IDS,
  sanitizeHistory,
  sanitizeLines,
  sanitizeSessions,
  sanitizeSettings,
} from './data.js';
import { uid } from './utils.js';

function cloneHistory(history) {
  const result = {};
  for (const scene of SCENE_IDS) {
    result[scene] = Array.isArray(history?.[scene]) ? [...history[scene]] : [];
  }
  return result;
}

export function buildBackup(store, now = Date.now()) {
  return {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: { ...store.settings },
    lines: store.lines.map((line) => ({ id: line.id, scene: line.scene, text: line.text })),
    history: cloneHistory(store.history),
    sessions: store.sessions
      .map((session) => ({ ...session }))
      .sort((a, b) => a.completedAt - b.completedAt),
  };
}

export function normalizeBackup(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '文件里不是有效的备份内容。' };
  }
  if (raw.app && raw.app !== BACKUP_APP_ID) {
    return { ok: false, error: '这看起来不是「番茄小窝」的备份文件。' };
  }
  if (Number.isFinite(Number(raw.schemaVersion)) && Number(raw.schemaVersion) > BACKUP_SCHEMA_VERSION) {
    return { ok: false, error: '这份备份来自更新版本的应用，当前版本还读不了。' };
  }
  if (!Array.isArray(raw.lines) || !Array.isArray(raw.sessions)) {
    return { ok: false, error: '文件内容不完整，缺少台词或专注记录。' };
  }

  const lines = sanitizeLines(raw.lines);
  const sessions = sanitizeSessions(raw.sessions);
  const history = sanitizeHistory(raw.history, lines);
  const settings = sanitizeSettings(raw.settings);
  return {
    ok: true,
    data: {
      settings,
      lines,
      history,
      sessions,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
      appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
    },
  };
}

export function summarizeImport(data) {
  const lineCounts = Object.fromEntries(SCENE_IDS.map((scene) => [scene, 0]));
  for (const line of data.lines) lineCounts[line.scene] = (lineCounts[line.scene] || 0) + 1;
  return {
    sessions: data.sessions.length,
    lines: data.lines.length,
    lineCounts,
    exportedAt: data.exportedAt || '',
  };
}

export function mergeImport(store, imported) {
  const next = {
    ...store,
    settings: { ...store.settings },
    lines: store.lines.map((line) => ({ ...line })),
    history: cloneHistory(store.history),
    sessions: store.sessions.map((session) => ({ ...session })),
    active: store.active,
  };

  const existingIds = new Set(next.lines.map((line) => line.id));
  const existingTexts = new Set(next.lines.map((line) => `${line.scene}\u0000${line.text}`));
  let addedLines = 0;
  for (const line of imported.lines) {
    const textKey = `${line.scene}\u0000${line.text}`;
    if (existingTexts.has(textKey)) continue;
    let id = line.id;
    if (!id || existingIds.has(id)) id = uid('line');
    existingIds.add(id);
    existingTexts.add(textKey);
    next.lines.push({ id, scene: line.scene, text: line.text });
    addedLines += 1;
  }

  const existingSessionIds = new Set(next.sessions.map((session) => session.id));
  const existingRecords = new Set(
    next.sessions.map((session) => `${session.durationSeconds}@${session.completedAt}`),
  );
  let addedSessions = 0;
  for (const session of imported.sessions) {
    const recordKey = `${session.durationSeconds}@${session.completedAt}`;
    if (existingSessionIds.has(session.id) || existingRecords.has(recordKey)) continue;
    existingSessionIds.add(session.id);
    existingRecords.add(recordKey);
    next.sessions.push({ ...session });
    addedSessions += 1;
  }
  next.sessions.sort((a, b) => a.completedAt - b.completedAt);

  return { store: next, addedLines, addedSessions };
}

export function overwriteImport(store, imported) {
  const next = {
    ...store,
    settings: { ...imported.settings },
    lines: imported.lines.map((line) => ({ ...line })),
    history: cloneHistory(imported.history),
    sessions: imported.sessions.map((session) => ({ ...session })).sort((a, b) => a.completedAt - b.completedAt),
    active: null,
  };
  return { store: next, clearedActive: Boolean(store.active) };
}
