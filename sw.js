// SAKElog Service Worker — app shell precache + runtime cache for CDN assets
const CACHE_VERSION = 'sakelog-v19';
const OCR_CACHE = 'sakelog-ocr-assets-v1';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon.svg'
];
// CDN essentials the app needs to render. Pre-cached best-effort at install so the
// app keeps working offline (and after the GitHub Pages site is withdrawn) even
// if the very first visit is the only online one.
const CDN_ESSENTIALS = [
  'https://cdn.tailwindcss.com',
  'https://cdn.jsdelivr.net/npm/lucide@0.469.0/dist/umd/lucide.min.js',
  'https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600;700&family=Zen+Kaku+Gothic+New:wght@400;500;700&family=Zen+Old+Mincho:wght@600;700&display=swap'
];

async function precacheCdnEssentials(cache) {
  await Promise.allSettled(CDN_ESSENTIALS.map(async (url) => {
    const res = await fetch(url);
    if (!res || !(res.ok || res.type === 'opaque')) return;
    await cache.put(url, res.clone());
    // For the Google Fonts stylesheet, also cache the font files it references.
    if (url.includes('fonts.googleapis.com')) {
      const css = await res.clone().text();
      const fontUrls = [...css.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]);
      await Promise.allSettled(fontUrls.map(async (fontUrl) => {
        const fontRes = await fetch(fontUrl);
        if (fontRes && (fontRes.ok || fontRes.type === 'opaque')) await cache.put(fontUrl, fontRes.clone());
      }));
    }
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(async (cache) => {
        await cache.addAll(APP_SHELL);
        await precacheCdnEssentials(cache);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION && k !== OCR_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Never cache AI API or share endpoints
  if (url.hostname === 'generativelanguage.googleapis.com' || url.hostname === 'line.me') return;

  // OCR assets (Tesseract.js): cache-first in a cache kept across app updates, so OCR works offline after first use
  if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('tesseract')) {
    event.respondWith(
      caches.open(OCR_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const res = await fetch(request);
        if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone());
        return res;
      })
    );
    return;
  }

  // Navigations: network first, fall back to cached shell (offline izakaya use).
  // A non-OK response (e.g. 404 after the site is withdrawn) must not replace
  // the cached shell — serve the cache instead so installed apps keep working.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put('./index.html', copy));
            return res;
          }
          return caches.match('./index.html').then((cached) => cached || res);
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Same-origin + CDN (Tailwind/Lucide/Fonts): stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
