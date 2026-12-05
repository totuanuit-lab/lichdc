// Service worker: chạy offline. Tăng VERSION mỗi khi cập nhật file.
const VERSION = 'lichdc-v1.14.1';
const ASSETS = [
  './', './index.html', './css/styles.css', './css/fonts.css',
  ...['400', '500', '600', '700', '800'].flatMap((w) => ['vietnamese', 'latin', 'latin-ext'].map((s) => `./fonts/bevietnampro-${w}-${s}.woff2`)),
  './js/app.js', './js/lunar.js', './js/holidays.js', './js/store.js', './js/recurrence.js', './js/cloud.js', './js/config.js', './js/media.js', './js/security.js', './js/autoplan.js', './js/report.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && !k.startsWith('cdc-')).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Cache trước, đồng thời cập nhật nền (stale-while-revalidate)
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // Trang chính: ưu tiên mạng để luôn thấy bản mới; mất mạng thì dùng bản đã lưu
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put('./index.html', copy)); } return res; })
      .catch(() => caches.open(VERSION).then((c) => c.match('./index.html'))));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const cached = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    return cached || (await net) || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error());
  }));
});
// Tóm tắt việc trong ngày khi app đóng (Periodic Background Sync, Chrome Android với app đã cài)
self.addEventListener('periodicsync', (e) => { if (e.tag === 'cdc-daily') e.waitUntil(dailyDigest()); });
async function dailyDigest() {
  const c = await caches.open('cdc-reminders');
  const r = await c.match('/__cdc_reminders.json'); if (!r) return;
  const { list } = await r.json();
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  const tk = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const today = (list || []).filter((x) => x.k === tk && !x.done);
  const flag = await c.match('/__cdc_notified');
  if (!today.length || (flag && (await flag.text()) === tk)) return;
  await c.put('/__cdc_notified', new Response(tk));
  await self.registration.showNotification(`Hôm nay có ${today.length} việc`, {
    body: today.slice(0, 6).map((x) => (x.t ? x.t + ' ' : '') + x.title).join('\n') + (today.length > 6 ? '\n…' : ''),
    icon: 'icons/icon-192.png', tag: 'cdc-daily',
  });
}
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('./'))));
});
