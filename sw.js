// Одна сборка — один полный набор ресурсов. При изменении сборки меняем версию кэша.
const SCOPE = new URL(self.registration.scope);
const CACHE = `poker-trainer:${SCOPE.href}:v12`;
const ASSETS = [
  './', 'index.html', 'css/style.css?v=20261212-phase6', 'manifest.webmanifest',
  'js/app.js?v=20261212-phase6', 'js/evaluator.js', 'js/cards.js',
  'js/training.js?v=20261212-phase4', 'js/training-topics.js?v=20261212-phase4',
  'js/training-view.js?v=20261212-phase4',
  'js/guide.js?v=20261212-phase2', 'js/guide-view.js?v=20261212-phase3',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];
const ASSET_URLS = ASSETS.map((path) => new URL(path, SCOPE).href);
const KNOWN_URLS = new Set(ASSET_URLS);
const INDEX_URL = new URL('index.html', SCOPE);

self.addEventListener('install', (e) => {
  // addAll завершает установку только целиком; сбой оставляет прежний worker активным.
  const requests = ASSET_URLS.map((url) => new Request(url, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

// Не перехватываем старые открытые страницы и не удаляем старые или чужие кэши.
// Новая сборка вступит в работу после закрытия всех страниц прежней версии.

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('authorization') || req.cache === 'no-store') return;
  const url = new URL(req.url);
  if (url.origin !== SCOPE.origin) return;

  // Только два адреса оболочки; другие страницы, включая тестовые, идут в сеть.
  const navigation = req.mode === 'navigate'
    && (url.pathname === SCOPE.pathname || url.pathname === INDEX_URL.pathname);
  const key = navigation ? INDEX_URL.href : KNOWN_URLS.has(url.href) ? url.href : null;
  if (!key) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Query — часть версии. Не дополняем старый набор одиночным файлом из новой сборки.
    return (await cache.match(key)) || Response.error();
  })());
});
