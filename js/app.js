import {
  APP_NAME,
  APP_VERSION,
  CHARACTER_NAME_MAX_LENGTH,
  DEFAULT_CHARACTER_ID,
  LINE_MAX_LENGTH,
  MAX_AVOID_REPEAT,
  MAX_DURATION_MINUTES,
  MIN_AVOID_REPEAT,
  MIN_DURATION_MINUTES,
  SCENES,
  SCENE_IDS,
  SCENE_NAMES,
  THEMES,
  THEME_IDS,
  loadStore,
  sanitizeCharacter,
  saveStore,
} from './data.js';
import {
  completedSessionRecord,
  createRunningSession,
  isDue,
  pauseSession,
  progress,
  remainingMs,
  resumeSession,
} from './timer.js';
import { drawLine } from './dialogue.js';
import { computeStats } from './stats.js';
import {
  buildBackup,
  mergeImport,
  normalizeBackup,
  overwriteImport,
  summarizeImport,
} from './backup.js';
import { mergeImportedLines, parseDialogueTxt } from './importer.js';
import {
  ensureForestAssignments,
  formatMonthKey,
  getForestForMonth,
  getForestMonthRange,
  resolveForestMonthKey,
  shiftMonthKey,
} from './forest.js';
import {
  escapeHtml,
  formatClock,
  formatDecimalHours,
  formatHistoryDuration,
  formatHomeDate,
  formatLocalDateTime,
  formatMinutes,
  greetingFor,
  isValidImageUrl,
  uid,
} from './utils.js';

const ROUTES = ['home', 'focus', 'forest', 'stats', 'settings', 'lines', 'characters'];
const PRIMARY_TABS = ['forest', 'stats', 'settings'];
const DEFAULT_AVATAR = './assets/avatar-default.svg';
const RING_RADIUS = 132;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const SPEECH_TYPE_MS = 45;
const SPEECH_TYPE_MAX_MS = 4000;
const SPEECH_HOLD_MS = 5000;
const SPEECH_FADE_MS = 400;
const THEME_COLORS = { cream: '#FAF4E8', minimal: '#F2F1EE' };
const FOREST_GRASS_IMAGE = './assets/forest/grass-block.png';
// The ranges here mirror tierForDuration() in forest.js and are also shown in
// the info dialog, so keep them in sync if the tree tiers ever change.
const FOREST_TREE_TIERS = [
  { tier: 1, name: '15 分钟树', range: '不到 20 分钟', image: './assets/forest/tree-15.png' },
  { tier: 2, name: '25 分钟树', range: '20–44 分钟', image: './assets/forest/tree-25.png' },
  { tier: 3, name: '1 小时树', range: '45–89 分钟', image: './assets/forest/tree-60.png' },
  { tier: 4, name: '2 小时树', range: '90–120 分钟', image: './assets/forest/tree-120.png' },
  { tier: 5, name: '2 小时以上树', range: '超过 120 分钟', image: './assets/forest/tree-120plus.png' },
];
const FOREST_TREE_IMAGES = Object.fromEntries(
  FOREST_TREE_TIERS.map((item) => [item.tier, item.image]),
);
const FOREST_TILE_W = 160;
const FOREST_TILE_H = 78;
const FOREST_COLS = 6;
const FOREST_ROWS = 6;
const PRESETS = [
  { minutes: 15, num: '15', unit: '分钟', tag: '短一点' },
  { minutes: 25, num: '25', unit: '分钟', tag: '刚刚好' },
  { minutes: 60, num: '1', unit: '小时', tag: '沉浸一会儿' },
  { minutes: 120, num: '2', unit: '小时', tag: '深度专注' },
];
const NAV_ITEMS = [
  { route: 'forest', label: '森林', icon: 'tree' },
  { route: 'stats', label: '统计', icon: 'chart' },
  { route: 'settings', label: '设置', icon: 'sliders' },
];
const SPRIG_SVG = `
  <svg class="circle-sprig" viewBox="0 0 72 42" aria-hidden="true">
    <path d="M34 37C26 25 16 21 4 22c5 10 15 16 28 16Z" fill="#4F6750"/>
    <path d="M36 36c2-12 12-21 28-23-1 13-12 22-28 23Z" fill="#70886A"/>
    <path d="M35 38c1-8 2-15 5-22" fill="none" stroke="#3E5542" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M33 38c-1-5-2-9-5-13" fill="none" stroke="#3E5542" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`;
const prefersReducedMotion =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;

let store = loadStore();
let route = 'home';
let linesScene = 'start';
let celebration = null;
let wakeLock = null;
let wakeLockPending = false;
let audioCtx = null;
let deferredInstallPrompt = null;
let lastDocumentTitle = '';
let storagePersistRequested = false;
let speechFrame = null;
let speechAnnouncedKey = '';
let swRegistration = null;
let hadServiceWorkerController = false;
let forestMonthKey = null;

/* ------------------------------------------------------------------ */
/* Characters, avatar and theme helpers                               */
/* ------------------------------------------------------------------ */

function getActiveCharacter() {
  let character = store.characters.find((item) => item.id === store.activeCharacterId);
  if (!character) {
    character = store.characters.find((item) => item.builtin) || store.characters[0];
    if (character) store.activeCharacterId = character.id;
  }
  return character;
}

function clearActiveDialogue() {
  if (store.active?.dialogue) store.active.dialogue = null;
}

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function applyTheme(theme = store.settings.theme) {
  const normalized = theme === 'minimal' ? 'minimal' : 'cream';
  document.documentElement.dataset.theme = normalized;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[normalized]);
}

function setTheme(theme) {
  if (!THEME_IDS.includes(theme) || store.settings.theme === theme) return;
  store.settings.theme = theme;
  persist();
  applyTheme(theme);
  document.querySelectorAll('[data-action="set-theme"]').forEach((button) => {
    const active = button.dataset.theme === theme;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
  });
}

