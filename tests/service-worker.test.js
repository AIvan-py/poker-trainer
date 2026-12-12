import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SOURCE = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const SCOPE = 'https://example.test/poker-trainer/';
const absolute = (value, base = SCOPE) => new URL(typeof value === 'string' ? value : value.url, base).href;
const microtasks = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function request(value, { navigation = false, ...options } = {}) {
  const result = new Request(absolute(value), options);
  // Node использует настоящие Request/Response, но конструктор Request не
  // разрешает mode=navigate: в браузере такой запрос создаёт сама навигация.
  if (navigation) Object.defineProperty(result, 'mode', { value: 'navigate' });
  return result;
}

function localFile(url, scope) {
  const parsed = new URL(url), base = new URL(scope);
  assert.equal(parsed.origin, base.origin);
  assert.ok(parsed.pathname.startsWith(base.pathname), 'ресурс внутри области приложения');
  const relative = decodeURIComponent(parsed.pathname.slice(base.pathname.length)) || 'index.html';
  const filename = path.resolve(ROOT, relative);
  assert.ok(filename.startsWith(ROOT));
  assert.ok(fs.statSync(filename).isFile(), `настоящий файл существует: ${relative}`);
  return filename;
}

// CacheStorage — только необходимая часть API. addAll сначала собирает весь
// успешный пакет, затем одним шагом меняет Map: не выдаём частичную установку
// за успешную. Содержимое ответов — реальные файлы checkout, включая иконки.
function memoryCaches() {
  const stores = new Map(), batches = [], puts = [], deletes = [];
  const api = {
    stores, batches, puts, deletes, base: SCOPE,
    fetch() { throw new Error('VM network ещё не подключена'); },
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name);
      return {
        async addAll(inputs) {
          const requests = Array.from(inputs, (input) => input instanceof Request ? input : request(absolute(input, api.base)));
          batches.push({ name, urls: requests.map((req) => req.url) });
          const pending = await Promise.all(requests.map(async (req) => {
            const response = await api.fetch(req);
            if (!response.ok) throw new Error(`VM network ${response.status}: ${req.url}`);
            return [req.url, response.clone()];
          }));
          for (const [url, response] of pending) entries.set(url, response);
        },
        async match(input, options = {}) {
          if (input instanceof Request && input.method !== 'GET' && !options.ignoreMethod) return undefined;
          const url = absolute(input, api.base);
          const key = options.ignoreSearch ? [...entries.keys()].find((candidate) => {
            const a = new URL(candidate), b = new URL(url);
            return a.origin === b.origin && a.pathname === b.pathname;
          }) : url;
          return entries.get(key)?.clone();
        },
        async put(input, response) { const url = absolute(input, api.base); puts.push({ name, url }); entries.set(url, response.clone()); },
        async delete(input) { return entries.delete(absolute(input, api.base)); },
        async keys() { return [...entries.keys()].map((url) => new Request(url)); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { deletes.push(name); return stores.delete(name); },
    async match(input, options = {}) {
      for (const name of options.cacheName ? [options.cacheName] : stores.keys()) {
        const found = await (await api.open(name)).match(input, options);
        if (found) return found;
      }
      return undefined;
    },
  };
  return api;
}

function worker({ scope = SCOPE, caches = memoryCaches() } = {}) {
  const listeners = new Map(), calls = [], takeovers = [];
  const network = { mode: 'online', overrides: new Map(), gates: new Map(), calls };
  async function fetchVM(input) {
    const req = input instanceof Request ? input : request(absolute(input, scope));
    calls.push({ url: req.url, method: req.method, cache: req.cache });
    if (network.gates.has(req.url)) await network.gates.get(req.url);
    if (network.mode === 'offline') throw new TypeError('VM network offline');
    if (network.mode === 'pending') return new Promise(() => {});
    const status = network.overrides.get(req.url) ?? (network.mode === '500' ? 500 : 200);
    if (status !== 200) return new Response('VM network failure', { status });
    return new Response(fs.readFileSync(localFile(req.url, scope)), { status: 200 });
  }
  caches.base = scope;
  caches.fetch = fetchVM;
  const self = {
    registration: { scope },
    addEventListener(type, fn) { listeners.set(type, fn); },
    skipWaiting() { takeovers.push('skipWaiting'); return Promise.resolve(); },
    clients: { claim() { takeovers.push('claim'); return Promise.resolve(); } },
  };
  const context = vm.createContext({ self, caches, fetch: fetchVM, URL, Request, Response, location: new URL('sw.js', scope) });
  vm.runInContext(SOURCE, context, { filename: 'sw.js', timeout: 5000 });
  const cacheName = vm.runInContext('CACHE', context);
  const assets = Array.from(vm.runInContext('ASSETS', context), (value) => absolute(value, scope));
  return {
    scope, cacheName, assets, caches, network, takeovers,
    async lifecycle(type) {
      const handler = listeners.get(type);
      if (!handler) return [];
      const promises = [];
      handler({ waitUntil(promise) { promises.push(Promise.resolve(promise)); } });
      if (type === 'install') assert.ok(promises.length, 'install продлевает жизнь worker через waitUntil');
      return Promise.all(promises);
    },
    fetch(req) {
      let response = null;
      const waits = [];
      listeners.get('fetch')({
        request: req,
        respondWith(value) { assert.equal(response, null, 'один respondWith на запрос'); response = Promise.resolve(value); },
        waitUntil(value) { waits.push(Promise.resolve(value)); },
      });
      return { handled: response !== null, response, waits };
    },
  };
}

async function fromCache(sw, req) {
  const networkBefore = sw.network.calls.length;
  const event = sw.fetch(req);
  assert.equal(event.handled, true, `известный ресурс обрабатывается: ${req.url}`);
  // Сеть в pending-режиме не нужно ждать: сам её вызов уже был бы нарушением.
  await microtasks();
  assert.equal(sw.network.calls.length, networkBefore, 'не обращается к сети за частью уже установленной сборки');
  const response = await event.response;
  await Promise.all(event.waits);
  return response;
}

async function assertActualBytes(response, url, scope = SCOPE) {
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(localFile(url, scope)));
}

