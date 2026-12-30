import { LINE_MAX_LENGTH, SCENE_IDS } from './data.js';
import { uid } from './utils.js';

export const IMPORT_FORMAT_HINT =
  '需要 [开始专注]、[专注过程中]、[完成专注] 这样的分类标题。';

const HEADER_ALIASES = new Map([
  ['开始专注', 'start'],
  ['专注开始', 'start'],
  ['专注过程中', 'during'],
  ['专注中', 'during'],
  ['完成专注', 'complete'],
  ['专注结束', 'complete'],
]);

/**
 * Strict-ish txt format:
 *   [开始专注]
 *   台词一
 *   台词二
 *   [专注过程中]
 *   ...
 *
 * Blank lines are ignored. One non-empty line is one line of dialogue.
 * If the file has no known section headers, nothing is imported.
 */
export function parseDialogueTxt(input) {
  if (typeof input !== 'string') {
    return { ok: false, code: 'empty', error: '文件是空的。' };
  }
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) {
    return { ok: false, code: 'empty', error: '文件是空的。' };
  }

  const sections = { start: [], during: [], complete: [] };
  const seenHeaders = new Set();
  let current = null;
  const rawLines = text.split('\n');

  for (let index = 0; index < rawLines.length; index += 1) {
    const lineNumber = index + 1;
    const trimmed = rawLines[index].trim();
    if (!trimmed) continue;

    const looksLikeHeader = /^[\[【].*[\]】]$/.test(trimmed);
    if (looksLikeHeader) {
      const match = trimmed.match(/^[\[【]\s*(.*?)\s*[\]】]$/);
      const label = (match?.[1] || '').replace(/\s+/g, '');
      const scene = HEADER_ALIASES.get(label);
      if (!scene) {
        return {
          ok: false,
          code: 'bad-header',
          error: `第 ${lineNumber} 行的分类标题不认识。${IMPORT_FORMAT_HINT}`,
        };
      }
      current = scene;
      seenHeaders.add(scene);
      continue;
    }

    if (!current) {
      return {
        ok: false,
        code: 'no-header',
        error: `格式不对，没有导入。${IMPORT_FORMAT_HINT}`,
      };
    }
    if (trimmed.length > LINE_MAX_LENGTH) {
      return {
        ok: false,
        code: 'too-long',
        error: `第 ${lineNumber} 行太长了（最多 ${LINE_MAX_LENGTH} 个字），没有导入。`,
      };
    }
    sections[current].push(trimmed);
  }

  if (!seenHeaders.size) {
    return {
      ok: false,
      code: 'no-header',
      error: `格式不对，没有导入。${IMPORT_FORMAT_HINT}`,
    };
  }
  const total = SCENE_IDS.reduce((sum, scene) => sum + sections[scene].length, 0);
  if (!total) {
    return { ok: false, code: 'empty', error: '文件里没有台词。' };
  }
  return { ok: true, sections, total };
}

export function mergeImportedLines(existingLines, sections) {
  const nextLines = (Array.isArray(existingLines) ? existingLines : []).map((line) => ({ ...line }));
  const existingKeys = new Set(nextLines.map((line) => `${line.scene}\u0000${line.text}`));
  const added = { start: 0, during: 0, complete: 0 };
  let duplicates = 0;
  let totalAdded = 0;

  for (const scene of SCENE_IDS) {
    for (const text of sections?.[scene] || []) {
      const key = `${scene}\u0000${text}`;
      if (existingKeys.has(key)) {
        duplicates += 1;
        continue;
      }
      existingKeys.add(key);
      nextLines.push({ id: uid('line'), scene, text });
      added[scene] += 1;
      totalAdded += 1;
    }
  }
  return { lines: nextLines, added, duplicates, totalAdded };
}