function initialAvatarDataUri(name) {
  const initial = Array.from(String(name).trim())[0] || '?';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="60" fill="#E5E7E0"/><text x="60" y="78" text-anchor="middle" font-family="Arial, sans-serif" font-size="52" font-weight="600" fill="#586355">${escapeHtml(initial)}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function avatarFor(character, alt = '') {
  const builtin = Boolean(character?.builtin);
  const name = character?.name || '';
  const fallback = builtin ? DEFAULT_AVATAR : initialAvatarDataUri(name);
  let src = fallback;
  let custom = false;
  if (character?.avatarUrl) {
    src = character.avatarUrl;
    custom = true;
  }
  return `<img class="avatar-img" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" draggable="false"${
    custom
      ? ` data-custom-avatar="true" data-fallback-src="${escapeHtml(fallback)}"`
      : ''
  }>`;
}

/* ------------------------------------------------------------------ */
/* Shared view helpers                                                 */
/* ------------------------------------------------------------------ */

function icon(name, extraClass = '') {
  return `<svg class="icon ${extraClass}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function bottomNav(active) {
  return `<nav class="bottom-nav" aria-label="主要导航">
    ${NAV_ITEMS.map(
      (item) => `<button class="nav-item" type="button" data-action="open-tab" data-route="${item.route}"${
        active === item.route ? ' aria-current="page"' : ''
      }>${icon(item.icon)}<span>${item.label}</span></button>`,
    ).join('')}
  </nav>`;
}

function pageTop() {
  return `<div class="page-top-row">
    <button class="icon-btn" type="button" data-action="go-back" aria-label="返回首页">${icon('arrow-left')}</button>
    <span class="page-mark" aria-hidden="true">${icon('sprout')}</span>
  </div>`;
}

function secondaryTop(action, markIcon, backLabel) {
  return `<div class="page-top-row">
    <button class="icon-btn" type="button" data-action="${action}" aria-label="${backLabel}">${icon('arrow-left')}</button>
    <span class="page-mark" aria-hidden="true">${icon(markIcon)}</span>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Home, focus and completion                                          */
/* ------------------------------------------------------------------ */

function homePage(now = new Date()) {
  const active = store.active;
  const hasActive = Boolean(active);
  const isRunning = active?.status === 'running';
  const duration = store.settings.durationMinutes;

  let chip;
  let action = 'start-session';
  let label = '开始';
  let aria = `开始 ${formatMinutes(duration)} 专注`;
  let extra = '';

  if (hasActive) {
    chip = `<div class="time-chip is-static">
      ${icon(isRunning ? 'clock' : 'pause')}
      <span>${isRunning ? '进行中' : '已暂停'} · ${formatClock(remainingMs(active, Date.now()))}</span>
    </div>`;
    action = 'resume-paused';
    label = '继续';
    aria = '继续专注';
    extra = `<button class="quiet-link" type="button" data-action="abandon-paused">${icon('close')} 放弃这一轮</button>`;
  } else {
    chip = `<button class="time-chip" type="button" data-action="open-time-picker" aria-label="选择专注时长，当前 ${formatMinutes(duration)}">
      ${icon('clock')}
      <span>${formatMinutes(duration)}</span>
      ${icon('chevron-down', 'icon-xs')}
    </button>`;
  }

  return `<main class="screen home-screen">
    <header class="home-top">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">${icon('leaf')}</span>
        <span class="brand-name">${APP_NAME}</span>
      </div>
      <span class="home-date">${formatHomeDate(now)}</span>
    </header>
    <section class="home-main" aria-label="开始专注">
      <p class="home-greeting">${greetingFor(now)}，今天也慢慢来。</p>
      <div class="start-circle${hasActive ? ' is-paused' : ''}">
        ${chip}
        <button class="start-go" type="button" data-action="${action}" aria-label="${escapeHtml(aria)}">
          <span class="start-word">${label}</span>
        </button>
        ${SPRIG_SVG}
      </div>
      ${extra}
    </section>
    ${bottomNav(null)}
  </main>`;
}

function dialogueSlotMarkup() {
  return `<div class="dialogue-slot" id="dialogue-slot" aria-hidden="true">
      <p class="dialogue-text" id="dialogue-text"></p>
    </div>
    <p class="sr-only" id="speech-live" role="status" aria-live="polite"></p>`;
}

function focusPage() {
  if (celebration) return completionPage();
  const active = store.active;
  if (!active) return '';
  const character = getActiveCharacter();

  const running = active.status === 'running';
  const now = Date.now();
  const remaining = remainingMs(active, now);
  const ratio = progress(active, now);
  const timeText = formatClock(remaining);

  return `<main class="screen focus-screen" data-status="${active.status}">
    <header class="focus-top">
      <button class="icon-btn" type="button" data-action="focus-back" aria-label="${running ? '暂停并返回首页' : '返回首页'}">${icon('arrow-left')}</button>
      <div class="focus-status ${running ? 'is-running' : 'is-paused'}">
        <span class="status-dot" aria-hidden="true"></span>${running ? '专注中' : '已暂停'}
      </div>
      <span class="focus-top-spacer" aria-hidden="true"></span>
    </header>
    <div class="focus-main">
      <div class="timer-ring-wrap${running ? '' : ' is-paused'}">
        <svg class="timer-ring" viewBox="0 0 320 320" aria-hidden="true">
          <circle class="ring-track" cx="160" cy="160" r="${RING_RADIUS}"></circle>
          <circle class="ring-progress" id="ring-progress" cx="160" cy="160" r="${RING_RADIUS}"
            transform="rotate(-90 160 160)"
            style="stroke-dasharray:${RING_CIRCUMFERENCE.toFixed(2)};stroke-dashoffset:${(RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2)}"></circle>
          <g id="ring-marker" class="ring-marker" transform="rotate(${(ratio * 360).toFixed(2)} 160 160)">
            <circle class="ring-dot" cx="160" cy="${160 - RING_RADIUS}" r="8"></circle>
          </g>
        </svg>
        <div class="timer-core">
          <div class="timer-time${timeText.length > 5 ? ' is-long' : ''}" id="timer-time" role="timer" aria-live="off">${timeText}</div>
          <div class="timer-actions">
            <div class="control-item">
              <button class="round-control" type="button" data-action="toggle-pause" aria-label="${running ? '暂停专注' : '继续专注'}">
                ${icon(running ? 'pause' : 'play')}
              </button>
              <span class="control-label">${running ? '暂停' : '继续'}</span>
            </div>
            <div class="control-item">
              <button class="round-control round-stop" type="button" data-action="stop-session" aria-label="结束本次专注">
                ${icon('stop')}
              </button>
              <span class="control-label">结束</span>
            </div>
          </div>
        </div>
      </div>
      <section class="companion" aria-label="陪伴">
        <button class="avatar-btn" type="button" data-action="companion-click" aria-label="点小头像，听我说句话">
          <span class="avatar-frame">${avatarFor(character)}</span>
        </button>
        ${dialogueSlotMarkup()}
      </section>
    </div>
  </main>`;
}

function completionPage() {
  const item = celebration;
  const character = getActiveCharacter();
  const petals = [1, 2, 3, 4, 5, 6, 7]
    .map((index) => `<span class="petal petal-${index}" aria-hidden="true"></span>`)
    .join('');
  return `<main class="screen complete-screen">
    <div class="complete-main">
      <div class="complete-badge" aria-hidden="true">
        ${petals}
        <span class="complete-badge-inner">${icon('check')}</span>
      </div>
      <h1 class="complete-title">专注完成</h1>
      <p class="complete-summary">刚刚好，认真了 <strong>${formatMinutes(item.durationSeconds / 60)}</strong>。</p>
      <section class="complete-companion" aria-label="陪伴">
        <div class="avatar-static"><span class="avatar-frame">${avatarFor(character)}</span></div>
        ${dialogueSlotMarkup()}
      </section>
      <div class="complete-actions">
        <button class="btn btn-primary" type="button" data-action="complete-home">回到主页</button>
        <button class="btn btn-secondary" type="button" data-action="complete-again">再来一轮</button>
      </div>
    </div>
  </main>`;
}

/* ------------------------------------------------------------------ */
/* Forest placeholder, stats, settings, line library, characters       */
/* ------------------------------------------------------------------ */

function forestSceneMarkup(slots, monthLabel, treeCount) {
  const parts = [];
  for (let total = 0; total <= FOREST_COLS + FOREST_ROWS - 2; total += 1) {
    for (let i = Math.max(0, total - (FOREST_ROWS - 1)); i <= Math.min(FOREST_COLS - 1, total); i += 1) {
      const j = total - i;
      const x = (i - j) * FOREST_TILE_W;
      const y = (i + j) * FOREST_TILE_H;
      parts.push(
        `<image class="forest-ground" href="${FOREST_GRASS_IMAGE}" x="${x}" y="${y}" width="512" height="512" draggable="false"/>`,
      );
      const tree = slots[j * FOREST_COLS + i];
      if (tree) {
        parts.push(
          `<image class="forest-tree" href="${FOREST_TREE_IMAGES[tree.tier]}" x="${x}" y="${y}" width="512" height="512" draggable="false"/>`,
        );
      }
    }
  }
  const label = `${monthLabel}的森林，共 ${treeCount} 棵树`;
  return `<svg class="forest-scene" viewBox="-728 0 1968 1300" role="img" aria-label="${escapeHtml(label)}">${parts.join('')}</svg>`;
}

function forestPage(now = new Date()) {
  const range = getForestMonthRange(store.sessions, now);
  forestMonthKey = resolveForestMonthKey(forestMonthKey, store.sessions, now);
  const slots = getForestForMonth(store.sessions, forestMonthKey);
  const treeCount = slots.filter(Boolean).length;
  const label = formatMonthKey(forestMonthKey);
  const isCurrent = forestMonthKey === range.current;
  const canPrev = forestMonthKey > range.earliest;
  const canNext = forestMonthKey < range.current;

  return `<main class="screen page-screen forest-screen">
    ${pageTop()}
    <div class="forest-heading">
      <h1 class="page-title">森林</h1>
      <button class="icon-btn forest-info-btn" type="button" data-action="forest-info" aria-label="查看五种树对应的时长" aria-haspopup="dialog">${icon('info')}</button>
    </div>
    <p class="page-lead">每个月，都会有一片自己的小森林。</p>
    <div class="forest-month-nav">
      <button class="icon-btn forest-nav-btn" type="button" data-action="forest-prev-month" aria-label="上个月"${canPrev ? '' : ' disabled'}>${icon('chevron-left')}</button>
      <div class="forest-month-label">
        <span>${label}</span>
        ${isCurrent ? '<span class="forest-month-badge">本月</span>' : ''}
      </div>
      <button class="icon-btn forest-nav-btn" type="button" data-action="forest-next-month" aria-label="下个月"${canNext ? '' : ' disabled'}>${icon('chevron-right')}</button>
    </div>
    <div class="forest-fill">
      <section class="forest-stage" aria-label="${escapeHtml(label)}的森林">
        ${forestSceneMarkup(slots, label, treeCount)}
      </section>
      <div class="forest-status">
        <span>已种 <strong>${treeCount}</strong> / 36 棵</span>
      </div>
    </div>
    ${bottomNav('forest')}
  </main>`;
}

function openForestInfo() {
  const titleId = uid('dialog-title');
  const descId = uid('dialog-desc');
  const dialog = document.createElement('dialog');
  dialog.className = 'modal-dialog forest-info-dialog';
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.setAttribute('aria-describedby', descId);
  const rows = FOREST_TREE_TIERS.map(
    (item) => `<li class="forest-tier-row">
      <span class="forest-tier-art"><img src="${item.image}" alt="" width="48" height="48" draggable="false"></span>
      <span class="forest-tier-copy">
        <strong class="forest-tier-name">${escapeHtml(item.name)}</strong>
        <span class="forest-tier-range">${escapeHtml(item.range)}</span>
      </span>
    </li>`,
  ).join('');
  dialog.innerHTML = `<div class="modal-card forest-info-card">
    <div class="forest-info-head">
      <h2 class="modal-title" id="${titleId}">树的时长对照</h2>
      <button class="forest-info-close" type="button" data-forest-info-close aria-label="关闭">${icon('close')}</button>
    </div>
    <p class="modal-sub" id="${descId}">这一轮专注了多久，就种下哪一棵。</p>
    <ul class="forest-tier-list" aria-label="五种树与对应的时长">${rows}</ul>
    <div class="modal-actions">
      <button class="btn btn-primary btn-wide" type="button" data-forest-info-ok>知道了</button>
    </div>
  </div>`;
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    closeDialog(dialog);
  };
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    finish();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) finish();
  });
  const closeButton = dialog.querySelector('[data-forest-info-close]');
  const okButton = dialog.querySelector('[data-forest-info-ok]');
  closeButton?.addEventListener('click', finish);
  okButton?.addEventListener('click', finish);
  mountDialog(dialog);
  okButton?.focus();
}

