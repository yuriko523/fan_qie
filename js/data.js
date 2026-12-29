import { clamp, uid } from './utils.js';

export const APP_NAME = '番茄小窝';
export const APP_VERSION = '0.1.0';
export const STORAGE_KEY = 'fanqie-xiaowo-v1';
export const BACKUP_APP_ID = 'fanqie-xiaowo';
export const BACKUP_SCHEMA_VERSION = 1;
export const STORE_VERSION = 1;

export const MIN_DURATION_MINUTES = 1;
export const MAX_DURATION_MINUTES = 600;
export const DEFAULT_DURATION_MINUTES = 25;
export const MIN_AVOID_REPEAT = 1;
export const MAX_AVOID_REPEAT = 20;
export const DEFAULT_AVOID_REPEAT = 5;
export const LINE_MAX_LENGTH = 240;

export const SCENES = [
  { id: 'start', name: '开始专注', hint: '每一轮开始时，自动冒一句' },
  { id: 'during', name: '专注过程中', hint: '点小头像时，随机说一句' },
  { id: 'complete', name: '完成专注', hint: '倒计时结束时，自动冒一句' },
];
export const SCENE_IDS = SCENES.map((scene) => scene.id);
export const SCENE_NAMES = Object.fromEntries(SCENES.map((scene) => [scene.id, scene.name]));

export const DEFAULT_SETTINGS = Object.freeze({
  wakeLock: true,
  sound: true,
  vibrate: true,
  avoidRepeat: DEFAULT_AVOID_REPEAT,
  avatarUrl: '',
  durationMinutes: DEFAULT_DURATION_MINUTES,
});

export const DEFAULT_LINES = Object.freeze([
  { id: 'start-1', scene: 'start', text: '好，我们开始吧。我在呢。' },
  { id: 'start-2', scene: 'start', text: '把注意力放回眼前这一件事，慢慢来。' },
  { id: 'start-3', scene: 'start', text: '深呼吸一下，然后出发。' },
  { id: 'start-4', scene: 'start', text: '这一小段时间，就交给现在的你啦。' },
  { id: 'start-5', scene: 'start', text: '准备好了，我陪你一起。' },
  { id: 'start-6', scene: 'start', text: '不用想太多，先开始就好。' },
  { id: 'start-7', scene: 'start', text: '手机放稳，我们进入专注时间。' },
  { id: 'start-8', scene: 'start', text: '新的一轮，按自己的节奏来。' },

  { id: 'during-1', scene: 'during', text: '做得不错，按自己的节奏来。' },
  { id: 'during-2', scene: 'during', text: '累的话就眨眨眼，再继续。' },
  { id: 'during-3', scene: 'during', text: '不用急，专心就好。' },
  { id: 'during-4', scene: 'during', text: '我在旁边，不打扰你。' },
  { id: 'during-5', scene: 'during', text: '走神了也没关系，拉回来就行。' },
  { id: 'during-6', scene: 'during', text: '你已经坚持了一会儿啦。' },
  { id: 'during-7', scene: 'during', text: '肩膀放松一点，呼吸放慢一点。' },
  { id: 'during-8', scene: 'during', text: '此刻只做这一件事，就很好。' },
  { id: 'during-9', scene: 'during', text: '我在这儿，安安静静陪你。' },
  { id: 'during-10', scene: 'during', text: '就算慢一点，也是在往前走。' },
  { id: 'during-11', scene: 'during', text: '记得坐直一点，别太靠近屏幕。' },
  { id: 'during-12', scene: 'during', text: '认真的样子，挺好看的。' },

  { id: 'complete-1', scene: 'complete', text: '完成啦！辛苦你了。' },
  { id: 'complete-2', scene: 'complete', text: '这一轮收工，做得很好。' },
  { id: 'complete-3', scene: 'complete', text: '太棒了，记得伸个懒腰。' },
  { id: 'complete-4', scene: 'complete', text: '又认真度过了一段时间，给自己一点掌声。' },
  { id: 'complete-5', scene: 'complete', text: '结束啦，剩下的交给时间。' },
  { id: 'complete-6', scene: 'complete', text: '你今天也好好生活了。' },
  { id: 'complete-7', scene: 'complete', text: '完成！起来动一动吧。' },
  { id: 'complete-8', scene: 'complete', text: '这一轮很棒，休息一下眼睛。' },
  { id: 'complete-9', scene: 'complete', text: '说到做到，你真的很可靠。' },
  { id: 'complete-10', scene: 'complete', text: '辛苦啦，喝口水，慢慢来。' },
]);

export function defaultStore() {
  return {
    version: STORE_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    lines: DEFAULT_LINES.map((line) => ({ ...line })),
    history: { start: [], during: [], complete: [] },
    sessions: [],
    active: null,
  };
}

