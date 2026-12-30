/* Service Worker: funcionamento sem rede e notificações push.
 * Estratégia "rede primeiro": com internet, sempre a versão mais nova; sem
 * internet, a última cópia salva. Respostas do Supabase NUNCA são guardadas. */
const CACHE = 'sophia-caio-v10';
const SHELL = [
  './', 'index.html', 'manifest.json',
  'css/style.css', 'css/components.css', 'css/dashboard.css', 'css/responsive.css',
  'js/theme.js', 'js/config.js', 'js/supabase.js', 'js/utils.js', 'js/ui.js', 'js/icons.js', 'js/charts.js', 'js/store.js', 'js/period.js',
  'js/auth.js', 'js/app.js', 'js/pwa.js', 'js/payments.js', 'js/dashboard.js', 'js/transactions.js', 'js/recurring.js', 'js/accounts.js',
  'js/cards.js', 'js/invoices.js', 'js/loans.js', 'js/notifications.js', 'js/calendar.js', 'js/reports.js', 'js/settings.js',
  'js/vendor/supabase.js', 'js/vendor/jspdf.js', 'js/vendor/jspdf-autotable.js',
  'assets/hanken-grotesk.woff2', 'assets/bodoni-moda.woff2', 'assets/images/casal.webp', 'assets/images/monograma.webp', 'assets/images/monograma-p.webp',
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/favicon.png', 'assets/icons/badge-96.png',
];

let offlineUntil = 0;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sophia-caio-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const local = url.origin === self.location.origin && url.href.startsWith(self.registration.scope);
  if (request.method !== 'GET' || !local || /\/(rest|auth|functions)\/v1\//.test(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = () => cache.match(request, { ignoreSearch: true });
    // Rede fora ou lenta agora há pouco: vai direto à cópia salva, sem esperar arquivo por arquivo.
    if (Date.now() < offlineUntil) { const copy = await saved(); if (copy) return copy; }
    try {
      const response = await fetch(request, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      if (response.ok && response.type === 'basic') event.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch (error) {
      offlineUntil = Date.now() + 10000;
      const copy = await saved() || (request.mode === 'navigate' && await cache.match('index.html'));
      return copy || fetch(request);
    }
  })());
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data.json(); } catch { /* corpo ausente: usa o texto padrão */ }
  event.waitUntil((async () => {
    await self.registration.showNotification(data.title || 'Você tem contas para conferir', {
      body: data.body || 'Abra o aplicativo para ver os vencimentos.',
      icon: 'assets/icons/icon-192.png',
      badge: 'assets/icons/badge-96.png',
      tag: data.tag || 'vencimentos', // mesma tag substitui em vez de repetir
      data: { url: data.url || '#/notificacoes' },
      lang: 'pt-BR',
    });
    for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage({ type: 'push' });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Aceita só rotas internas do aplicativo.
  const route = String(event.notification.data?.url || '');
  const target = new URL(`index.html${route.startsWith('#/') ? route : '#/painel'}`, self.registration.scope).href;
  event.waitUntil((async () => {
    const [client] = await self.clients.matchAll({ type: 'window' });
    if (client) {
      client.postMessage({ type: 'navigate', route: new URL(target).hash });
      return client.focus();
    }
    return self.clients.openWindow(target);
  })());
});