function statsPage(now = new Date()) {
  const stats = computeStats(store.sessions, now.getTime());
  const maxDay = Math.max(...stats.weekDays.map((day) => day.seconds), 0);
  const todayValue = formatMinutes(stats.today.seconds / 60);
  const chartLabel = `本周专注趋势：${stats.weekDays
    .map((day) => `周${day.label} ${formatMinutes(day.seconds / 60)}`)
    .join('，')}`;

  return `<main class="screen page-screen stats-screen">
    ${pageTop()}
    <h1 class="page-title">专注统计</h1>
    <p class="page-lead">每一次专注，都算数。</p>
    <section class="stats-board" aria-label="专注统计">
      <article class="today-card">
        <div class="stat-label">今日专注</div>
        <div class="today-value${todayValue.length > 6 ? ' is-long' : ''}">${todayValue}</div>
        <div class="today-foot">完成 ${stats.today.count} 个番茄钟</div>
      </article>
      <div class="summary-tiles">
        <article class="summary-tile tile-week">
          <div class="stat-label">本周累计</div>
          <div class="summary-value">${formatDecimalHours(stats.week.seconds)}</div>
        </article>
        <article class="summary-tile tile-month">
          <div class="stat-label">本月累计</div>
          <div class="summary-value">${formatDecimalHours(stats.month.seconds)}</div>
        </article>
      </div>
      <h2 class="trend-title">本周专注趋势</h2>
      <div class="trend-chart${maxDay > 0 ? '' : ' is-empty'}" role="img" aria-label="${escapeHtml(chartLabel)}">
        ${stats.weekDays
          .map((day) => {
            const height = maxDay > 0 ? (day.seconds / maxDay) * 100 : 0;
            return `<div class="trend-day${day.isToday ? ' is-today' : ''}${day.seconds > 0 ? ' has-data' : ''}">
              <div class="trend-bar-wrap">${
                day.seconds > 0
                  ? `<span class="trend-bar" style="height:${Math.max(5, height).toFixed(1)}%"></span>`
                  : ''
              }</div>
              <span class="trend-label">${day.label}</span>
            </div>`;
          })
          .join('')}
      </div>
      <div class="stats-divider"></div>
      <div class="history-rows">
        <div class="history-row">
          <span>历史累计专注</span>
          <strong>${formatHistoryDuration(stats.total.seconds)}</strong>
        </div>
        <div class="history-row">
          <span>累计完成番茄钟</span>
          <strong>${stats.total.count} 个</strong>
        </div>
      </div>
    </section>
    ${bottomNav('stats')}
  </main>`;
}

function toggleRow(key, name) {
  const checked = Boolean(store.settings[key]);
  return `<div class="setting-row">
    <div class="setting-copy">
      <div class="setting-name">${name}</div>
    </div>
    <button class="switch${checked ? ' is-on' : ''}" type="button" role="switch" aria-checked="${checked}" aria-label="${name}" data-action="toggle-setting" data-key="${key}">
      <span class="switch-knob"></span>
    </button>
  </div>`;
}

function actionRow(action, iconName, title, meta = '') {
  return `<button class="action-row" type="button" data-action="${action}">
    <span class="row-icon">${icon(iconName)}</span>
    <span class="setting-copy">
      <span class="setting-name">${title}</span>
    </span>
    ${meta ? `<span class="row-meta">${escapeHtml(meta)}</span>` : ''}
    ${icon('chevron-right', 'row-chevron')}
  </button>`;
}

function themeRow() {
  return `<div class="setting-row theme-row">
    <div class="setting-copy">
      <div class="setting-name">主题</div>
    </div>
    <div class="segmented theme-segmented" role="radiogroup" aria-label="主题">
      ${THEMES.map(
        (theme) => `<button class="seg-btn${store.settings.theme === theme.id ? ' is-active' : ''}" type="button" role="radio" aria-checked="${store.settings.theme === theme.id}" data-action="set-theme" data-theme="${theme.id}">${theme.name}</button>`,
      ).join('')}
    </div>
  </div>`;
}

function settingsPage() {
  const character = getActiveCharacter();
  const lineCount = character.lines.length;
  const canInstall = !isStandalone() && Boolean(deferredInstallPrompt);
  return `<main class="screen page-screen settings-screen">
    ${pageTop()}
    <h1 class="page-title">设置</h1>
    <p class="page-lead">按你喜欢的方式，慢慢来。</p>

    <h2 class="section-label">专注</h2>
    <section class="card">
      ${toggleRow('wakeLock', '屏幕常亮')}
      ${toggleRow('sound', '完成提示音')}
      ${toggleRow('vibrate', '完成震动')}
    </section>

    <h2 class="section-label">陪伴</h2>
    <section class="card">
      <button class="action-row character-row" type="button" data-action="open-characters">
        <span class="row-avatar"><span class="avatar-frame avatar-frame-sm">${avatarFor(character)}</span></span>
        <span class="setting-copy">
          <span class="setting-name">陪伴角色</span>
        </span>
        <span class="row-meta">${escapeHtml(character.name)}</span>
        ${icon('chevron-right', 'row-chevron')}
      </button>
      ${actionRow('open-lines', 'quote', '台词库', `${lineCount} 句`)}
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-name">台词防重复</div>
        </div>
        <label class="repeat-control">最近
          <input type="number" min="${MIN_AVOID_REPEAT}" max="${MAX_AVOID_REPEAT}" step="1" inputmode="numeric" value="${store.settings.avoidRepeat}" data-setting="avoidRepeat" aria-label="防重复句数">
          句
        </label>
      </div>
    </section>

    <h2 class="section-label">外观</h2>
    <section class="card">
      ${themeRow()}
    </section>

    <h2 class="section-label">数据</h2>
    <section class="card">
      ${actionRow('export-backup', 'download', '导出备份')}
      ${actionRow('import-merge', 'upload', '合并导入')}
      ${actionRow('import-overwrite', 'upload', '覆盖导入')}
    </section>

    ${
      canInstall
        ? `<h2 class="section-label">安装</h2>
          <section class="card">
            ${actionRow('install-app', 'download', '安装到桌面')}
          </section>`
        : ''
    }

    <footer class="settings-footer">
      <span>${APP_NAME} v${APP_VERSION}</span>
    </footer>
    ${bottomNav('settings')}
  </main>`;
}

function lineItem(line) {
  const safeId = escapeHtml(line.id);
  return `<article class="line-item">
    <p class="line-text">${escapeHtml(line.text)}</p>
    <div class="line-actions">
      <button class="mini-icon-btn" type="button" data-action="edit-line" data-id="${safeId}" aria-label="编辑这句台词">${icon('edit')}</button>
      <button class="mini-icon-btn is-danger" type="button" data-action="delete-line" data-id="${safeId}" aria-label="删除这句台词">${icon('trash')}</button>
    </div>
  </article>`;
}

function linesPage() {
  const character = getActiveCharacter();
  const scene = SCENES.find((item) => item.id === linesScene) || SCENES[0];
  const lines = character.lines.filter((line) => line.scene === scene.id);
  return `<main class="screen page-screen lines-screen">
    ${secondaryTop('lines-back', 'quote', '返回设置')}
    <h1 class="page-title">台词库</h1>
    <div class="character-context">
      <span class="avatar-frame avatar-frame-xs">${avatarFor(character)}</span>
      <span class="character-context-name">${escapeHtml(character.name)}</span>
    </div>
    <div class="segmented" role="tablist" aria-label="台词场景">
      ${SCENES.map(
        (item) => `<button class="seg-btn${item.id === scene.id ? ' is-active' : ''}" type="button" role="tab" aria-selected="${item.id === scene.id}" data-action="select-lines-scene" data-scene="${item.id}">${item.name}</button>`,
      ).join('')}
    </div>
    <div class="lines-toolbar">
      <span class="lines-count">共 ${lines.length} 句</span>
      <div class="lines-actions">
        <button class="btn btn-secondary btn-small" type="button" data-action="import-lines">${icon('upload')} 导入</button>
        <button class="btn btn-primary btn-small" type="button" data-action="add-line">${icon('plus')} 添加</button>
      </div>
    </div>
    <div id="lines-panel" role="tabpanel" aria-label="${scene.name}台词">
      ${
        lines.length
          ? `<div class="line-list">${lines.map(lineItem).join('')}</div>`
          : `<div class="empty-lines">
              <span class="empty-icon" aria-hidden="true">${icon('quote')}</span>
              <h2>这个场景还没有台词</h2>
            </div>`
      }
    </div>
  </main>`;
}

