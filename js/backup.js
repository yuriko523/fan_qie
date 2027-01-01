import {
  APP_VERSION,
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  DEFAULT_CHARACTER_ID,
  DEFAULT_CHARACTER_NAME,
  SCENE_IDS,
  resolveActiveCharacterId,
  sanitizeCharacter,
  sanitizeCharacters,
  sanitizeSessions,
  sanitizeSettings,
  STORE_VERSION,
} from './data.js';
import { ensureForestAssignments } from './forest.js';
import { uid } from './utils.js';

function cloneHistory(history) {
  const result = {};
  for (const scene of SCENE_IDS) {
    result[scene] = Array.isArray(history?.[scene]) ? [...history[scene]] : [];
  }
  return result;
}

function cloneCharacter(character) {
  return {
    id: character.id,
    name: character.name,
    builtin: Boolean(character.builtin),
    avatarUrl: character.avatarUrl,
    lines: character.lines.map((line) => ({ id: line.id, scene: line.scene, text: line.text })),
    history: cloneHistory(character.history),
  };
}

function mergeLinesIntoCharacter(target, importedCharacter) {
  const existingIds = new Set(target.lines.map((line) => line.id));
  const existingTexts = new Set(target.lines.map((line) => `${line.scene}\u0000${line.text}`));
  let added = 0;
  for (const line of importedCharacter.lines) {
    const textKey = `${line.scene}\u0000${line.text}`;
    if (existingTexts.has(textKey)) continue;
    let id = line.id;
    if (!id || existingIds.has(id)) id = uid('line');
    existingIds.add(id);
    existingTexts.add(textKey);
    target.lines.push({ id, scene: line.scene, text: line.text });
    added += 1;
  }
  return added;
}

export function buildBackup(store, now = Date.now()) {
  return {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: { ...store.settings },
    characters: store.characters.map(cloneCharacter),
    activeCharacterId: store.activeCharacterId,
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
  if (!Array.isArray(raw.sessions)) {
    return { ok: false, error: '文件内容不完整，缺少专注记录。' };
  }

  const settings = sanitizeSettings(raw.settings);
  const sessions = sanitizeSessions(raw.sessions);
  let characters;
  let activeCharacterId;
  const rawSchemaVersion = Number(raw.schemaVersion);
  const sourceSchemaVersion = Number.isFinite(rawSchemaVersion)
    ? rawSchemaVersion
    : Array.isArray(raw.characters)
      ? 2
      : 1;

  if (Array.isArray(raw.characters)) {
    // v0.2 backup with companion characters.
    characters = sanitizeCharacters(raw.characters);
    activeCharacterId = resolveActiveCharacterId(characters, raw.activeCharacterId);
  } else if (Array.isArray(raw.lines)) {
    // v0.1 backup: one line library + one avatar becomes the default character.
    const legacySettings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    characters = [
      sanitizeCharacter(
        {
          id: DEFAULT_CHARACTER_ID,
          name: DEFAULT_CHARACTER_NAME,
          avatarUrl: legacySettings.avatarUrl,
          lines: raw.lines,
          history: raw.history,
        },
        { forceDefault: true },
      ),
    ];
    activeCharacterId = DEFAULT_CHARACTER_ID;
  } else {
    return { ok: false, error: '文件内容不完整，缺少台词。' };
  }

  return {
    ok: true,
    data: {
      settings,
      characters,
      activeCharacterId,
      sessions,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
      appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
      sourceSchemaVersion,
    },
  };
}

export function summarizeImport(data) {
  const lineCounts = Object.fromEntries(SCENE_IDS.map((scene) => [scene, 0]));
  let lines = 0;
  for (const character of data.characters) {
    for (const line of character.lines) {
      lineCounts[line.scene] = (lineCounts[line.scene] || 0) + 1;
      lines += 1;
    }
  }
  return {
    sessions: data.sessions.length,
    lines,
    lineCounts,
    characters: data.characters.length,
    exportedAt: data.exportedAt || '',
  };
}

export function mergeImport(store, imported) {
  const next = {
    ...store,
    version: STORE_VERSION,
    settings: { ...store.settings },
    characters: store.characters.map(cloneCharacter),
    activeCharacterId: store.activeCharacterId,
    sessions: store.sessions.map((session) => ({ ...session })),
    active: store.active,
  };
  const localSessionIds = new Set(store.sessions.map((session) => session.id));

  let addedLines = 0;
  let addedCharacters = 0;
  const existingIds = new Set(next.characters.map((character) => character.id));

  for (const importedCharacter of imported.characters) {
    const existing = next.characters.find((character) => character.id === importedCharacter.id);
    if (existing) {
      addedLines += mergeLinesIntoCharacter(existing, importedCharacter);
      continue;
    }
    const newCharacter = cloneCharacter(importedCharacter);
    newCharacter.builtin = false;
    if (!newCharacter.id || existingIds.has(newCharacter.id)) newCharacter.id = uid('character');
    existingIds.add(newCharacter.id);
    next.characters.push(newCharacter);
    addedCharacters += 1;
    addedLines += newCharacter.lines.length;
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
  // Local trees keep their positions; imported trees fill empty slots in the
  // same month, or simply move to the next free slot if two devices collided.
  ensureForestAssignments(next.sessions, { protectedIds: localSessionIds });

  return { store: next, addedLines, addedSessions, addedCharacters };
}

export function overwriteImport(store, imported) {
  const characters = sanitizeCharacters(imported.characters);
  const activeCharacterId = resolveActiveCharacterId(characters, imported.activeCharacterId);
  const next = {
    ...store,
    version: STORE_VERSION,
    settings: { ...imported.settings },
    characters,
    activeCharacterId,
    sessions: imported.sessions
      .map((session) => ({ ...session }))
      .sort((a, b) => a.completedAt - b.completedAt),
    active: null,
  };
  ensureForestAssignments(next.sessions);
  return { store: next, clearedActive: Boolean(store.active) };
}
