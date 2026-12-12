// Быстрый просмотр комбинаций, шпаргалка, настройки и установка приложения.
import { rankOf, suitOf, rankLabel, SUIT_SYMBOLS, SUITS, prettyCard } from './cards.js';
import { createTrainingState, nextTrainingDeal, generateTrainingDeal, getTrainingProgress } from './training.js?v=20261212-phase4';
import { buildTrainingView, renderTrainingView } from './training-view.js?v=20261212-phase4';
import { renderComboGuide, renderComboDetail, renderDrawGuide, renderGuideSources } from './guide-view.js?v=20261212-phase3';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = {
  get(k, d) {
    try { const v = localStorage.getItem('kt:' + k); return v ? JSON.parse(v) : d; } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem('kt:' + k, JSON.stringify(v)); } catch { /* хранилище недоступно — не страшно */ }
  },
};

// Имена и цвета мест не зависят от силы руки.
const PLAYER_PROFILES = [
  { name: 'Ты', color: '#ebe7db' },
  { name: 'Борис', color: '#5aa9c9' },
  { name: 'Лена', color: '#c9a35b' },
  { name: 'Гоша', color: '#e0664d' },
  { name: 'Нина', color: '#a3aab0' },
  { name: 'Петя', color: '#93c463' },
];

// Из прежних настроек переносим только число участников и цвета колоды.
function normalizeTrainingPreferences(saved, legacy = {}) {
  const source = saved && saved.version === 1 ? saved : {};
  const previous = legacy && typeof legacy === 'object' ? legacy : {};
  const players = [2, 4, 6].includes(source.players) ? source.players
    : [1, 3, 5].includes(previous.opponents) ? previous.opponents + 1 : 4;
  const fourColor = typeof source.fourColor === 'boolean' ? source.fourColor : previous.fourColor === true;
  return { version: 1, players, fourColor };
}
const trainingPreferences = normalizeTrainingPreferences(store.get('training-settings:v1', null), store.get('settings', {}));
let train = null;
let trainingAdvancePending = false;
// Прогресс просмотра учебных тем хранится отдельно от прежней игровой статистики.
let trainingState = createTrainingState(store.get('training:v1', null));
/* ---------- Карты ---------- */
function cardHTML(c, cls = '') {
  const s = suitOf(c);
  const red = s === 1 || s === 2 ? 'red' : '';
  const decisive = cls.split(' ').includes('decisive') ? ', решает сравнение' : '';
  const aceLow = cls.split(' ').includes('ace-low') ? ', туз считается за единицу' : '';
  return `<div class="card ${red} s${SUITS[s]} ${cls}" role="img" aria-label="${prettyCard(c)}${decisive}${aceLow}"><span class="r">${rankLabel(rankOf(c))}</span><span class="ss">${SUIT_SYMBOLS[s]}</span><span class="s">${SUIT_SYMBOLS[s]}</span></div>`;
}

/* ---------- Навигация ---------- */
let activeSheet = null;
const sheetOpeners = new Map();
function openSheet(id, focus = null) {
  const opener = document.activeElement;
  if (activeSheet && activeSheet !== id) closeSheet(activeSheet, false);
  sheetOpeners.set(id, opener);
  if (id === 'combos') renderCombos(focus);
  if (id === 'training-settings') renderTrainingSettings();
  $(`#${id}`).hidden = false;
  $(`#${id}-backdrop`).hidden = false;
  activeSheet = id;
  if (id === 'combos') {
    ((focus && $('#guide-detail-title')) || $('#combos [data-close]'))?.focus({ preventScroll: true });
  }
  if (id === 'training-settings') $('#training-settings [data-close]')?.focus({ preventScroll: true });
}
function closeSheet(id, restoreFocus = true) {
  $(`#${id}`).hidden = true;
  $(`#${id}-backdrop`).hidden = true;
  if (activeSheet === id) activeSheet = null;
  if (restoreFocus) sheetOpeners.get(id)?.focus({ preventScroll: true });
}

/* ---------- Установка как приложение ---------- */
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; renderInstall(); });
window.addEventListener('appinstalled', () => { installPrompt = null; renderInstall(); });