async function seedOldCaches(caches) {
  await (await caches.open('kt-v11')).put(request('index.html'), new Response('OLD INDEX'));
  await (await caches.open('kt-v11')).put(request('js/cards.js'), new Response('OLD CARDS'));
  await (await caches.open('unrelated-app-cache')).put(request('js/cards.js'), new Response('PRIVATE OTHER APP'));
}

async function assertOldCaches(caches) {
  assert.equal(await (await (await caches.open('kt-v11')).match(request('index.html'))).text(), 'OLD INDEX');
  assert.equal(await (await (await caches.open('kt-v11')).match(request('js/cards.js'))).text(), 'OLD CARDS');
  assert.equal(await (await (await caches.open('unrelated-app-cache')).match(request('js/cards.js'))).text(), 'PRIVATE OTHER APP');
}

test('VM network: установка ждёт все 16 настоящих ресурсов и сохраняет их одним атомарным пакетом', async () => {
  const sw = worker();
  assert.equal(sw.assets.length, 16);
  assert.equal(new Set(sw.assets).size, 16);
  sw.assets.forEach((url) => localFile(url, sw.scope));
  let release;
  sw.network.gates.set(sw.assets.at(-1), new Promise((resolve) => { release = resolve; }));
  let finished = false;
  const installing = sw.lifecycle('install').then(() => { finished = true; });
  await microtasks();
  assert.equal(sw.network.calls.length, 16);
  assert.equal(finished, false);
  assert.equal(sw.caches.stores.get(sw.cacheName).size, 0, 'до последнего ответа ни один файл пакета не опубликован в кэше');
  release();
  await installing;
  assert.equal(sw.caches.batches.length, 1);
  assert.deepEqual(sw.caches.batches[0].urls.slice().sort(), sw.assets.slice().sort());
  assert.ok(sw.network.calls.every(({ cache }) => cache === 'reload'), 'установка обновляет HTTP-кэш, а не берёт отдельные старые файлы');
  const cache = await sw.caches.open(sw.cacheName);
  assert.deepEqual((await cache.keys()).map(({ url }) => url).sort(), sw.assets.slice().sort());
  for (const url of sw.assets) await assertActualBytes(await cache.match(url), url);
  assert.deepEqual(sw.takeovers, []);
});

