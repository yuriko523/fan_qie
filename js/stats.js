import { addDays, localDateKey, monthRange, startOfDay, startOfWeek } from './utils.js';

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

export function computeStats(sessions, now = Date.now()) {
  const date = new Date(now);
  const dayStart = startOfDay(date);
  const dayEnd = addDays(dayStart, 1);
  const weekStart = startOfWeek(date);
  const weekEnd = addDays(weekStart, 7);
  const month = monthRange(date);
  const nowKey = localDateKey(date);

  const todayStartMs = dayStart.getTime();
  const todayEndMs = dayEnd.getTime();
  const weekStartMs = weekStart.getTime();
  const weekEndMs = weekEnd.getTime();
  const monthStartMs = month.start.getTime();
  const monthEndMs = month.end.getTime();

  const weekDays = WEEKDAY_LABELS.map((label, index) => {
    const day = addDays(weekStart, index);
    return {
      label,
      date: day,
      isToday: localDateKey(day) === nowKey,
      seconds: 0,
      count: 0,
    };
  });

  const stats = {
    today: { seconds: 0, count: 0 },
    week: { seconds: 0, count: 0 },
    month: { seconds: 0, count: 0 },
    total: { seconds: 0, count: 0, days: 0 },
    weekDays,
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

    if (at >= todayStartMs && at < todayEndMs) {
      stats.today.seconds += seconds;
      stats.today.count += 1;
    }
    if (at >= weekStartMs && at < weekEndMs) {
      stats.week.seconds += seconds;
      stats.week.count += 1;
      const weekdayIndex = (new Date(at).getDay() + 6) % 7;
      weekDays[weekdayIndex].seconds += seconds;
      weekDays[weekdayIndex].count += 1;
    }
    if (at >= monthStartMs && at < monthEndMs) {
      stats.month.seconds += seconds;
      stats.month.count += 1;
    }
  }

  stats.total.days = activeDays.size;
  return stats;
}
