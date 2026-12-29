import { addDays, localDateKey, monthRange, startOfWeek } from './utils.js';

export function computeStats(sessions, now = Date.now()) {
  const date = new Date(now);
  const weekStart = startOfWeek(date);
  const weekEnd = addDays(weekStart, 7);
  const month = monthRange(date);
  const weekStartMs = weekStart.getTime();
  const weekEndMs = weekEnd.getTime();
  const monthStartMs = month.start.getTime();
  const monthEndMs = month.end.getTime();

  const stats = {
    week: { seconds: 0, count: 0 },
    month: { seconds: 0, count: 0 },
    total: { seconds: 0, count: 0, days: 0 },
  };
  const activeDays = new Set();

  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || typeof session !== 'object') continue;
    const seconds = Number(session.durationSeconds);
    const at = Number(session.completedAt);
    if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(at) || at <= 0) continue;

    stats.total.seconds += seconds;
    stats.total.count += 1;
    activeDays.add(localDateKey(at));

    if (at >= weekStartMs && at < weekEndMs) {
      stats.week.seconds += seconds;
      stats.week.count += 1;
    }
    if (at >= monthStartMs && at < monthEndMs) {
      stats.month.seconds += seconds;
      stats.month.count += 1;
    }
  }

  stats.total.days = activeDays.size;
  return stats;
}