test('VM network: HTTP 500 при установке не оставляет частичный комплект и не меняет старый или чужой кэш', async () => {
  const caches = memoryCaches();
  await seedOldCaches(caches);
  const sw = worker({ caches });
  sw.network.overrides.set(absolute('js/cards.js'), 500);
  await assert.rejects(sw.lifecycle('install'), /VM network 500/);
  assert.equal(caches.stores.get(sw.cacheName).size, 0);
  await assertOldCaches(caches);
  assert.deepEqual(caches.deletes, []);
  assert.deepEqual(sw.takeovers, []);
});

test('VM network: offline-старт покрывает настоящий HTML, весь граф импортов, CSS, manifest и четыре иконки', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  sw.network.mode = 'offline';
  const cached = new Set(sw.assets);
  for (const url of sw.assets) await assertActualBytes(await fromCache(sw, request(url)), url);
  const indexURL = absolute('index.html');
  const index = await (await fromCache(sw, request(SCOPE, { navigation: true }))).text();
  assert.equal(index, fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
  const localLinks = [...index.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"[^>]*>/g)]
    .map((match) => absolute(match[1], indexURL)).filter((url) => new URL(url).origin === new URL(SCOPE).origin);
  for (const url of localLinks) {
    assert.ok(cached.has(url), `точная ссылка из настоящего HTML есть в precache: ${url}`);
    await assertActualBytes(await fromCache(sw, request(url)), url);
  }
  const entry = localLinks.find((url) => new URL(url).pathname.endsWith('/js/app.js'));
  assert.ok(entry);
  const pending = [entry], visited = new Set();
  let edges = 0;
  while (pending.length) {
    const url = pending.pop();
    if (visited.has(url)) continue;
    visited.add(url);
    assert.ok(cached.has(url), `импорт доступен offline с точной query: ${url}`);
    const code = await (await fromCache(sw, request(url))).text();
    for (const match of code.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) { edges++; pending.push(absolute(match[1], url)); }
  }
  assert.equal(visited.size, 8, 'восемь настоящих JS-модулей, без legacy-зависимостей');
  assert.equal(edges, 13);
  const manifestURL = absolute('manifest.webmanifest');
  const manifest = await (await fromCache(sw, request(manifestURL))).json();
  for (const { src } of manifest.icons) {
    const url = absolute(src, manifestURL);
    assert.ok(cached.has(url));
    await assertActualBytes(await fromCache(sw, request(url)), url);
  }
  assert.ok(cached.has(absolute(manifest.start_url, manifestURL)));
  assert.equal(sw.network.calls.length, 16, 'после установки нет ни одного сетевого запроса');
  assert.equal(sw.caches.puts.length, 0, 'нет runtime-дописок в неизменяемый комплект');
});

test('VM network: HTTP 500 и зависшая сеть не задерживают уже сохранённые ресурсы', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  for (const mode of ['500', 'pending']) {
    sw.network.mode = mode;
    for (const url of [absolute('index.html'), absolute('js/cards.js'), sw.assets.find((asset) => asset.includes('/js/app.js?'))]) {
      await assertActualBytes(await fromCache(sw, request(url)), url);
    }
  }
  assert.equal(sw.network.calls.length, 16);
});

test('VM network: новый worker использует только свой комплект и не захватывает старые вкладки или кэши', async () => {
  const caches = memoryCaches();
  await seedOldCaches(caches);
  const sw = worker({ caches });
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  sw.network.mode = 'offline';
  assert.notEqual(sw.cacheName, 'kt-v11');
  assert.ok(sw.cacheName.includes(SCOPE));
  await assertActualBytes(await fromCache(sw, request('js/cards.js')), absolute('js/cards.js'));
  await assertActualBytes(await fromCache(sw, request(SCOPE, { navigation: true })), absolute('index.html'));
  await assertOldCaches(caches);
  assert.deepEqual(sw.takeovers, [], 'worker не вызывает skipWaiting или clients.claim');
  assert.deepEqual(caches.deletes, [], 'не удаляются ни старые, ни чужие имена кэша');
});