function charactersPage() {
  const list = store.characters
    .map((character) => {
      const active = character.id === store.activeCharacterId;
      const safeId = escapeHtml(character.id);
      const safeName = escapeHtml(character.name);
      return `<article class="character-card${active ? ' is-active' : ''}">
        <button class="character-main" type="button" data-action="select-character" data-id="${safeId}" aria-pressed="${active}">
          <span class="avatar-frame character-avatar">${avatarFor(character)}</span>
          <span class="character-copy">
            <span class="character-name">${safeName}</span>
            <span class="character-badges">${active ? '<span class="badge badge-active">使用中</span>' : ''}${character.builtin ? '<span class="badge">默认</span>' : ''}</span>
          </span>
        </button>
        <div class="character-actions">
          <button class="mini-icon-btn" type="button" data-action="edit-character" data-id="${safeId}" aria-label="编辑${safeName}">${icon('edit')}</button>
          ${
            character.builtin
              ? ''
              : `<button class="mini-icon-btn is-danger" type="button" data-action="delete-character" data-id="${safeId}" aria-label="删除${safeName}">${icon('trash')}</button>`
          }
        </div>
      </article>`;
    })
    .join('');

  return `<main class="screen page-screen lines-screen characters-screen">
    ${secondaryTop('characters-back', 'sprout', '返回设置')}
    <h1 class="page-title">陪伴角色</h1>
    <div class="lines-toolbar characters-toolbar">
      <span class="lines-count">共 ${store.characters.length} 个</span>
      <button class="btn btn-primary btn-small" type="button" data-action="add-character">${icon('plus')} 添加</button>
    </div>
    <div class="character-list">${list}</div>
  </main>`;
}

/* ------------------------------------------------------------------ */
/* Dialogs and toasts                                                  */
/* ------------------------------------------------------------------ */

function showToast(message) {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  region.replaceChildren(toast);
  window.setTimeout(() => toast.remove(), 3400);
}

function mountDialog(dialog) {
  document.body.appendChild(dialog);
  dialog.showModal();
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
  dialog.remove();
}

function confirmDialog({ title, messageHtml = '', confirmText = '确定', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    const titleId = uid('dialog-title');
    const descId = uid('dialog-desc');
    const dialog = document.createElement('dialog');
    dialog.className = 'modal-dialog';
    dialog.setAttribute('aria-labelledby', titleId);
    dialog.setAttribute('aria-describedby', descId);
    dialog.innerHTML = `<div class="modal-card">
      <h2 class="modal-title" id="${titleId}">${escapeHtml(title)}</h2>
      <div class="modal-message" id="${descId}">${messageHtml}</div>
      <div class="modal-actions">
        <button class="btn btn-quiet" type="button" data-dialog-cancel>${escapeHtml(cancelText)}</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-dialog-confirm>${escapeHtml(confirmText)}</button>
      </div>
    </div>`;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      closeDialog(dialog);
      resolve(value);
    };
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) finish(false);
    });
    const cancelButton = dialog.querySelector('[data-dialog-cancel]');
    const okButton = dialog.querySelector('[data-dialog-confirm]');
    cancelButton.addEventListener('click', () => finish(false));
    okButton.addEventListener('click', () => finish(true));
    mountDialog(dialog);
    (danger ? cancelButton : okButton).focus();
  });
}

function alertDialog({ title, messageHtml = '', buttonText = '知道了' }) {
  return new Promise((resolve) => {
    const titleId = uid('dialog-title');
    const descId = uid('dialog-desc');
    const dialog = document.createElement('dialog');
    dialog.className = 'modal-dialog';
    dialog.setAttribute('aria-labelledby', titleId);
    dialog.setAttribute('aria-describedby', descId);
    dialog.innerHTML = `<div class="modal-card">
      <h2 class="modal-title" id="${titleId}">${escapeHtml(title)}</h2>
      <div class="modal-message" id="${descId}">${messageHtml}</div>
      <div class="modal-actions">
        <button class="btn btn-primary btn-wide" type="button" data-dialog-ok>${escapeHtml(buttonText)}</button>
      </div>
    </div>`;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      closeDialog(dialog);
      resolve();
    };
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) finish();
    });
    const button = dialog.querySelector('[data-dialog-ok]');
    button.addEventListener('click', finish);
    mountDialog(dialog);
    button.focus();
  });
}

function openTimePicker() {
  if (store.active) return;
  const current = store.settings.durationMinutes;
  const titleId = uid('sheet-title');
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog';
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.innerHTML = `<div class="sheet">
    <div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head">
      <h2 class="sheet-title" id="${titleId}">专注多久？</h2>
      <button class="icon-btn sheet-close" type="button" aria-label="关闭选时长" data-sheet-close>${icon('close')}</button>
    </div>
    <div class="preset-grid">
      ${PRESETS.map(
        (preset) => `<button class="preset-card${current === preset.minutes ? ' is-selected' : ''}" type="button" data-preset-minutes="${preset.minutes}" aria-pressed="${current === preset.minutes}">
          <span class="preset-main"><strong>${preset.num}</strong><span>${preset.unit}</span></span>
          <span class="preset-tag">${preset.tag}</span>
        </button>`,
      ).join('')}
    </div>
    <form class="custom-form" id="custom-time-form" novalidate>
      <label class="custom-label" for="custom-minutes">自定义</label>
      <div class="custom-row">
        <div class="custom-field">
          <input class="text-input custom-input" id="custom-minutes" type="number" inputmode="numeric" min="${MIN_DURATION_MINUTES}" max="${MAX_DURATION_MINUTES}" step="1" value="${current}" autocomplete="off">
          <span class="custom-unit">分钟</span>
        </div>
        <button class="btn btn-dark btn-small" type="submit">用这个时长</button>
      </div>
      <p class="field-error" id="custom-time-error" hidden></p>
    </form>
  </div>`;
  const close = () => closeDialog(dialog);
  const choose = (minutes) => {
    store.settings.durationMinutes = minutes;
    persist();
    close();
    render({ preserveScroll: true });
  };
  dialog.querySelectorAll('[data-preset-minutes]').forEach((button) => {
    button.addEventListener('click', () => choose(Number(button.dataset.presetMinutes)));
  });
  const form = dialog.querySelector('#custom-time-form');
  const input = dialog.querySelector('#custom-minutes');
  const error = dialog.querySelector('#custom-time-error');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const raw = input.value.trim();
    const minutes = Number(raw);
    if (!raw || !Number.isInteger(minutes) || minutes < MIN_DURATION_MINUTES || minutes > MAX_DURATION_MINUTES) {
      error.textContent = `请输入 ${MIN_DURATION_MINUTES}–${MAX_DURATION_MINUTES} 之间的整数分钟数。`;
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    choose(minutes);
  });
  input.addEventListener('input', () => {
    error.hidden = true;
    input.removeAttribute('aria-invalid');
  });
  dialog.querySelector('[data-sheet-close]').addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  mountDialog(dialog);
}

