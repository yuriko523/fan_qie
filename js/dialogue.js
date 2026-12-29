/**
 * Draw one line for a scene.
 * Recent ids are newest-first. Lines in the last `avoidCount` draws are skipped.
 * If the pool is too small to satisfy that, avoid at least an immediate repeat.
 */
export function drawLine(lines, scene, recentIds = [], avoidCount = 5, rng = Math.random) {
  const pool = (Array.isArray(lines) ? lines : []).filter(
    (line) => line && line.scene === scene && typeof line.text === 'string' && line.text.trim(),
  );
  const history = Array.isArray(recentIds)
    ? recentIds.filter((id) => typeof id === 'string')
    : [];
  if (!pool.length) return { line: null, recentIds: history };

  const avoid = Math.max(0, Math.floor(Number(avoidCount) || 0));
  const recentSet = new Set(history.slice(0, avoid));
  let candidates = pool.filter((line) => !recentSet.has(line.id));

  if (!candidates.length) {
    const lastId = history[0];
    candidates = pool.filter((line) => line.id !== lastId);
  }
  if (!candidates.length) candidates = pool;

  const roll = Number(rng());
  const safeRoll = Number.isFinite(roll) ? Math.min(0.999999, Math.max(0, roll)) : 0;
  const line = candidates[Math.floor(safeRoll * candidates.length)];
  const nextHistory = [
    line.id,
    ...history.filter((id) => id !== line.id),
  ].slice(0, 50);
  return { line, recentIds: nextHistory };
}
