// Service Worker unit test: OCR asset cache must survive app updates and serve offline.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const swCode = fs.readFileSync(path.join(__dirname, '../sw.js'), 'utf8');
const CACHE_NAME = (swCode.match(/CACHE_VERSION = '([^']+)'/) || [])[1];

function makeResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, type: 'basic', body,
    clone() { return makeResponse(body, status); },
    text: async () => body };
}

let online = true;
let navStatus = 200;
const fetchMock = async (req) => {
  if (!online) throw new Error('offline');
  const url = typeof req === 'string' ? req : req.url;
  if (url.includes('fonts.googleapis.com')) {
    return makeResponse('@font-face{src:url(https://fonts.gstatic.com/test.woff2)}');
  }
  if (typeof req === 'object' && req.mode === 'navigate') return makeResponse('nav:' + navStatus, navStatus);
  return makeResponse('data:' + url);
};

const cacheStores = new Map(); // name -> Map(url -> response)
function openCache(name) {
  if (!cacheStores.has(name)) cacheStores.set(name, new Map());
  const store = cacheStores.get(name);
  return Promise.resolve({
    addAll: async (urls) => { for (const u of urls) store.set(u, await fetchMock(u)); },
    put: async (req, res) => { store.set(typeof req === 'string' ? req : req.url, res); },
    match: async (req) => store.get(typeof req === 'string' ? req : req.url),
  });
}
const cachesMock = {
  open: openCache,
  keys: async () => [...cacheStores.keys()],
  delete: async (name) => cacheStores.delete(name),
  match: async (req) => {
    const url = typeof req === 'string' ? req : req.url;
    for (const store of cacheStores.values()) if (store.has(url)) return store.get(url);
    return undefined;
  },
};

const handlers = {};
const selfMock = {
  addEventListener: (type, fn) => { handlers[type] = fn; },
  skipWaiting: async () => {},
  clients: { claim: async () => {} },
  registration: { scope: 'https://psnpspgnb-wq.github.io/sakelog/' },
};

const sandbox = { self: selfMock, caches: cachesMock, fetch: fetchMock, URL, console };
vm.createContext(sandbox);
vm.runInContext(swCode, sandbox);

function fireFetch(url, mode = 'cors') {
  let responded = null;
  const event = {
    request: { method: 'GET', url, mode },
    respondWith: (p) => { responded = p; },
  };
  handlers.fetch(event);
  return responded;
}