function openLineDialog(scene, existing = null) {
  const editing = Boolean(existing);
  const character = getActiveCharacter();
  const titleId = uid('dialog-title');
  const dialog = document.createElement('dialog');
  dialog.className = 'modal-dialog line-dialog';
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.innerHTML = `<div class="modal-card">
    <h2 class="modal-title" id="${titleId}">${editing ? '编辑台词' : '添加台词'}</h2>
    <p class="modal-sub">${escapeHtml(character.name)} · ${escapeHtml(SCENE_NAMES[scene])}</p>
    <form class="line-form" novalidate>
      <label class="sr-only" for="line-text">台词内容</label>
      <textarea class="line-textarea" id="line-text" rows="4" maxlength="${LINE_MAX_LENGTH}" placeholder="写一句想听它说的话…">${escapeHtml(existing?.text || '')}</textarea>
      <div class="line-form-foot">
        <span class="char-count" data-char-count></span>
        <p class="field-error" data-line-error hidden></p>
      </div>
      <div class="modal-actions">
        <button class="btn btn-quiet" type="button" data-line-cancel>取消</button>
        <button class="btn btn-primary" type="submit">${editing ? '保存' : '添加'}</button>
      </div>
    </form>
  </div>`;
  const close = () => closeDialog(dialog);
  const textarea = dialog.querySelector('.line-textarea');
  const counter = dialog.querySelector('[data-char-count]');
  const error = dialog.querySelector('[data-line-error]');
  const updateCount = () => {
    counter.textContent = `${textarea.value.length} / ${LINE_MAX_LENGTH}`;
  };
  textarea.addEventListener('input', () => {
    updateCount();
    error.hidden = true;
    textarea.removeAttribute('aria-invalid');
  });
  dialog.querySelector('[data-line-cancel]').addEventListener('click', close);
  dialog.querySelector('.line-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = textarea.value.trim();
    if (!text) {
      error.textContent = '台词不能是空的。';
      error.hidden = false;
      textarea.setAttribute('aria-invalid', 'true');
      textarea.focus();
      return;
    }
    if (text.length > LINE_MAX_LENGTH) {
      error.textContent = `最多写 ${LINE_MAX_LENGTH} 个字。`;
      error.hidden = false;
      textarea.setAttribute('aria-invalid', 'true');
      textarea.focus();
      return;
    }
    const duplicate = character.lines.some(
      (line) => line.scene === scene && line.text === text && line.id !== existing?.id,
    );
    if (duplicate) {
      error.textContent = '已经有一句一样的了。';
      error.hidden = false;
      textarea.setAttribute('aria-invalid', 'true');
      textarea.focus();
      return;
    }
    if (editing) {
      const target = character.lines.find((line) => line.id === existing.id);
      if (!target) {
        close();
        return;
      }
      target.text = text;
    } else {
      character.lines.push({ id: uid('line'), scene, text });
    }
    persist();
    close();
    render({ preserveScroll: true });
    showToast(editing ? '已保存' : '已添加');
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  mountDialog(dialog);
  updateCount();
  textarea.focus();
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

function openCharacterDialog(characterId = null) {
  const existing = characterId
    ? store.characters.find((character) => character.id === characterId)
    : null;
  const editing = Boolean(existing);
  if (characterId && !existing) return;

  const titleId = uid('dialog-title');
  const dialog = document.createElement('dialog');
  dialog.className = 'modal-dialog character-dialog';
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.innerHTML = `<div class="modal-card">
    <h2 class="modal-title" id="${titleId}">${editing ? '编辑角色' : '添加角色'}</h2>
    <form class="character-form" novalidate>
      <div class="character-preview-wrap">
        <span class="avatar-frame avatar-frame-lg" data-character-preview>${avatarFor(
          existing || { builtin: false, name: '新角色', avatarUrl: '' },
          '头像预览',
        )}</span>
      </div>
      <label class="form-label" for="character-name">名字</label>
      <input class="text-input" id="character-name" type="text" maxlength="${CHARACTER_NAME_MAX_LENGTH}" autocomplete="off" value="${escapeHtml(existing?.name || '')}" placeholder="给角色起个名字">
      <label class="form-label" for="character-avatar-url">头像链接（可选）</label>
      <input class="text-input" id="character-avatar-url" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="2048" placeholder="https://…" value="${escapeHtml(existing?.avatarUrl || '')}">
      <p class="field-error" data-character-error hidden></p>
      <div class="modal-actions">
        <button class="btn btn-quiet" type="button" data-character-cancel>取消</button>
        <button class="btn btn-primary" type="submit">${editing ? '保存' : '添加'}</button>
      </div>
    </form>
  </div>`;
  const close = () => closeDialog(dialog);
  const form = dialog.querySelector('.character-form');
  const nameInput = dialog.querySelector('#character-name');
  const urlInput = dialog.querySelector('#character-avatar-url');
  const preview = dialog.querySelector('[data-character-preview]');
  const error = dialog.querySelector('[data-character-error]');
  const builtin = editing ? existing.builtin : false;

  const updatePreview = () => {
    const name = nameInput.value.trim() || (editing ? existing.name : '新角色');
    const rawUrl = urlInput.value.trim();
    const avatarUrl = rawUrl && isValidImageUrl(rawUrl) ? rawUrl : '';
    preview.innerHTML = avatarFor({ builtin, name, avatarUrl }, '头像预览');
    wireRenderedContent(preview);
  };
  nameInput.addEventListener('input', updatePreview);
  urlInput.addEventListener('input', updatePreview);
  dialog.querySelector('[data-character-cancel]').addEventListener('click', close);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    const rawAvatar = urlInput.value.trim();
    const showError = (message, input) => {
      error.textContent = message;
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    };
    if (!name) {
      showError('名字不能是空的。', nameInput);
      return;
    }
    if (name.length > CHARACTER_NAME_MAX_LENGTH) {
      showError(`名字最多 ${CHARACTER_NAME_MAX_LENGTH} 个字。`, nameInput);
      return;
    }
    const duplicateName = store.characters.some(
      (character) =>
        character.id !== existing?.id &&
        character.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    if (duplicateName) {
      showError('已经有同名角色了。', nameInput);
      return;
    }
    if (rawAvatar && !isValidImageUrl(rawAvatar)) {
      showError('链接要以 https:// 或 http:// 开头。', urlInput);
      return;
    }
    if (editing) {
      const target = store.characters.find((character) => character.id === existing.id);
      if (!target) {
        close();
        return;
      }
      target.name = name;
      target.avatarUrl = rawAvatar;
      persist();
      close();
      render({ preserveScroll: true });
      showToast('已保存');
      return;
    }
    const newCharacter = sanitizeCharacter({
      id: uid('character'),
      name,
      avatarUrl: rawAvatar,
      builtin: false,
      lines: [],
    });
    store.characters.push(newCharacter);
    store.activeCharacterId = newCharacter.id;
    clearActiveDialogue();
    persist();
    close();
    render({ preserveScroll: true });
    showToast('已添加');
  });
  nameInput.addEventListener('input', () => {
    error.hidden = true;
    nameInput.removeAttribute('aria-invalid');
  });
  urlInput.addEventListener('input', () => {
    error.hidden = true;
    urlInput.removeAttribute('aria-invalid');
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  mountDialog(dialog);
  if (editing) {
    nameInput.focus();
    nameInput.setSelectionRange(nameInput.value.length, nameInput.value.length);
  } else {
    nameInput.focus();
  }
}

/* ------------------------------------------------------------------ */
/* Text-file dialogue import                                           */
/* ------------------------------------------------------------------ */

async function readTxtFile(file) {
  const buffer = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buffer);
    } catch {
      return new TextDecoder('utf-8').decode(buffer);
    }
  }
}

function importDialogueTxt() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.txt,text/plain';
  input.hidden = true;
  document.body.appendChild(input);
  const cleanup = () => input.remove();

  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    cleanup();
    if (!file) return;
    if (file.size > 1024 * 1024) {
      await alertDialog({
        title: '文件太大啦',
        messageHtml: '<p>一次不要导入超过 1 MB 的 txt。</p>',
      });
      return;
    }
    const text = await readTxtFile(file);
    const parsed = parseDialogueTxt(text);
    if (!parsed.ok) {
      await alertDialog({
        title: parsed.code === 'empty' ? '没有可导入的台词' : '格式不对，没有导入',
        messageHtml: `<p>${escapeHtml(parsed.error)}</p>`,
      });
      return;
    }
    const character = getActiveCharacter();
    const merged = mergeImportedLines(character.lines, parsed.sections);
    if (merged.totalAdded === 0) {
      await alertDialog({
        title: '没有可导入的新台词',
        messageHtml: '<p>文件里的这些台词都已经存在了。</p>',
      });
      return;
    }
    const counts = [
      `开始专注 +${merged.added.start}`,
      `专注过程中 +${merged.added.during}`,
      `完成专注 +${merged.added.complete}`,
    ].join('，');
    const ok = await confirmDialog({
      title: '导入台词',
      messageHtml: `<p class="modal-lead">导入到「${escapeHtml(character.name)}」</p>
        <p>${counts}</p>
        ${merged.duplicates ? `<p class="modal-subtle">跳过重复 ${merged.duplicates} 句</p>` : ''}`,
      confirmText: '导入',
      cancelText: '取消',
    });
    if (!ok) return;
    const target = getActiveCharacter();
    if (target.id !== character.id) return;
    target.lines = merged.lines;
    persist();
    render({ preserveScroll: true });
    showToast(`已导入 ${merged.totalAdded} 句`);
  });
  input.addEventListener('cancel', cleanup);
  input.click();
}

/* ------------------------------------------------------------------ */
/* Persistence, backup and settings actions                           */
/* ------------------------------------------------------------------ */

function persist() {
  const ok = saveStore(store);
  if (!ok) showToast('保存失败：浏览器的存储空间可能满了');
  return ok;
}

function drawForScene(scene) {
  const character = getActiveCharacter();
  const { line, recentIds } = drawLine(
    character.lines,
    scene,
    character.history[scene] || [],
    store.settings.avoidRepeat,
    Math.random,
  );
  character.history[scene] = recentIds;
  return line;
}

function requestPersistentStorage() {
  if (storagePersistRequested) return;
  storagePersistRequested = true;
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persist().catch(() => {});
    }
  } catch {
    // Best effort only.
  }
}

