import { localMonthKey } from './utils.js';

export const FOREST_COLS = 6;
export const FOREST_ROWS = 6;
export const FOREST_CELL_COUNT = FOREST_COLS * FOREST_ROWS;

/**
 * Duration -> tree tier agreed for v0.3:
 *   < 20 min  -> 1 (15-minute tree)
 *   20–44 min -> 2 (25-minute tree)
 *   45–89 min -> 3 (1-hour tree)
 *   90–120 min -> 4 (2-hour tree)
 *   > 120 min -> 5 (2-hour-plus tree)
 */
export function tierForDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return 1;
  const minutes = value / 60;
  if (minutes < 20) return 1;
  if (minutes < 45) return 2;
  if (minutes < 90) return 3;
  if (minutes <= 120) return 4;
  return 5;
}

function rollIndex(rng, length) {
  const raw = Number(rng());
  const roll = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  return Math.min(length - 1, Math.floor(roll * length));
}

/**
 * Make sure every completed session has a stable tree slot for its month.
 * Slots already present are kept unless they are invalid or duplicated; the
 * oldest sessions are planted first. If a month already has 36 trees, later
 * sessions get treeSlot = null (still counted in stats, just no new tree).
 *
 * Missing treeSlot = not processed yet. Explicit null = already processed and
 * intentionally left empty because that month was full.
 *
 * `protectedIds` lets merge-import keep the local device's existing positions
 * when an imported session happens to claim the same slot.
 */
export function ensureForestAssignments(sessions, { protectedIds = null, rng = Math.random } = {}) {
  if (!Array.isArray(sessions)) return false;
  let changed = false;
  const groups = new Map();
  const protectedSet = protectedIds instanceof Set ? protectedIds : new Set(protectedIds || []);

  sessions.forEach((session, index) => {
    if (!session || typeof session !== 'object') return;
    const completedAt = Number(session.completedAt);
    if (!Number.isFinite(completedAt) || completedAt <= 0) return;
    const key = localMonthKey(completedAt);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ session, index, completedAt });
  });

  for (const entries of groups.values()) {
    const used = new Set();
    const pending = [];
    const isProtected = (entry) => protectedSet.has(entry.session.id);
    const ordered = entries.slice().sort((a, b) => {
      const priority = Number(isProtected(b)) - Number(isProtected(a));
      return priority || a.completedAt - b.completedAt || a.index - b.index;
    });

    for (const entry of ordered) {
      const { session } = entry;
      const raw = session.treeSlot;
      if (raw === undefined) {
        pending.push(entry);
        continue;
      }
      if (raw === null) continue;
      if (
        Number.isInteger(raw) &&
        raw >= 0 &&
        raw < FOREST_CELL_COUNT &&
        !used.has(raw)
      ) {
        used.add(raw);
        continue;
      }
      pending.push(entry);
    }

    const free = [];
    for (let slot = 0; slot < FOREST_CELL_COUNT; slot += 1) {
      if (!used.has(slot)) free.push(slot);
    }
    pending.sort((a, b) => a.completedAt - b.completedAt || a.index - b.index);
    for (const entry of pending) {
      const { session } = entry;
      if (!free.length) {
        if (session.treeSlot !== null) {
          session.treeSlot = null;
          changed = true;
        }
        continue;
      }
      const slot = free.splice(rollIndex(rng, free.length), 1)[0];
      if (session.treeSlot !== slot) {
        session.treeSlot = slot;
        changed = true;
      }
    }
  }

  return changed;
}

export function getForestForMonth(sessions, monthKey) {
  const slots = Array.from({ length: FOREST_CELL_COUNT }, () => null);
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || typeof session !== 'object') continue;
    const slot = session.treeSlot;
    if (!Number.isInteger(slot) || slot < 0 || slot >= FOREST_CELL_COUNT) continue;
    const completedAt = Number(session.completedAt);
    if (!Number.isFinite(completedAt) || completedAt <= 0) continue;
    if (localMonthKey(completedAt) !== monthKey) continue;
    if (slots[slot]) continue;
    const durationSeconds = Math.max(0, Number(session.durationSeconds) || 0);
    slots[slot] = {
      slot,
      sessionId: session.id,
      durationSeconds,
      completedAt,
      tier: tierForDuration(durationSeconds),
    };
  }
  return slots;
}

export function getForestMonthRange(sessions, now = new Date()) {
  const current = localMonthKey(now);
  let earliest = current;
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || typeof session !== 'object') continue;
    const completedAt = Number(session.completedAt);
    if (!Number.isFinite(completedAt) || completedAt <= 0) continue;
    const key = localMonthKey(completedAt);
    if (key < earliest) earliest = key;
  }
  return { earliest, current };
}

export function isMonthKey(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function resolveForestMonthKey(viewKey, sessions, now = new Date()) {
  const { earliest, current } = getForestMonthRange(sessions, now);
  if (isMonthKey(viewKey) && viewKey >= earliest && viewKey <= current) return viewKey;
  return current;
}

export function shiftMonthKey(key, delta) {
  const [year, month] = String(key).split('-').map(Number);
  const date = new Date(year, month - 1 + Number(delta), 1);
  return localMonthKey(date);
}

export function formatMonthKey(key) {
  const [year, month] = String(key).split('-').map(Number);
  return `${year}年${month}月`;
}