test('VM network: две области приложения на одном origin получают разные имена и наборы кэша', async () => {
  const caches = memoryCaches();
  const first = worker({ caches });
  await first.lifecycle('install');
  const second = worker({ caches, scope: 'https://example.test/another-poker/' });
  await second.lifecycle('install');
  assert.notEqual(first.cacheName, second.cacheName);
  assert.equal(caches.stores.get(first.cacheName).size, 16);
  assert.equal(caches.stores.get(second.cacheName).size, 16);
  assert.equal(first.fetch(request(second.scope, { navigation: true })).handled, false);
  assert.equal(second.fetch(request(first.scope, { navigation: true })).handled, false);
  await assertActualBytes(await fromCache(first, request(first.scope, { navigation: true })), absolute('index.html', first.scope), first.scope);
  await assertActualBytes(await fromCache(second, request(second.scope, { navigation: true })), absolute('index.html', second.scope), second.scope);
  assert.deepEqual(caches.deletes, []);
});

test('VM network: версия в query сравнивается точно, другие версии JS/CSS не получают случайный cached-файл', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  const versioned = sw.assets.filter((url) => /\.(?:js|css)\?/.test(url));
  assert.ok(versioned.length >= 2);
  for (const url of versioned) {
    await assertActualBytes(await fromCache(sw, request(url)), url);
    const other = new URL(url); other.search = '?v=unknown-build';
    const bare = new URL(url); bare.search = '';
    const extra = new URL(url); extra.searchParams.set('unexpected', '1');
    for (const variant of [other, bare, extra]) assert.equal(sw.fetch(request(variant.href)).handled, false, variant.href);
  }
  assert.equal(sw.network.calls.length, 16);
  assert.equal(sw.caches.stores.get(sw.cacheName).size, 16);
});

test('VM network: навигация root/index с query получает оболочку; посторонние страницы не подменяются приложением', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  sw.network.mode = 'offline';
  for (const url of [SCOPE, absolute('index.html'), `${SCOPE}?source=homescreen`, absolute('index.html?source=homescreen')]) {
    await assertActualBytes(await fromCache(sw, request(url, { navigation: true })), absolute('index.html'));
  }
  for (const url of ['tests/mobile.html', 'private/account', 'other.html']) assert.equal(sw.fetch(request(url, { navigation: true })).handled, false);
  assert.equal(sw.fetch(request('index.html?source=fetch')).handled, false, 'исключение query относится только к навигации');
  assert.equal(sw.caches.stores.get(sw.cacheName).size, 16, 'query-алиасы не создают новые записи');
});

test('VM network: приватные, non-GET, no-store, внешние и неизвестные запросы остаются вне worker', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  const requests = [
    request('index.html', { method: 'POST', body: 'private form' }),
    request('js/cards.js', { method: 'HEAD' }),
    request('js/cards.js', { headers: { Authorization: 'Bearer private-test-token' } }),
    request(SCOPE, { navigation: true, headers: { Authorization: 'Bearer private-test-token' } }),
    request('js/cards.js', { cache: 'no-store' }),
    request(SCOPE, { navigation: true, cache: 'no-store' }),
    request('api/private'), request('tests/mobile.html'),
    request('https://example.test/other-app/private'),
    request('https://fonts.googleapis.com/css2?family=Example'),
    request('https://foreign.test/api/private'),
  ];
  for (const req of requests) assert.equal(sw.fetch(req).handled, false, `${req.method} ${req.url}`);
  await microtasks();
  assert.equal(sw.network.calls.length, 16, 'worker сам не делает сеть для пропущенных запросов');
  assert.equal(sw.caches.puts.length, 0);
  assert.equal(sw.caches.stores.get(sw.cacheName).size, 16);
});

test('VM network: утраченная запись известного комплекта даёт error без подмешивания сети или kt-v11', async () => {
  const caches = memoryCaches();
  await seedOldCaches(caches);
  const sw = worker({ caches });
  await sw.lifecycle('install');
  const cache = await caches.open(sw.cacheName);
  await cache.delete(request('js/cards.js'));
  const before = caches.puts.length;
  const response = await fromCache(sw, request('js/cards.js'));
  assert.equal(response.type, 'error');
  assert.equal(response.status, 0);
  assert.equal(response.body, null);
  assert.equal(sw.network.calls.length, 16);
  assert.equal(caches.puts.length, before);
  await assertOldCaches(caches);
  await assertActualBytes(await fromCache(sw, request('index.html')), absolute('index.html'));
});