function exportBackup() {
  const backup = buildBackup(store, Date.now());
  const text = JSON.stringify(backup, null, 2);
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const filename = `番茄小窝-备份-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('备份文件已生成，留意浏览器的下载提示');
}

function pickBackupFile(mode) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.hidden = true;
  document.body.appendChild(input);
  const cleanup = () => input.remove();

  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    cleanup();
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      await alertDialog({
        title: '文件太大啦',
        messageHtml: '<p>备份文件一般不会这么大，先检查一下是不是选错了文件。</p>',
      });
      return;
    }
    let raw;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      await alertDialog({
        title: '读不了这个文件',
        messageHtml: '<p>它不是有效的 JSON 备份。</p>',
      });
      return;
    }
    const normalized = normalizeBackup(raw);
    if (!normalized.ok) {
      await alertDialog({
        title: '这份备份用不了',
        messageHtml: `<p>${escapeHtml(normalized.error)}</p>`,
      });
      return;
    }
    const summary = summarizeImport(normalized.data);
    const exported = summary.exportedAt ? formatLocalDateTime(summary.exportedAt) : '未知时间';
    const counts = `<p class="modal-lead">共 <strong>${summary.characters}</strong> 个角色、<strong>${summary.lines}</strong> 句台词、<strong>${summary.sessions}</strong> 条专注记录。</p>
      <p class="modal-subtle">备份导出于：${escapeHtml(exported)}</p>`;

    if (mode === 'merge') {
      const ok = await confirmDialog({
        title: '合并这份备份？',
        messageHtml: `${counts}
          <p>只追加缺少的内容，不改本机设置，不删已有内容。</p>`,
        confirmText: '合并导入',
        cancelText: '先不导入',
      });
      if (!ok) return;
      const merged = mergeImport(store, normalized.data);
      store = merged.store;
      forestMonthKey = null;
      persist();
      render({ preserveScroll: true });
      const added = [];
      if (merged.addedCharacters) added.push(`${merged.addedCharacters} 个角色`);
      if (merged.addedLines) added.push(`${merged.addedLines} 句台词`);
      if (merged.addedSessions) added.push(`${merged.addedSessions} 条记录`);
      showToast(added.length ? `合并完成：新增了 ${added.join('、')}` : '没有发现需要新增的内容');
      return;
    }

    const extra = store.active ? '目前暂停或进行中的这一轮专注也会被清除。' : '';
    const ok = await confirmDialog({
      title: '覆盖本机数据？',
      messageHtml: `${counts}
        <p>本机现在的角色、台词、设置和记录会被<strong>全部替换</strong>，无法撤销。${extra}</p>`,
      confirmText: '确认覆盖',
      cancelText: '先不覆盖',
      danger: true,
    });
    if (!ok) return;
    const overwritten = overwriteImport(store, normalized.data);
    store = overwritten.store;
    celebration = null;
    forestMonthKey = null;
    persist();
    applyTheme(store.settings.theme);
    render({ preserveScroll: true });
    showToast('已经用备份覆盖本机数据');
  });
  input.addEventListener('cancel', cleanup);
  input.click();
}

function toggleSetting(button) {
  const key = button.dataset.key;
  if (!['wakeLock', 'sound', 'vibrate'].includes(key)) return;
  store.settings[key] = !store.settings[key];
  button.classList.toggle('is-on', store.settings[key]);
  button.setAttribute('aria-checked', String(store.settings[key]));
  persist();
  if (key === 'wakeLock') syncWakeLock();
}

async function installApp() {
  if (!deferredInstallPrompt) return;
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null;
  promptEvent.prompt();
  try {
    const choice = await promptEvent.userChoice;
    if (choice?.outcome === 'accepted') showToast('正在安装，稍等一下');
    else showToast('好的，之后想装再到设置里点');
  } catch {
    // The browser may reject the prompt if it was already dismissed.
  }
  if (route === 'settings') render({ preserveScroll: true });
}

/* ------------------------------------------------------------------ */
/* Character actions                                                   */
/* ------------------------------------------------------------------ */

function selectCharacter(id) {
  if (store.activeCharacterId === id) return;
  const character = store.characters.find((item) => item.id === id);
  if (!character) return;
  store.activeCharacterId = id;
  clearActiveDialogue();
  persist();
  render({ preserveScroll: true });
}

async function deleteCharacterById(id) {
  const character = store.characters.find((item) => item.id === id);
  if (!character || character.builtin) return;
  const wasActive = store.activeCharacterId === id;
  const wasSessionCharacter = wasActive && Boolean(store.active);
  const ok = await confirmDialog({
    title: `删除「${character.name}」？`,
    messageHtml: `<p>它的 ${character.lines.length} 句台词也会一起删掉。${
      wasSessionCharacter ? '当前这一轮专注会换回默认角色。' : ''
    }</p>`,
    confirmText: '删除',
    cancelText: '取消',
    danger: true,
  });
  if (!ok) return;
  store.characters = store.characters.filter((item) => item.id !== id);
  if (wasActive) {
    store.activeCharacterId = DEFAULT_CHARACTER_ID;
    clearActiveDialogue();
  }
  persist();
  render({ preserveScroll: true });
  showToast('角色已删除');
}

/* ------------------------------------------------------------------ */
/* Audio, vibration and screen wake lock                              */
/* ------------------------------------------------------------------ */

function unlockAudio() {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  if (!audioCtx) audioCtx = new AudioCtor();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playCompletionChime() {
  const ctx = unlockAudio();
  if (!ctx) return;
  const play = () => {
    if (ctx.state !== 'running') return;
    const start = ctx.currentTime + 0.03;
    const master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);
    const notes = [
      { freq: 659.25, at: 0, amp: 0.16 },
      { freq: 783.99, at: 0.18, amp: 0.15 },
      { freq: 1046.5, at: 0.36, amp: 0.17 },
    ];
    for (const note of notes) {
      [1, 2, 3].forEach((harmonic, index) => {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = note.freq * harmonic;
        const level = note.amp / (index === 0 ? 1 : index === 1 ? 4 : 8);
        const at = start + note.at;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.15 + index * 0.05);
        oscillator.connect(gain);
        gain.connect(master);
        oscillator.start(at);
        oscillator.stop(at + 1.32);
      });
    }
    window.setTimeout(() => {
      try {
        master.disconnect();
      } catch {
        // Already disconnected.
      }
    }, 3200);
  };
  if (ctx.state === 'running') play();
  else ctx.resume().then(play).catch(() => {});
}

function vibrateCompletion() {
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate([170, 90, 170, 90, 320]);
    }
  } catch {
    // Vibration is a progressive enhancement only.
  }
}

function maybeAlertCompletion() {
  if (!celebration || !celebration.needsAlert) return;
  if (route !== 'focus' || document.visibilityState !== 'visible') return;
  celebration.needsAlert = false;
  if (store.settings.sound) playCompletionChime();
  if (store.settings.vibrate) vibrateCompletion();
}

function shouldKeepScreenAwake() {
  return Boolean(
    store.settings.wakeLock &&
      route === 'focus' &&
      !celebration &&
      store.active &&
      document.visibilityState === 'visible' &&
      (store.active.status === 'running' || store.active.status === 'paused'),
  );
}

async function syncWakeLock() {
  if (!shouldKeepScreenAwake()) {
    if (wakeLock) {
      const lock = wakeLock;
      wakeLock = null;
      try {
        await lock.release();
      } catch {
        // The browser already released it.
      }
    }
    return;
  }
  if (!('wakeLock' in navigator) || wakeLock || wakeLockPending) return;
  wakeLockPending = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    wakeLockPending = false;
    if (shouldKeepScreenAwake()) {
      wakeLock = lock;
      lock.addEventListener(
        'release',
        () => {
          if (wakeLock === lock) wakeLock = null;
        },
        { once: true },
      );
    } else {
      try {
        await lock.release();
      } catch {
        // Nothing to release.
      }
    }
  } catch {
    wakeLockPending = false;
    // Unsupported, low battery, or the browser refused: the timer still works.
  }
}

/* ------------------------------------------------------------------ */
/* Speech: floating text, typewriter, hold and fade                   */
/* ------------------------------------------------------------------ */

function getSpeechLine() {
  if (route !== 'focus') return null;
  if (celebration?.line) {
    return {
      text: celebration.line.text,
      shownAt: Number(celebration.line.shownAt) || 0,
      owner: 'celebration',
    };
  }
  if (store.active?.dialogue) {
    return {
      text: store.active.dialogue.text,
      shownAt: Number(store.active.dialogue.shownAt) || 0,
      owner: 'active',
    };
  }
  return null;
}

/** Update the visible line. Returns true while a line still needs frame updates. */
function updateSpeechUI(now = Date.now()) {
  const textEl = document.getElementById('dialogue-text');
  const liveEl = document.getElementById('speech-live');
  if (!textEl) return false;
  const item = getSpeechLine();
  if (!item) {
    if (textEl.textContent) textEl.textContent = '';
    textEl.classList.remove('is-typing', 'is-fading');
    if (liveEl && liveEl.textContent) liveEl.textContent = '';
    speechAnnouncedKey = '';
    return false;
  }

  const chars = Array.from(item.text);
  const typeDuration = prefersReducedMotion
    ? 0
    : Math.min(chars.length * SPEECH_TYPE_MS, SPEECH_TYPE_MAX_MS);
  const elapsed = Math.max(0, now - item.shownAt);
  const totalVisible = typeDuration + SPEECH_HOLD_MS + SPEECH_FADE_MS;
  const key = `${item.owner}:${item.shownAt}:${item.text}`;

  if (elapsed >= totalVisible) {
    if (textEl.textContent) textEl.textContent = '';
    textEl.classList.remove('is-typing', 'is-fading');
    if (liveEl) liveEl.textContent = '';
    speechAnnouncedKey = '';
    if (item.owner === 'active' && store.active?.dialogue) {
      store.active.dialogue = null;
      persist();
    } else if (item.owner === 'celebration' && celebration?.line) {
      celebration.line = null;
    }
    return false;
  }

  if (speechAnnouncedKey !== key) {
    speechAnnouncedKey = key;
    if (liveEl) liveEl.textContent = item.text;
  }

  let visibleCount;
  if (typeDuration <= 0 || elapsed >= typeDuration) visibleCount = chars.length;
  else visibleCount = Math.floor(elapsed / (typeDuration / chars.length));
  const visibleText = chars.slice(0, visibleCount).join('');
  if (textEl.textContent !== visibleText) textEl.textContent = visibleText;
  const typing = typeDuration > 0 && elapsed < typeDuration;
  const fading = elapsed >= typeDuration + SPEECH_HOLD_MS;
  textEl.classList.toggle('is-typing', typing);
  textEl.classList.toggle('is-fading', fading);
  return true;
}

function speechLoop() {
  speechFrame = null;
  if (updateSpeechUI()) speechFrame = window.requestAnimationFrame(speechLoop);
}

function syncSpeechNow() {
  const hasSpeech = updateSpeechUI();
  if (hasSpeech) {
    if (speechFrame === null) speechFrame = window.requestAnimationFrame(speechLoop);
  } else if (speechFrame !== null) {
    window.cancelAnimationFrame(speechFrame);
    speechFrame = null;
  }
}

/* ------------------------------------------------------------------ */
/* Timer state and UI refreshes                                       */
/* ------------------------------------------------------------------ */

function updateDocumentTitle(now = Date.now()) {
  let title = APP_NAME;
  if (route === 'focus') {
    if (celebration) title = `专注完成 · ${APP_NAME}`;
    else if (store.active?.status === 'running') {
      title = `${formatClock(remainingMs(store.active, now))} · 专注中`;
    } else if (store.active?.status === 'paused') {
      title = `已暂停 · ${APP_NAME}`;
    }
  }
  if (title !== lastDocumentTitle) {
    document.title = title;
    lastDocumentTitle = title;
  }
}

function updateFocusUI(now = Date.now()) {
  if (!store.active || store.active.status !== 'running' || route !== 'focus' || celebration) return;
  const timeEl = document.getElementById('timer-time');
  const progressEl = document.getElementById('ring-progress');
  const markerEl = document.getElementById('ring-marker');
  if (!timeEl || !progressEl || !markerEl) return;

  const remaining = remainingMs(store.active, now);
  const ratio = progress(store.active, now);
  const clock = formatClock(remaining);
  if (timeEl.textContent !== clock) {
    timeEl.textContent = clock;
    timeEl.classList.toggle('is-long', clock.length > 5);
  }
  progressEl.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2);
  markerEl.setAttribute('transform', `rotate(${(ratio * 360).toFixed(2)} 160 160)`);
}

/**
 * Marks the running session as completed, records it exactly at its scheduled
 * end time, and prepares the completion view. Caller persists/renders.
 */
function finishActiveAsComplete() {
  const active = store.active;
  if (!active) return false;
  const record = completedSessionRecord(active);
  if (!store.sessions.some((session) => session.id === record.id)) {
    store.sessions.push(record);
  }
  store.sessions.sort((a, b) => a.completedAt - b.completedAt);
  ensureForestAssignments(store.sessions);
  forestMonthKey = null;
  const line = drawForScene('complete');
  celebration = {
    sessionId: record.id,
    durationSeconds: record.durationSeconds,
    completedAt: record.completedAt,
    line: line ? { scene: 'complete', text: line.text, shownAt: Date.now() } : null,
    needsAlert: true,
  };
  store.active = null;
  return true;
}

function handleTick() {
  const now = Date.now();
  if (store.active?.status === 'running' && isDue(store.active, now)) {
    if (finishActiveAsComplete()) {
      persist();
      if (route !== 'focus') {
        if (route !== 'home') history.replaceState({ route: 'home' }, '', '#/home');
        history.pushState({ route: 'focus' }, '', '#/focus');
        route = 'focus';
      }
      render();
      maybeAlertCompletion();
      return;
    }
  }
  if (route === 'focus' && store.active?.status === 'running') updateFocusUI(now);
  updateDocumentTitle(now);
}

function startSession(minutes = store.settings.durationMinutes) {
  if (store.active) return;
  const safeMinutes =
    Number.isFinite(Number(minutes)) && Number(minutes) > 0
      ? Number(minutes)
      : store.settings.durationMinutes;
  unlockAudio();
  requestPersistentStorage();
  const line = drawForScene('start');
  const now = Date.now();
  store.active = createRunningSession({
    id: uid('focus'),
    minutes: safeMinutes,
    now,
    dialogue: line ? { scene: 'start', text: line.text, shownAt: now } : null,
  });
  persist();
  celebration = null;
  if (route !== 'focus') history.pushState({ route: 'focus' }, '', '#/focus');
  route = 'focus';
  render();
}

function resumePausedFromHome() {
  const active = store.active;
  if (!active) {
    render();
    return;
  }
  if (active.status === 'paused') {
    unlockAudio();
    store.active = resumeSession(active, Date.now());
    persist();
  }
  celebration = null;
  if (route !== 'focus') history.pushState({ route: 'focus' }, '', '#/focus');
  route = 'focus';
  render();
}

function togglePause() {
  const active = store.active;
  if (!active) return;
  const now = Date.now();
  if (active.status === 'running' && isDue(active, now)) {
    if (finishActiveAsComplete()) {
      persist();
      render();
      maybeAlertCompletion();
    }
    return;
  }
  if (active.status === 'running') {
    store.active = pauseSession(active, now);
    persist();
    render();
  } else {
    unlockAudio();
    store.active = resumeSession(active, now);
    persist();
    render();
  }
}

async function requestStop() {
  const current = store.active;
  if (!current) return;
  const activeId = current.id;
  const wasPaused = current.status === 'paused';
  const ok = await confirmDialog({
    title: wasPaused ? '放弃这一轮？' : '结束这次专注？',
    messageHtml: '<p>这一轮不会计入统计，已经过去的时间也不会留着。</p>',
    confirmText: '结束专注',
    cancelText: '继续专注',
    danger: true,
  });
  if (!ok) return;
  // The timer might have finished while the dialog was open.
  if (store.active?.id !== activeId) return;
  store.active = null;
  celebration = null;
  persist();
  if (route === 'focus') {
    route = 'home';
    render();
    history.back();
  } else {
    render({ preserveScroll: true });
  }
}

function startAgainAfterCompletion() {
  if (!celebration) return;
  const minutes = celebration.durationSeconds / 60;
  celebration = null;
  startSession(minutes);
}

function leaveAfterCompletion() {
  celebration = null;
  if (route === 'focus') {
    route = 'home';
    render();
    history.back();
  } else {
    render();
  }
}

function handleCompanionClick() {
  if (!store.active || celebration) return;
  const line = drawForScene('during');
  if (!line) {
    showToast('还没有台词');
    return;
  }
  store.active.dialogue = { scene: 'during', text: line.text, shownAt: Date.now() };
  persist();
  syncSpeechNow();
}

function shiftForestMonth(delta) {
  const now = new Date();
  const range = getForestMonthRange(store.sessions, now);
  const currentKey = resolveForestMonthKey(forestMonthKey, store.sessions, now);
  const nextKey = shiftMonthKey(currentKey, delta);
  if (nextKey < range.earliest || nextKey > range.current) return;
  forestMonthKey = nextKey;
  render({ preserveScroll: true });
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

function routeFromHash() {
  const raw = location.hash.replace(/^#\/?/, '').replace(/\/+$/, '').split('?')[0];
  return ROUTES.includes(raw) ? raw : 'home';
}

function navigatePrimary(nextRoute) {
  if (!PRIMARY_TABS.includes(nextRoute) || route === nextRoute) return;
  if (route === 'home') {
    history.pushState({ route: nextRoute }, '', `#/${nextRoute}`);
  } else {
    history.replaceState({ route: nextRoute }, '', `#/${nextRoute}`);
  }
  route = nextRoute;
  render();
}

