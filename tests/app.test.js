import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { makeRng } from '../js/cards.js';
import { COMBINATIONS } from '../js/guide.js';
import { TRAINING_TOPICS, getTrainingProgress } from '../js/training.js';

const appURL = new URL('../js/app.js', import.meta.url);
const source = fs.readFileSync(appURL, 'utf8');
const indexHTML = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const clone = (value) => JSON.parse(JSON.stringify(value));
const decode = (value) => value.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ({
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
}[entity]));

// Загружаем именно импорты текущего app.js, включая пути с версией кеша.
// Отсутствующий файл или export должен ломать запуск, как в браузере.
const bindings = {};
const imports = [...source.matchAll(/^import\s*\{([^}]+)\}\s*from\s*(['"])([^'"\n]+)\2;\s*$/gm)];
for (const match of imports) {
  const module = await import(new URL(match[3], appURL));
  for (const specifier of match[1].split(',')) {
    const [exportName, localName = exportName] = specifier.trim().split(/\s+as\s+/);
    assert.ok(Object.hasOwn(module, exportName), `существует настоящий export ${exportName}`);
    bindings[localName] = module[exportName];
  }
}
const script = source.replace(/^import\s*\{[^}]+\}\s*from\s*(['"])[^'"\n]+\1;\s*$/gm, '');
assert.doesNotMatch(script, /^\s*import\s/m, 'новый синтаксис импорта нужно поддержать явно');

// Небольшой DOM только для API, которые использует приложение. Он строится
// из настоящего HTML и innerHTML; никаких элементов по запросу не создаёт.
// Это проверка подключения интерфейса и состояния, не замена проверки CSS.
function selectorParts(selector, comma = false) {
  const parts = [];
  let start = 0, depth = 0, quote = '';
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '[' || c === '(') depth++;
    if (c === ']' || c === ')') depth--;
    if (!depth && (comma ? c === ',' : /\s/.test(c))) {
      if (selector.slice(start, i).trim()) parts.push(selector.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (selector.slice(start).trim()) parts.push(selector.slice(start).trim());
  return parts;
}

function matchesSimple(node, selector) {
  let rest = selector;
  if (rest.includes(':not(:disabled)')) {
    if (node.disabled) return false;
    rest = rest.replaceAll(':not(:disabled)', '');
  }
  const tag = rest.match(/^[a-z][\w-]*|^\*/i);
  if (tag) {
    if (tag[0] !== '*' && node.tagName !== tag[0].toLowerCase()) return false;
    rest = rest.slice(tag[0].length);
  }
  while (rest) {
    let match;
    if ((match = rest.match(/^#([\w-]+)/))) { if (node.id !== match[1]) return false; }
    else if ((match = rest.match(/^\.([\w-]+)/))) { if (!node.classList.contains(match[1])) return false; }
    else if ((match = rest.match(/^\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\]/))) {
      if (!node.hasAttribute(match[1])) return false;
      const expected = match[2] ?? match[3] ?? match[4];
      if (expected !== undefined && node.getAttribute(match[1]) !== expected) return false;
    } else throw new Error(`DOM harness не поддерживает селектор: ${selector}`);
    rest = rest.slice(match[0].length);
  }
  return true;
}

function matches(node, selector) {
  return selectorParts(selector, true).some((branch) => {
    const parts = selectorParts(branch);
    if (!matchesSimple(node, parts.pop())) return false;
    let parent = node.parentElement;
    while (parts.length) {
      const wanted = parts.pop();
      while (parent && !matchesSimple(parent, wanted)) parent = parent.parentElement;
      if (!parent) return false;
      parent = parent.parentElement;
    }
    return true;
  });
}

class Element {
  constructor(tagName, attributes, document) {
    this.tagName = tagName;
    this.attributes = attributes;
    this.ownerDocument = document;
    this.parentElement = null;
    this.childNodes = [];
    this.listeners = new Map();
    this.scrollTop = 0;
    this.htmlWrites = 0;
    this._html = '';
    this.style = { setProperty() {} };
    this.classList = {
      contains: (name) => (this.getAttribute('class') || '').split(/\s+/).includes(name),
      toggle: (name, enabled) => {
        const values = new Set((this.getAttribute('class') || '').split(/\s+/).filter(Boolean));
        const on = enabled ?? !values.has(name);
        on ? values.add(name) : values.delete(name);
        this.setAttribute('class', [...values].join(' '));
        return on;
      },
    };
  }
  get id() { return this.getAttribute('id') || ''; }
  get children() { return this.childNodes.filter((child) => child instanceof Element); }
  get dataset() { return Object.fromEntries(Object.entries(this.attributes).filter(([name]) => name.startsWith('data-')).map(([name, value]) => [name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), value])); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { this.booleanAttribute('hidden', value); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(value) { this.booleanAttribute('disabled', value); }
  get checked() { return this.hasAttribute('checked'); }
  set checked(value) { this.booleanAttribute('checked', value); }
  get open() { return this.hasAttribute('open'); }
  set open(value) { this.booleanAttribute('open', value); }
  get title() { return this.getAttribute('title') || ''; }
  set title(value) { this.setAttribute('title', value); }
  get innerHTML() { return this._html; }
  set innerHTML(value) { this._html = String(value); this.htmlWrites++; parseInto(this, this._html); }
  get textContent() { return this.childNodes.map((child) => typeof child === 'string' ? child : child.textContent).join(''); }
  set textContent(value) { this.childNodes.forEach((child) => { if (child instanceof Element) child.parentElement = null; }); this.childNodes = [String(value)]; }
  get isConnected() { let node = this; while (node.parentElement) node = node.parentElement; return node === this.ownerDocument.root; }
  booleanAttribute(name, value) { value ? this.setAttribute(name, '') : this.removeAttribute(name); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
  *descendants() { for (const child of this.children) { yield child; yield* child.descendants(); } }
  querySelector(selector) { return [...this.descendants()].find((node) => matches(node, selector)) ?? null; }
  querySelectorAll(selector) { return [...this.descendants()].filter((node) => matches(node, selector)); }
  closest(selector) { let node = this; while (node) { if (matches(node, selector)) return node; node = node.parentElement; } return null; }
  contains(other) { let node = other; while (node) { if (node === this) return true; node = node.parentElement; } return false; }
  getClientRects() {
    if (!this.isConnected) return [];
    for (let node = this; node; node = node.parentElement) {
      if (node.hidden) return [];
      if (node !== this && node.tagName === 'details' && !node.open) {
        const summary = node.children.find((child) => child.tagName === 'summary');
        if (!summary?.contains(this)) return [];
      }
    }
    return [{}];
  }
  focus() { if (!this.disabled && this.getClientRects().length) this.ownerDocument.activeElement = this; }
}

function parseInto(parent, html) {
  for (const child of parent.children) child.parentElement = null;
  parent.childNodes = [];
  const stack = [parent];
  for (const token of html.match(/<!--[\s\S]*?-->|<![^>]*>|<[^>]+>|[^<]+/g) || []) {
    if (/^<!/.test(token)) continue;
    const closing = token.match(/^<\/([\w-]+)/);
    if (closing) {
      const index = stack.findLastIndex((node) => node.tagName === closing[1].toLowerCase());
      if (index > 0) stack.length = index;
      continue;
    }
    const opening = token.match(/^<([\w-]+)\b([\s\S]*?)\/?\s*>$/);
    if (opening) {
      const attributes = {};
      for (const match of opening[2].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attributes[match[1]] = decode(match[2] ?? match[3] ?? match[4] ?? '');
      const node = new Element(opening[1].toLowerCase(), attributes, parent.ownerDocument);
      node.parentElement = stack.at(-1);
      node.parentElement.childNodes.push(node);
      if (!/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(node.tagName) && !token.endsWith('/>')) stack.push(node);
    } else stack.at(-1).childNodes.push(decode(token));
  }
}

function documentFromHTML(html) {
  const document = { activeElement: null };
  const root = new Element('#document', {}, document);
  document.root = root;
  parseInto(root, html);
  document.querySelector = (selector) => root.querySelector(selector);
  document.querySelectorAll = (selector) => root.querySelectorAll(selector);
  document.addEventListener = (type, fn) => root.addEventListener(type, fn);
  document.body = document.querySelector('body');
  document.documentElement = document.querySelector('html');
  document.activeElement = document.body;
  return document;
}

function boot({ raw = {}, blockedStorage = false, omitId = null } = {}) {
  const document = documentFromHTML(indexHTML);
  if (omitId) {
    const node = document.querySelector(`#${omitId}`);
    assert.ok(node, 'удаляем только реально существующий контроль');
    node.parentElement.childNodes = node.parentElement.childNodes.filter((child) => child !== node);
    node.parentElement = null;
  }
  const storage = new Map(Object.entries(raw));
  const writes = [], removals = [], frames = [], registrations = [], windowHandlers = new Map();
  const window = { addEventListener(type, fn) { windowHandlers.set(type, fn); }, scrollTo() {} };
  window.top = window;
  const math = Object.create(Math); math.random = makeRng(440419);
  const context = {
    ...bindings, document, window, Math: math, structuredClone,
    navigator: { userAgent: 'Chrome Test', platform: 'Linux', maxTouchPoints: 0, serviceWorker: { register(path) { registrations.push(path); return Promise.resolve(); } } },
    location: { protocol: 'https:', hostname: 'example.test' }, matchMedia: () => ({ matches: false }),
    requestAnimationFrame(fn) { frames.push(fn); return frames.length; },
    setTimeout() { throw new Error('В быстром тренажёре не нужны игровые таймеры'); },
    setInterval() { throw new Error('В быстром тренажёре не нужны игровые таймеры'); },
    localStorage: {
      getItem(key) { if (blockedStorage) throw new Error('storage blocked'); return storage.get(key) ?? null; },
      setItem(key, value) { if (blockedStorage) throw new Error('storage blocked'); writes.push({ key, value }); storage.set(key, value); },
      removeItem(key) { removals.push(key); storage.delete(key); },
      clear() { removals.push('*'); storage.clear(); },
    },
  };
  vm.createContext(context);
  vm.runInContext(script, context, { filename: 'app.js', timeout: 5000 });
  const read = () => vm.runInContext('({train, trainingState, trainingPreferences, trainingAdvancePending, activeSheet})', context);
  const query = (selector) => document.querySelector(selector);
  const need = (selector) => { const node = query(selector); assert.ok(node, `элемент существует в реальном DOM: ${selector}`); return node; };
  function dispatch(node, type, extra = {}) {
    const event = { type, target: node, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
    for (let current = node; current; current = current.parentElement) for (const fn of current.listeners.get(type) || []) fn(event);
    return event;
  }
  function click(node) {
    assert.ok(node?.isConnected && node.getClientRects().length, 'нажатие по существующему видимому элементу');
    if (node.disabled) return;
    node.closest('button, input, summary, a[href]')?.focus();
    const event = dispatch(node, 'click');
    const summary = node.closest('summary');
    if (summary && !event.defaultPrevented && summary.parentElement.tagName === 'details') summary.parentElement.open = !summary.parentElement.open;
  }
  return {
    context, read, document, query, need, click, dispatch, storage, writes, removals, frames, registrations,
    frame() { const queued = frames.splice(0); queued.forEach((fn) => fn()); },
    key(key, shiftKey = false) { return dispatch(document.activeElement, 'keydown', { key, shiftKey }).defaultPrevented; },
    change(node, checked) { node.checked = checked; dispatch(node, 'change'); },
  };
}

const progress = (app) => getTrainingProgress(app.read().trainingState);
const viewWrites = (app) => app.writes.filter(({ key }) => key === 'kt:training:v1');
const settingsOpener = (app) => app.need('#screen-train [data-open="training-settings"]');
const guideOpener = (app) => app.need('#screen-train [data-open="combos"]');

test('реальный app.js запускается на реальном HTML сразу с готовым разбором и одним просмотром', () => {
  const app = boot();
  assert.deepEqual(clone(app.read().trainingPreferences), { version: 1, players: 4, fourColor: false });
  assert.equal(app.read().train.view.players.length, 4);
  assert.deepEqual(app.document.querySelectorAll('.screen').map((node) => node.id), ['screen-train']);
  assert.equal(app.need('#screen-train').hidden, false);
  assert.equal(app.document.querySelectorAll('#train-body .tv-player').length, 4);
  assert.equal(app.document.querySelectorAll('#train-body .tv-summary [role="img"]').length, 8);
  assert.ok(app.need('#train-body .tv-headline').textContent.length > 0);
  assert.equal(progress(app).seen, 1);
  assert.equal(progress(app).totalSeen, 1);
  assert.equal(viewWrites(app).length, 1);
  assert.deepEqual([...new Set(app.writes.map(({ key }) => key))].sort(), ['kt:training-settings:v1', 'kt:training:v1']);
  assert.deepEqual(app.registrations, ['sw.js']);
});

test('DOM harness не придумывает неизвестные элементы и ловит удалённый обязательный input', () => {
  const app = boot();
  for (const id of ['does-not-exist', 'screen-home', 'screen-table', 'opt-4color', 'opt-combo', 'log-backdrop']) assert.equal(app.query(`#${id}`), null);
  assert.deepEqual(app.document.querySelectorAll('#does-not-exist'), []);
  assert.throws(() => boot({ omitId: 'training-four-color' }), /null.*addEventListener|Cannot read properties of null/);
});

test('старое число соперников 1/3/5 переносится в 2/4/6 участников без изменения старых ключей', () => {
  for (const opponents of [1, 3, 5]) {
    const legacy = JSON.stringify({ opponents, fourColor: true, speed: 'fast', coachMode: 'advice', comboBoost: true });
    const stats = JSON.stringify({ hands: 42, net: 380, tq: 99, tr: 50 });
    const raw = { 'kt:settings': legacy, 'kt:stats': stats, 'foreign:key': 'не JSON', 'kt:other': 'оставить' };
    const app = boot({ raw });
    assert.deepEqual(clone(app.read().trainingPreferences), { version: 1, players: opponents + 1, fourColor: true });
    assert.equal(app.read().train.view.players.length, opponents + 1);
    assert.equal(app.document.body.classList.contains('four-color'), true);
    app.frame();
    app.click(settingsOpener(app));
    app.change(app.need('#training-four-color'), false);
    app.click(app.need('[data-training-players="4"]'));
    for (const [key, value] of Object.entries(raw)) assert.equal(app.storage.get(key), value);
    assert.deepEqual(app.removals, []);
    assert.ok(app.writes.every(({ key }) => key === 'kt:training-settings:v1' || key === 'kt:training:v1'));
  }
});

test('новые настройки имеют приоритет, включая false; недопустимые значения не дают неверный размер стола', () => {
  const cases = [
    [{ version: 1, players: 2, fourColor: false }, { opponents: 5, fourColor: true }, 2, false],
    [{ version: 1, players: 6, fourColor: true }, { opponents: 1, fourColor: false }, 6, true],
    [{ version: 1, players: 99, fourColor: false }, { opponents: 1, fourColor: true }, 2, false],
    [{ version: 1, players: '6', fourColor: 'true' }, { opponents: 4, fourColor: 'true' }, 4, false],
    [{ version: 2, players: 2, fourColor: false }, { opponents: 5, fourColor: true }, 6, true],
    [null, { opponents: '1', fourColor: false }, 4, false],
  ];
  for (const [saved, legacy, players, fourColor] of cases) {
    const app = boot({ raw: { 'kt:training-settings:v1': JSON.stringify(saved), 'kt:settings': JSON.stringify(legacy) } });
    assert.deepEqual(clone(app.read().trainingPreferences), { version: 1, players, fourColor });
    assert.equal(app.read().train.view.players.length, players);
    assert.equal(app.document.body.classList.contains('four-color'), fourColor);
  }
});

test('повреждённые JSON и недоступное хранилище не мешают открыть первый пример', () => {
  for (const options of [
    { raw: { 'kt:settings': '{broken', 'kt:training-settings:v1': '{broken', 'kt:training:v1': 'null', 'kt:stats': '{untouched' } },
    { raw: { 'kt:settings': 'null', 'kt:training-settings:v1': 'null', 'kt:training:v1': '{broken' } },
    { blockedStorage: true },
  ]) {
    const app = boot(options);
    assert.deepEqual(clone(app.read().trainingPreferences), { version: 1, players: 4, fourColor: false });
    assert.equal(app.read().train.view.players.length, 4);
    assert.equal(progress(app).totalSeen, 1);
    assert.ok(app.need('#train-body .tv-reason').textContent.length > 0);
    assert.deepEqual(app.removals, []);
    if (options.raw?.['kt:stats']) assert.equal(app.storage.get('kt:stats'), options.raw['kt:stats']);
  }
});

test('существующий kt:training:v1 продолжается с сохранённой очереди, а не сбрасывается', () => {
  const ids = TRAINING_TOPICS.map(({ id }) => id);
  const saved = { version: 1, cycle: 3, seen: ids.slice(0, 3), queue: ids.slice(3), totalSeen: 97, lastTopicId: ids[2] };
  const app = boot({ raw: { 'kt:training:v1': JSON.stringify(saved), 'unrelated': 'keep me' } });
  assert.equal(app.read().train.topic.topicId, ids[3]);
  assert.deepEqual(clone(app.read().trainingState.seen), ids.slice(0, 4));
  assert.deepEqual(clone(app.read().trainingState.queue), ids.slice(4));
  assert.deepEqual(progress(app), { seen: 4, total: ids.length, cycle: 3, totalSeen: 98 });
  assert.deepEqual(JSON.parse(app.storage.get('kt:training:v1')), clone(app.read().trainingState));
  assert.equal(app.storage.get('unrelated'), 'keep me');
  assert.equal(viewWrites(app).length, 1);
});

test('автоматический просмотр и быстрые нажатия «Дальше» учитываются ровно один раз', () => {
  const app = boot();
  const initialTopic = app.read().train.topic.topicId;
  app.context.renderTrain(); app.context.renderTrain();
  app.context.nextTraining(); app.context.nextTraining();
  assert.equal(progress(app).totalSeen, 1);
  assert.equal(viewWrites(app).length, 1);
  app.frame();
  const next = app.need('#training-next');
  app.click(next); app.click(next); app.context.nextTraining();
  assert.equal(progress(app).totalSeen, 2);
  assert.equal(viewWrites(app).length, 2);
  assert.notEqual(app.read().train.topic.topicId, initialTopic);
  assert.equal(next.disabled, true);
  assert.equal(app.read().trainingAdvancePending, true);
  app.frame();
  assert.equal(next.disabled, false);
  assert.equal(app.read().trainingAdvancePending, false);
  assert.equal(progress(app).totalSeen, 2);
});

test('смена 2/4/6 участников обновляет текущую тему без нового просмотра; повторный выбор ничего не меняет', () => {
  const app = boot(); app.frame(); app.click(settingsOpener(app));
  const stateBefore = clone(app.read().trainingState);
  const topicBefore = app.read().train.topic.topicId;
  for (const n of [2, 6, 4]) {
    const button = app.need(`[data-training-players="${n}"]`);
    app.click(button);
    assert.equal(app.read().train.view.players.length, n);
    assert.equal(app.document.querySelectorAll('#train-body .tv-player').length, n);
    assert.equal(app.read().train.topic.topicId, topicBefore);
    assert.deepEqual(clone(app.read().trainingState), stateBefore);
    assert.equal(viewWrites(app).length, 1);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(app.document.activeElement, button);
    const before = clone(app.read().train), renders = app.need('#train-body').htmlWrites;
    app.click(button);
    app.context.setTrainingPlayers(99);
    assert.deepEqual(clone(app.read().train), before);
    assert.equal(app.need('#train-body').htmlWrites, renders);
  }
});

test('переключение цветов сохраняет раздачу, открытые details, DOM и счётчик просмотра', () => {
  const app = boot(); app.frame();
  const details = app.need('#train-body .tv-player');
  app.click(details.querySelector('summary'));
  assert.equal(details.open, true);
  const before = clone(app.read().train), saved = clone(app.read().trainingState), renders = app.need('#train-body').htmlWrites;
  app.click(settingsOpener(app));
  for (const enabled of [true, false]) {
    app.change(app.need('#training-four-color'), enabled);
    assert.equal(app.document.body.classList.contains('four-color'), enabled);
    assert.equal(app.read().trainingPreferences.fourColor, enabled);
    assert.equal(JSON.parse(app.storage.get('kt:training-settings:v1')).fourColor, enabled);
    assert.deepEqual(clone(app.read().train), before);
    assert.deepEqual(clone(app.read().trainingState), saved);
    assert.equal(app.need('#train-body').htmlWrites, renders);
    assert.equal(app.need('#train-body .tv-player'), details);
    assert.ok(details.isConnected && details.open);
    assert.equal(viewWrites(app).length, 1);
  }
});

test('ссылка каждого игрока открывает его комбинацию и возвращает фокус в неизменённый разбор', () => {
  const app = boot(); app.frame();
  const before = clone(app.read().train), saved = clone(app.read().trainingState), renders = app.need('#train-body').htmlWrites;
  for (const player of app.read().train.view.players) {
    const details = app.need(`#train-body [data-player-id="${player.id}"]`);
    app.click(details.querySelector('summary'));
    const button = details.querySelector('[data-combo]');
    const expected = COMBINATIONS.find(({ name }) => name === player.hand.short).id;
    app.click(button);
    assert.equal(app.read().activeSheet, 'combos');
    assert.equal(app.need('#guide-detail').hidden, false);
    assert.equal(app.need('#guide-detail [data-guide-id]').dataset.guideId, expected);
    assert.equal(app.document.activeElement, app.need('#guide-detail-title'));
    assert.equal(app.need('#combo-list .current [data-guide-detail]').dataset.guideDetail, expected);
    app.click(app.need('#guide-back'));
    assert.equal(app.need('#guide-hands').hidden, false);
    assert.equal(app.document.activeElement, app.need(`#combo-list [data-guide-detail="${expected}"]`));
    assert.equal(app.key('Escape'), true);
    assert.equal(app.document.activeElement, button);
    assert.ok(details.isConnected && details.open);
    assert.deepEqual(clone(app.read().train), before);
    assert.deepEqual(clone(app.read().trainingState), saved);
    assert.equal(app.need('#train-body').htmlWrites, renders);
  }
  assert.equal(viewWrites(app).length, 1);
});

test('обычная шпаргалка, вкладки и примеры работают через настоящие динамические DOM-узлы без пересчёта просмотра', () => {
  const app = boot(); app.frame();
  const opener = guideOpener(app), before = clone(app.read().train);
  app.click(opener);
  assert.equal(app.need('#guide-hands').hidden, false);
  assert.equal(app.document.querySelectorAll('#combo-list [data-guide-detail]').length, 10);
  assert.equal(app.query('#guide-detail-title'), null, 'заголовок подробностей не существует до вставки innerHTML');
  const row = app.need('#combo-list [data-guide-detail="straight"]');
  app.click(row.querySelector('[role="img"]'));
  assert.equal(app.need('#guide-detail [data-guide-id]').dataset.guideId, 'straight');
  assert.equal(app.document.activeElement, app.need('#guide-detail-title'));
  for (const tab of ['draws', 'rules', 'hands']) {
    app.click(app.need(`[data-guide-tab="${tab}"]`));
    assert.equal(app.need(`#guide-${tab}`).hidden, false);
    assert.equal(app.need(`[data-guide-tab="${tab}"]`).getAttribute('aria-pressed'), 'true');
    for (const other of ['hands', 'draws', 'rules', 'detail'].filter((value) => value !== tab)) assert.equal(app.need(`#guide-${other}`).hidden, true);
  }
  app.click(app.need('#combos-backdrop'));
  assert.equal(app.read().activeSheet, null);
  assert.equal(app.document.activeElement, opener);
  assert.deepEqual(clone(app.read().train), before);
  assert.equal(progress(app).totalSeen, 1);
});

test('обе панели удерживают Tab/Shift+Tab и возвращают фокус к своей кнопке после Escape', () => {
  const app = boot(); app.frame();
  for (const [id, opener] of [['training-settings', settingsOpener(app)], ['combos', guideOpener(app)]]) {
    app.click(opener);
    const panel = app.need(`#${id}`);
    const controls = panel.querySelectorAll('button:not(:disabled), input:not(:disabled), a[href], summary').filter((node) => node.getClientRects().length);
    assert.equal(app.document.activeElement, controls[0]);
    controls.at(-1).focus();
    assert.equal(app.key('Tab'), true);
    assert.equal(app.document.activeElement, controls[0]);
    assert.equal(app.key('Tab', true), true);
    assert.equal(app.document.activeElement, controls.at(-1));
    assert.equal(app.key('Escape'), true);
    assert.equal(panel.hidden, true);
    assert.equal(app.need(`#${id}-backdrop`).hidden, true);
    assert.equal(app.document.activeElement, opener);
  }
  assert.equal(progress(app).totalSeen, 1);
  assert.equal(viewWrites(app).length, 1);
});