function renderInstall() {
  const el = $('#install');
  let standalone = false;
  try { standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch { /* нет matchMedia */ }
  const embedded = window.top !== window; // во встроенном окне установка недоступна
  if (standalone || embedded) { el.hidden = true; return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (installPrompt) {
    el.innerHTML = `<b>Установить как приложение</b><span>Иконка на рабочем столе, запуск без браузера, работает без интернета.</span>
      <button type="button" class="btn-ghost" id="install-btn">Установить на телефон</button>`;
  } else if (ios) {
    el.innerHTML = `<b>Добавить на экран «Домой»</b><span>В Safari нажми «Поделиться» (квадрат со стрелкой вверх) → «На экран “Домой”» → «Добавить». Появится иконка, как у обычного приложения.</span>`;
  } else {
    el.innerHTML = `<b>Установить как приложение</b><span>В Chrome открой меню ⋮ → «Установить приложение» (или «Добавить на главный экран»). Появится иконка на рабочем столе.</span>`;
  }
  el.hidden = false;
}

/* ---------- Тренировка комбинаций ---------- */
function startTraining() {
  document.body.classList.toggle('four-color', trainingPreferences.fourColor);
  store.set('training-settings:v1', trainingPreferences);
  nextTraining();
}

function trainingPlayers(n = trainingPreferences.players) {
  return PLAYER_PROFILES.slice(0, n);
}

function nextTraining() {
  if (trainingAdvancePending) return;
  trainingAdvancePending = true;
  $('#training-next').disabled = true;
  try {
    const { deal, state } = nextTrainingDeal(trainingPreferences.players, trainingState, Math.random);
    const players = trainingPlayers().map((p, i) => ({ ...p, hole: deal.holes[i] }));
    const view = buildTrainingView(players, deal.board);
    train = { topic: deal, view, pendingState: state };
    renderTrain();
    $('#train-body').scrollTop = 0;
    // Учитываем только успешно открытый пример. Повторный render ничего не засчитывает.
    trainingState = state;
    store.set('training:v1', trainingState);
  } finally {
    requestAnimationFrame(() => { trainingAdvancePending = false; $('#training-next').disabled = false; });
  }
}

function renderTrain() {
  if (!train?.view) return;
  const progress = getTrainingProgress(train.pendingState);
  $('#train-score').textContent = `Круг ${progress.cycle} · темы ${progress.seen}/${progress.total}`;
  $('#train-score').title = `Всего просмотрено примеров: ${progress.totalSeen}`;
  $('#train-body').innerHTML = `${renderTrainingView(train.view, cardHTML)}
    <details class="study-topic"><summary>Тема: ${esc(train.topic.title)}</summary><p>${esc(train.topic.description)}</p></details>`;
}

function renderTrainingSettings() {
  for (const button of $$('[data-training-players]')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.trainingPlayers) === trainingPreferences.players));
  }
  $('#training-four-color').checked = trainingPreferences.fourColor;
  const progress = getTrainingProgress(trainingState);
  $('#training-progress').textContent = `Круг ${progress.cycle}: просмотрено ${progress.seen} из ${progress.total} тем. Всего примеров: ${progress.totalSeen}.`;
  renderInstall();
}

function setTrainingPlayers(n) {
  if (!train || ![2, 4, 6].includes(n) || n === trainingPreferences.players) return;
  const deal = generateTrainingDeal(train.topic.topicId, n, Math.random);
  const players = trainingPlayers(n).map((p, i) => ({ ...p, hole: deal.holes[i] }));
  const view = buildTrainingView(players, deal.board);
  trainingPreferences.players = n;
  Object.assign(train, { topic: deal, view });
  renderTrain();
  $('#train-body').scrollTop = 0;
  store.set('training-settings:v1', trainingPreferences);
  renderTrainingSettings();
}

function setTrainingFourColor(enabled) {
  if (typeof enabled !== 'boolean') return;
  trainingPreferences.fourColor = enabled;
  document.body.classList.toggle('four-color', enabled);
  store.set('training-settings:v1', trainingPreferences);
}

/* ---------- Листы ---------- */
let guideDetailId = null;
function renderCombos(focus = null) {
  $('#combo-list').innerHTML = renderComboGuide(cardHTML, focus, !!focus);
  $('#draw-list').innerHTML = renderDrawGuide(cardHTML);
  $('#guide-sources').innerHTML = renderGuideSources();
  $('#guide-detail').innerHTML = '';
  guideDetailId = null;
  setGuideTab('hands');
  if (focus) openGuideDetail(focus, false);
}

function setGuideTab(tab) {
  if (!['hands', 'draws', 'rules', 'detail'].includes(tab)) return;
  for (const name of ['hands', 'draws', 'rules', 'detail']) $(`#guide-${name}`).hidden = tab !== name;
  $('#guide-back').hidden = tab !== 'detail';
  for (const button of $$('[data-guide-tab]')) button.setAttribute('aria-pressed', String(button.dataset.guideTab === (tab === 'detail' ? 'hands' : tab)));
  $(`#guide-${tab}`).scrollTop = 0;
}

function openGuideDetail(idOrName, focus = true) {
  const html = renderComboDetail(cardHTML, idOrName);
  if (!html) return;
  $('#guide-detail').innerHTML = html;
  guideDetailId = $('#guide-detail [data-guide-id]').dataset.guideId;
  setGuideTab('detail');
  if (focus) $('#guide-detail-title').focus({ preventScroll: true });
}

/* ---------- События ---------- */
document.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.guideDetail) return openGuideDetail(t.dataset.guideDetail);
  if (t.hasAttribute('data-guide-back')) {
    setGuideTab('hands');
    $(`#combo-list [data-guide-detail="${guideDetailId}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (t.dataset.guideTab) return setGuideTab(t.dataset.guideTab);
  if (t.dataset.combo) return openSheet('combos', t.dataset.combo);
  if (t.dataset.trainingPlayers) return setTrainingPlayers(Number(t.dataset.trainingPlayers));
  if (t.dataset.open === 'combos' || t.dataset.open === 'training-settings') return openSheet(t.dataset.open);
  if (t.dataset.close === 'combos' || t.dataset.close === 'training-settings') return closeSheet(t.dataset.close);
  if (t.id === 'training-next') return nextTraining();
  if (t.id === 'install-btn') installPrompt?.prompt();
});
for (const id of ['combos', 'training-settings']) $(`#${id}-backdrop`).addEventListener('click', () => closeSheet(id));
document.addEventListener('keydown', (e) => {
  if (!activeSheet || $(`#${activeSheet}`).hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); closeSheet(activeSheet); return; }
  if (e.key !== 'Tab') return;
  const controls = [...$(`#${activeSheet}`).querySelectorAll('button:not(:disabled), input:not(:disabled), a[href], summary')].filter((el) => el.getClientRects().length);
  const first = controls[0], last = controls[controls.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
});
$('#training-four-color').addEventListener('change', (e) => setTrainingFourColor(e.target.checked));

startTraining();

try {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
} catch { /* в песочнице service worker недоступен */ }