(async () => {
  const results = [];
  const check = (name, cond) => results.push(`${cond ? 'PASS' : 'FAIL'}: ${name}`);

  // install
  let installDone;
  handlers.install({ waitUntil: (p) => { installDone = p; } });
  await installDone;
  check('install caches app shell', cacheStores.get(CACHE_NAME) && cacheStores.get(CACHE_NAME).size > 0);
  check('install precaches self-hosted tailwind', cacheStores.get(CACHE_NAME).has('./vendor/tailwind.js'));
  check('install precaches self-hosted lucide', cacheStores.get(CACHE_NAME).has('./vendor/lucide.js'));
  check('install precaches fonts CSS', [...cacheStores.get(CACHE_NAME).keys()].some((k) => k.includes('fonts.googleapis.com')));
  check('install precaches font files from CSS', cacheStores.get(CACHE_NAME).has('https://fonts.gstatic.com/test.woff2'));

  // navigation online OK -> network response, shell cached
  navStatus = 200;
  const nav1 = await fireFetch('https://psnpspgnb-wq.github.io/sakelog/', 'navigate');
  check('navigation online serves network', !!nav1 && nav1.body === 'nav:200');

  // navigation 404 (site withdrawn) -> cached shell, cache not overwritten
  navStatus = 404;
  const nav2 = await fireFetch('https://psnpspgnb-wq.github.io/sakelog/', 'navigate');
  check('navigation 404 falls back to cached shell', !!nav2 && nav2.body === 'nav:200');

  // navigation offline -> cached shell
  online = false;
  const nav3 = await fireFetch('https://psnpspgnb-wq.github.io/sakelog/', 'navigate');
  check('navigation offline serves cached shell', !!nav3 && nav3.body === 'nav:200');
  online = true;
  navStatus = 200;

  // v1.7.3: direct navigation to an asset under the scope must not be
  // intercepted and must not overwrite the cached shell
  const shellBefore = cacheStores.get(CACHE_NAME).get('./index.html');
  const assetNav = fireFetch('https://psnpspgnb-wq.github.io/sakelog/icons/icon-512.png', 'navigate');
  if (assetNav) await assetNav.catch(() => {});
  await new Promise((r) => setTimeout(r, 10));
  check('asset navigation not intercepted', assetNav === null);
  check('asset navigation leaves shell untouched', cacheStores.get(CACHE_NAME).get('./index.html') === shellBefore);

  // v1.7.3: index.html navigation is still a shell navigation
  const navIdx = await fireFetch('https://psnpspgnb-wq.github.io/sakelog/index.html', 'navigate');
  check('index.html navigation serves network', !!navIdx && navIdx.body === 'nav:200');

  // v1.7.4: unknown page-like subpath navigation falls back to the cached
  // shell when the network answers 404 (site-withdrawal survival). v1.7.3
  // passed these through and the host 404 showed instead of the app.
  navStatus = 404;
  const subNav = await fireFetch('https://psnpspgnb-wq.github.io/sakelog/nonexistent-check.html', 'navigate');
  check('subpath 404 navigation serves cached shell', !!subNav && subNav.body === 'nav:200', subNav ? subNav.body : 'null');
  const extlessNav = await fireFetch('https://psnpspgnb-wq.github.io/sakelog/this-page-does-not-exist', 'navigate');
  check('extensionless 404 navigation serves cached shell', !!extlessNav && extlessNav.body === 'nav:200', extlessNav ? extlessNav.body : 'null');
  navStatus = 200;
  const subNavOk = fireFetch('https://psnpspgnb-wq.github.io/sakelog/icons/icon.svg', 'navigate');
  check('asset (.svg) navigation still not intercepted', subNavOk === null);

  // OCR asset online -> cached in OCR cache
  const workerUrl = 'https://cdn.jsdelivr.net/npm/tesseract.js@7/dist/worker.min.js';
  const r1 = await fireFetch(workerUrl);
  check('ocr asset fetched online', !!r1);
  check('ocr asset stored in OCR cache', cacheStores.get('sakelog-ocr-assets-v1') && cacheStores.get('sakelog-ocr-assets-v1').has(workerUrl));

  // OCR asset offline -> served from cache
  online = false;
  const r2 = await fireFetch(workerUrl);
  check('ocr asset served offline from cache', !!r2 && r2.body === 'data:' + workerUrl);

  // lang asset also cached
  online = true;
  const langUrl = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz';
  await fireFetch(langUrl);
  check('lang asset stored in OCR cache', cacheStores.get('sakelog-ocr-assets-v1').has(langUrl));

  // activate with old caches -> OCR cache preserved, old app cache deleted
  cacheStores.set('sakelog-v18', new Map());
  let activateDone;
  handlers.activate({ waitUntil: (p) => { activateDone = p; } });
  await activateDone;
  check('activate keeps OCR cache', cacheStores.has('sakelog-ocr-assets-v1'));
  check('activate deletes old app cache', !cacheStores.has('sakelog-v18'));
  check('activate keeps current app cache', cacheStores.has(CACHE_NAME));

  // AI API never intercepted
  const r3 = fireFetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  check('AI API not intercepted', r3 === null);

  console.log(results.join('\n'));
  const fails = results.filter(r => r.startsWith('FAIL'));
  console.log(fails.length === 0 ? '\nALL PASS' : `\n${fails.length} FAILURES`);
  process.exit(fails.length === 0 ? 0 : 1);
})().catch(e => { console.error('SW TEST CRASH', e); process.exit(2); });