export function sanitizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const duration = Number(source.durationMinutes);
  const avoidRepeat = Number(source.avoidRepeat);
  const avatarUrl = typeof source.avatarUrl === 'string' ? source.avatarUrl.trim().slice(0, 2048) : '';
  return {
    wakeLock: typeof source.wakeLock === 'boolean' ? source.wakeLock : DEFAULT_SETTINGS.wakeLock,
    sound: typeof source.sound === 'boolean' ? source.sound : DEFAULT_SETTINGS.sound,
    vibrate: typeof source.vibrate === 'boolean' ? source.vibrate : DEFAULT_SETTINGS.vibrate,
    avoidRepeat: Number.isFinite(avoidRepeat)
      ? clamp(Math.round(avoidRepeat), MIN_AVOID_REPEAT, MAX_AVOID_REPEAT)
      : DEFAULT_SETTINGS.avoidRepeat,
    avatarUrl,
    durationMinutes: Number.isFinite(duration)
      ? clamp(Math.round(duration), MIN_DURATION_MINUTES, MAX_DURATION_MINUTES)
      : DEFAULT_SETTINGS.durationMinutes,
  };
}

export function sanitizeLines(raw, { fallbackToDefault = false } = {}) {
  let source = Array.isArray(raw) ? raw : null;
  if (source === null) {
    source = fallbackToDefault ? DEFAULT_LINES : [];
  }
  const result = [];
  const seenIds = new Set();
  const seenTexts = new Set();
  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const scene = SCENE_IDS.includes(item.scene) ? item.scene : null;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, LINE_MAX_LENGTH) : '';
    if (!scene || !text) continue;
    const textKey = `${scene}\u0000${text}`;
    if (seenTexts.has(textKey)) continue;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : uid('line');
    if (seenIds.has(id)) id = uid('line');
    seenIds.add(id);
    seenTexts.add(textKey);
    result.push({ id, scene, text });
  }
  return result;
}

export function sanitizeHistory(raw, lines = null) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const validIds = Array.isArray(lines) ? new Set(lines.map((line) => line.id)) : null;
  const result = {};
  for (const scene of SCENE_IDS) {
    const list = Array.isArray(source[scene]) ? source[scene] : [];
    const seen = new Set();
    const cleaned = [];
    for (const id of list) {
      if (typeof id !== 'string' || seen.has(id)) continue;
      if (validIds && !validIds.has(id)) continue;
      seen.add(id);
      cleaned.push(id);
      if (cleaned.length >= 50) break;
    }
    result[scene] = cleaned;
  }
  return result;
}

export function sanitizeSessions(raw) {
  if (!Array.isArray(raw)) return [];
  const result = [];
  const seenIds = new Set();
  const seenRecords = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const duration = Number(item.durationSeconds);
    if (!Number.isFinite(duration) || duration <= 0) continue;
    let completedAt = Number(item.completedAt);
    if (!Number.isFinite(completedAt) && typeof item.completedAt === 'string') {
      completedAt = Date.parse(item.completedAt);
    }
    if (!Number.isFinite(completedAt) || completedAt <= 0) continue;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : uid('session');
    if (seenIds.has(id)) continue;
    const recordKey = `${Math.round(duration)}@${Math.round(completedAt)}`;
    if (seenRecords.has(recordKey)) continue;
    seenIds.add(id);
    seenRecords.add(recordKey);
    result.push({
      id,
      durationSeconds: Math.max(1, Math.round(duration)),
      completedAt: Math.round(completedAt),
    });
  }
  return result.sort((a, b) => a.completedAt - b.completedAt);
}

export function sanitizeActive(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const plannedSeconds = Number(raw.plannedSeconds);
  const startedAt = Number(raw.startedAt);
  if (!Number.isFinite(plannedSeconds) || plannedSeconds <= 0) return null;
  if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : uid('focus');
  const status = raw.status === 'paused' ? 'paused' : raw.status === 'running' ? 'running' : null;
  if (!status) return null;
  let dialogue = null;
  if (raw.dialogue && typeof raw.dialogue === 'object' && typeof raw.dialogue.text === 'string') {
    const text = raw.dialogue.text.trim().slice(0, LINE_MAX_LENGTH);
    const scene = SCENE_IDS.includes(raw.dialogue.scene) ? raw.dialogue.scene : null;
    if (text && scene) dialogue = { scene, text };
  }
  if (status === 'running') {
    const endsAt = Number(raw.endsAt);
    if (!Number.isFinite(endsAt) || endsAt <= 0) return null;
    return {
      id,
      plannedSeconds,
      startedAt,
      status,
      endsAt,
      dialogue,
    };
  }
  const remainingMs = Number(raw.remainingMs);
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return null;
  return {
    id,
    plannedSeconds,
    startedAt,
    status,
    remainingMs,
    dialogue,
  };
}

export function loadStore() {
  const base = defaultStore();
  let rawText = null;
  try {
    rawText = localStorage.getItem(STORAGE_KEY);
  } catch {
    return base;
  }
  if (!rawText) return base;
  try {
    const raw = JSON.parse(rawText);
    if (!raw || typeof raw !== 'object') return base;
    const lines = sanitizeLines(raw.lines, { fallbackToDefault: true });
    return {
      version: STORE_VERSION,
      settings: sanitizeSettings(raw.settings),
      lines,
      history: sanitizeHistory(raw.history, lines),
      sessions: sanitizeSessions(raw.sessions),
      active: sanitizeActive(raw.active),
    };
  } catch {
    return base;
  }
}

export function saveStore(store) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}