function openLines() {
  if (route !== 'settings') return;
  history.pushState({ route: 'lines', from: 'settings' }, '', '#/lines');
  route = 'lines';
  render();
}

function backFromLines() {
  if (history.state?.from === 'settings') {
    history.back();
  } else {
    history.replaceState({ route: 'settings' }, '', '#/settings');
    route = 'settings';
    render();
  }
}

function openCharacters() {
  if (route !== 'settings') return;
  history.pushState({ route: 'characters', from: 'settings' }, '', '#/characters');
  route = 'characters';
  render();
}

function backFromCharacters() {
  if (history.state?.from === 'settings') {
    history.back();
  } else {
    history.replaceState({ route: 'settings' }, '', '#/settings');
    route = 'settings';
    render();
  }
}

function goBack() {
  if (route === 'home') return;
  history.back();
}

function wireRenderedContent(root = document) {
  root.querySelectorAll('img[data-custom-avatar]').forEach((img) => {
    img.addEventListener('error', () => {
      if (img.dataset.fallbackApplied === '1') return;
      img.dataset.fallbackApplied = '1';
      img.removeAttribute('data-custom-avatar');
      img.src = img.dataset.fallbackSrc || DEFAULT_AVATAR;
    });
  });
}

function render({ preserveScroll = false } = {}) {
  const app = document.getElementById('app');
  if (!app) return;
  const scrollY = window.scrollY;
  if (route === 'focus' && !store.active && !celebration) {
    route = 'home';
    if (history.state?.route === 'focus') history.replaceState({ route: 'home' }, '', '#/home');
  }
  const safeRoute = ROUTES.includes(route) ? route : 'home';
  applyTheme(store.settings.theme);
  let html;
  switch (safeRoute) {
    case 'focus':
      html = focusPage();
      break;
    case 'forest':
      html = forestPage();
      break;
    case 'stats':
      html = statsPage();
      break;
    case 'settings':
      html = settingsPage();
      break;
    case 'lines':
      html = linesPage();
      break;
    case 'characters':
      html = charactersPage();
      break;
    default:
      html = homePage();
  }
  app.innerHTML = html;
  wireRenderedContent();
  if (preserveScroll) window.scrollTo(0, scrollY);
  else window.scrollTo(0, 0);
  updateDocumentTitle();
  syncWakeLock();
  speechAnnouncedKey = '';
  syncSpeechNow();
}

