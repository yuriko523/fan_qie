import { clamp } from './utils.js';

export function createRunningSession({ id, minutes, now, dialogue = null }) {
  const plannedSeconds = Math.max(1, Math.round(Number(minutes) * 60));
  return {
    id,
    plannedSeconds,
    startedAt: now,
    status: 'running',
    endsAt: now + plannedSeconds * 1000,
    dialogue,
  };
}

export function remainingMs(active, now) {
  if (!active) return 0;
  if (active.status === 'running') {
    return Math.max(0, Number(active.endsAt) - now);
  }
  return Math.max(0, Number(active.remainingMs) || 0);
}

export function plannedMs(active) {
  return active ? Number(active.plannedSeconds) * 1000 : 0;
}

export function progress(active, now) {
  const total = plannedMs(active);
  if (!total) return 0;
  return clamp(1 - remainingMs(active, now) / total, 0, 1);
}

export function elapsedMs(active, now) {
  return Math.max(0, plannedMs(active) - remainingMs(active, now));
}

export function isDue(active, now) {
  return Boolean(active && active.status === 'running' && now >= Number(active.endsAt));
}

export function pauseSession(active, now) {
  if (!active || active.status !== 'running') return active;
  const remaining = Math.max(0, Number(active.endsAt) - now);
  if (remaining <= 0) return active;
  const { endsAt: _endsAt, ...rest } = active;
  return { ...rest, status: 'paused', remainingMs: remaining };
}

export function resumeSession(active, now) {
  if (!active || active.status !== 'paused') return active;
  const remaining = Math.max(0, Number(active.remainingMs) || 0);
  const { remainingMs: _remainingMs, ...rest } = active;
  return { ...rest, status: 'running', endsAt: now + remaining };
}

export function completedSessionRecord(active) {
  return {
    id: active.id,
    durationSeconds: active.plannedSeconds,
    completedAt: active.endsAt,
  };
}
