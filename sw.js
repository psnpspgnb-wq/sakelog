// SAKElog Service Worker — app shell precache + runtime cache for CDN assets
const CACHE_VERSION = 'sakelog-v50';
const OCR_CACHE = 'sakelog-ocr-assets-v1';
const APP_SHELL = [
  './',
  './index.html',
  './vendor/tailwind.js',
  './vendor/lucide.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon.svg'
];
// Tailwind and Lucide are self-hosted under ./vendor/ (precached with the app
// shell): the Tailwind CDN answers with a redirect and no CORS headers, so a
// Service Worker fetch can never precache it and a first-visit-then-offline
// launch used to lose all styling.
//
// Fonts still come from Google Fonts. The stylesheet references ~973 subset
// files (~20MB); precaching all of them made first install slow and heavy.
// Instead the SW precaches the stylesheet plus the kana/latin subsets, the
// page caches the subsets it actually used, and the runtime handler below
// caches any other subset fetched while online.
const FONTS_CSS_URL = 'https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600;700&family=Zen+Kaku+Gothic+New:wght@400;500;700&family=Zen+Old+Mincho:wght@600;700&display=swap';
const CORE_FONT_RANGES = [[0x0000, 0x00FF], [0x2000, 0x206F], [0x3000, 0x30FF], [0xFF00, 0xFFEF]];

// Google Fonts subsets are frequency slices whose unicode-range lists mix
// kana punctuation with kanji, so "intersects core" would match half of the
// 973 files. Precache only subsets that lie entirely in the core ranges;
// kanji subsets are cached by the page as they are used and by the runtime
// handler on later online loads.
function unicodeRangeIsCore(rangeText) {
  if (!rangeText) return true;
  let seen = false;
  for (const part of rangeText.split(',')) {
    const m = part.trim().match(/^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/i);
    if (!m) continue;
    seen = true;
    let lo, hi;
    if (m[1].includes('?')) { lo = parseInt(m[1].replace(/\?/g, '0'), 16); hi = parseInt(m[1].replace(/\?/g, 'F'), 16); }
    else { lo = parseInt(m[1], 16); hi = m[2] ? parseInt(m[2], 16) : lo; }
    if (!CORE_FONT_RANGES.some(([a, b]) => a <= lo && hi <= b)) return false;
  }
  return seen;
}

async function precacheCdnEssentials(cache) {
  try {
    const res = await fetch(FONTS_CSS_URL);
    if (!res || !(res.ok || res.type === 'opaque')) return;
    await cache.put(FONTS_CSS_URL, res.clone());
    const css = await res.clone().text();
    const fontUrls = [];
    for (const block of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
      const body = block[1];
      const src = body.match(/url\((https:[^)]+)\)/);
      if (!src) continue;
      const range = body.match(/unicode-range:\s*([^;]+);/);
      if (unicodeRangeIsCore(range ? range[1] : null)) fontUrls.push(src[1]);
    }
    await Promise.allSettled(fontUrls.map(async (fontUrl) => {
      const fontRes = await fetch(fontUrl);
      if (fontRes && (fontRes.ok || fontRes.type === 'opaque')) await cache.put(fontUrl, fontRes.clone());
    }));
  } catch (e) {}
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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION && k !== OCR_CACHE && k !== 'sakelog-fonts-v1').map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Never cache AI API or share endpoints
  if (['generativelanguage.googleapis.com', 'line.me', 'nominatim.openstreetmap.org', 'overpass-api.de'].includes(url.hostname)) return;

  // OCR assets (Tesseract.js): cache-first in a cache kept across app updates, so OCR works offline after first use
  if (url.hostname === 'cdn.jsdelivr.net' && /tesseract|paddleocr|onnxruntime/.test(url.pathname)) {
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
  // Only navigations to the app shell itself (scope root or index.html) may
  // refresh the cached shell. A direct navigation to an asset under the
  // scope (e.g. icons/icon-512.png) must pass through untouched: caching it
  // under './index.html' would overwrite the shell with asset bytes and
  // break the next offline launch. Other page-like navigations under the
  // scope (extensionless or .html paths) still fall back to the cached
  // shell on a non-OK response, so installed apps keep launching after
  // the site is withdrawn (v1.7.4: v1.7.3 narrowed this too far and a
  // nonexistent path showed the host 404 instead of the app).
  if (request.mode === 'navigate') {
    const scopePath = new URL(self.registration.scope).pathname;
    const isShellPath = url.pathname === scopePath || url.pathname === scopePath + 'index.html';
    const isAssetPath = /\.(png|jpe?g|gif|webp|svg|ico|js|mjs|css|json|webmanifest|woff2?|ttf|otf|txt|md|xml|pdf|map)$/i.test(url.pathname);
    if (isAssetPath) return;
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            if (isShellPath) {
              const copy = res.clone();
              caches.open(CACHE_VERSION).then((cache) => cache.put('./index.html', copy));
            }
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