function handlePopState(event) {
  const stateRoute =
    event.state && typeof event.state.route === 'string' && ROUTES.includes(event.state.route)
      ? event.state.route
      : null;
  let next = stateRoute || routeFromHash();

  if (route === 'focus' && next !== 'focus') {
    const active = store.active;
    if (active?.status === 'running') {
      const now = Date.now();
      if (isDue(active, now)) {
        finishActiveAsComplete();
        celebration = null;
      } else {
        store.active = pauseSession(active, now);
      }
    }
    celebration = null;
    persist();
  }

  if (next === 'focus' && !store.active && !celebration) {
    next = 'home';
    history.replaceState({ route: 'home' }, '', '#/home');
  }
  if (next !== 'focus') celebration = null;
  route = next;
  render();
}

/* ------------------------------------------------------------------ */
/* Event wiring and boot                                               */
/* ------------------------------------------------------------------ */

function handleAppClick(event) {
  const target = event.target.closest?.('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  switch (action) {
    case 'open-time-picker':
      openTimePicker();
      break;
    case 'start-session':
      startSession();
      break;
    case 'resume-paused':
      resumePausedFromHome();
      break;
    case 'abandon-paused':
      requestStop();
      break;
    case 'toggle-pause':
      togglePause();
      break;
    case 'stop-session':
      requestStop();
      break;
    case 'companion-click':
      handleCompanionClick();
      break;
    case 'focus-back':
      history.back();
      break;
    case 'complete-home':
      leaveAfterCompletion();
      break;
    case 'complete-again':
      startAgainAfterCompletion();
      break;
    case 'open-tab':
      navigatePrimary(target.dataset.route);
      break;
    case 'go-back':
    case 'go-home':
      goBack();
      break;
    case 'toggle-setting':
      toggleSetting(target);
      break;
    case 'set-theme':
      setTheme(target.dataset.theme);
      break;
    case 'open-characters':
      openCharacters();
      break;
    case 'characters-back':
      backFromCharacters();
      break;
    case 'select-character':
      selectCharacter(target.dataset.id);
      break;
    case 'add-character':
      openCharacterDialog(null);
      break;
    case 'edit-character':
      openCharacterDialog(target.dataset.id);
      break;
    case 'delete-character':
      deleteCharacterById(target.dataset.id);
      break;
    case 'open-lines':
      openLines();
      break;
    case 'export-backup':
      exportBackup();
      break;
    case 'import-merge':
      pickBackupFile('merge');
      break;
    case 'import-overwrite':
      pickBackupFile('overwrite');
      break;
    case 'import-lines':
      importDialogueTxt();
      break;
    case 'install-app':
      installApp();
      break;
    case 'lines-back':
      backFromLines();
      break;
    case 'forest-prev-month':
      shiftForestMonth(-1);
      break;
    case 'forest-next-month':
      shiftForestMonth(1);
      break;
    case 'forest-info':
      openForestInfo();
      break;
    case 'select-lines-scene':
      if (SCENE_IDS.includes(target.dataset.scene)) {
        linesScene = target.dataset.scene;
        render({ preserveScroll: true });
      }
      break;
    case 'add-line':
      openLineDialog(linesScene, null);
      break;
    case 'edit-line': {
      const line = getActiveCharacter().lines.find((item) => item.id === target.dataset.id);
      if (line) openLineDialog(line.scene, line);
      break;
    }
    case 'delete-line':
      deleteLineById(target.dataset.id);
      break;
    default:
      break;
  }
}

async function deleteLineById(id) {
  const character = getActiveCharacter();
  const line = character.lines.find((item) => item.id === id);
  if (!line) return;
  const ok = await confirmDialog({
    title: '删除这句台词？',
    messageHtml: `<p class="confirm-quote">“${escapeHtml(line.text)}”</p>`,
    confirmText: '删除',
    cancelText: '取消',
    danger: true,
  });
  if (!ok) return;
  character.lines = character.lines.filter((item) => item.id !== id);
  for (const scene of SCENE_IDS) {
    character.history[scene] = (character.history[scene] || []).filter((entry) => entry !== id);
  }
  persist();
  render({ preserveScroll: true });
  showToast('已删除');
}

function handleAppChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.dataset.setting === 'avoidRepeat') {
    const value = Number(target.value);
    if (
      !Number.isInteger(value) ||
      value < MIN_AVOID_REPEAT ||
      value > MAX_AVOID_REPEAT
    ) {
      target.value = store.settings.avoidRepeat;
      showToast(`可以填 ${MIN_AVOID_REPEAT}–${MAX_AVOID_REPEAT} 之间的整数`);
      return;
    }
    if (value === store.settings.avoidRepeat) return;
    store.settings.avoidRepeat = value;
    persist();
    showToast(`好的，最近 ${value} 句内不重复`);
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    handleTick();
    if (route === 'focus' && store.active?.status === 'running') updateFocusUI();
    maybeAlertCompletion();
    syncSpeechNow();
    if (swRegistration) swRegistration.update().catch(() => {});
  }
  syncWakeLock();
}

function initRoute() {
  const initial = routeFromHash();
  let desired = 'home';

  if (store.active?.status === 'running' && isDue(store.active, Date.now())) {
    if (finishActiveAsComplete()) persist();
  }

  if (celebration) desired = 'focus';
  else if (store.active?.status === 'running') desired = 'focus';
  else if (store.active?.status === 'paused' && initial === 'focus') desired = 'focus';
  else if (initial === 'focus') desired = 'home';
  else desired = ROUTES.includes(initial) ? initial : 'home';

  // Always keep a home entry underneath, so Android's back gesture and the
  // header back button both have somewhere safe to return to.
  history.replaceState({ route: 'home' }, '', '#/home');
  if (desired !== 'home') {
    history.pushState({ route: desired }, '', `#/${desired}`);
  }
  route = desired;
  render();
  maybeAlertCompletion();
}

function showUpdateBanner() {
  if (document.querySelector('.update-banner')) return;
  const banner = document.createElement('div');
  banner.className = 'update-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML =
    '<span class="update-banner-text">新版本已就绪</span><button class="btn btn-primary btn-small update-banner-button" type="button">更新</button>';
  banner.querySelector('button').addEventListener('click', () => window.location.reload());
  document.body.appendChild(banner);
}

function requestServiceWorkerVersion(worker) {
  return new Promise((resolve) => {
    if (!worker || typeof MessageChannel === 'undefined') {
      resolve('');
      return;
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const channel = new MessageChannel();
      const timer = window.setTimeout(() => finish(''), 1500);
      channel.port1.onmessage = (event) => {
        window.clearTimeout(timer);
        finish(typeof event.data?.version === 'string' ? event.data.version : '');
      };
      worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
    } catch {
      finish('');
    }
  });
}

async function checkServiceWorkerVersion() {
  if (!('serviceWorker' in navigator)) return;
  const worker = navigator.serviceWorker.controller;
  if (!worker) return;
  const workerVersion = await requestServiceWorkerVersion(worker);
  if (workerVersion && workerVersion !== APP_VERSION) showUpdateBanner();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  hadServiceWorkerController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadServiceWorkerController) {
      checkServiceWorkerVersion();
    } else {
      // First install: the page already runs the version this worker belongs to.
      hadServiceWorkerController = true;
    }
  });
  const register = () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((registration) => {
        swRegistration = registration;
        checkServiceWorkerVersion();
      })
      .catch(() => {
        // The app still works online without a service worker.
      });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

function bindEvents() {
  const app = document.getElementById('app');
  app.addEventListener('click', handleAppClick);
  app.addEventListener('change', handleAppChange);
  window.addEventListener('popstate', handlePopState);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('focus', () => {
    handleTick();
    syncSpeechNow();
    syncWakeLock();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      handleTick();
      syncSpeechNow();
    }
  });
  document.addEventListener(
    'pointerdown',
    () => {
      unlockAudio();
    },
    { once: true, passive: true },
  );
  document.addEventListener(
    'keydown',
    () => {
      unlockAudio();
    },
    { once: true },
  );
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (route === 'settings') render({ preserveScroll: true });
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    showToast('已经装到桌面啦');
    if (route === 'settings') render({ preserveScroll: true });
  });
}

function boot() {
  applyTheme(store.settings.theme);
  // Persist migrations (v0.1/v0.2 -> v0.3) and backfill forest trees once.
  ensureForestAssignments(store.sessions);
  forestMonthKey = null;
  saveStore(store);
  bindEvents();
  initRoute();
  window.setInterval(handleTick, 250);
  registerServiceWorker();
}

boot();
