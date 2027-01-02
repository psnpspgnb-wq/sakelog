const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { indexedDB, IDBKeyRange } = require('fake-indexeddb');

const htmlPath = path.resolve(__dirname, '../index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
// Strip external CDN scripts/styles for the logic test (Tailwind/Lucide/Fonts are visual only)
html = html.replace(/<script src="https:[^"]+"><\/script>/g, '');
html = html.replace(/<link[^>]+fonts\.googleapis[^>]*>/g, '');
html = html.replace(/<link[^>]+preconnect[^>]*>/g, '');

const errors = [];
const dom = new JSDOM(html, {
  url: 'https://psnpspgnb-wq.github.io/sakelog/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.indexedDB = indexedDB;
    window.IDBKeyRange = IDBKeyRange;
    window.lucide = { createIcons() {} };
    window.tailwind = {};
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {} }));
    window.scrollTo = () => {};
    window.addEventListener('error', (e) => errors.push(String(e.message || e.error)));
  }
});
const { window } = dom;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const results = [];
function check(name, cond, extra='') { results.push(`${cond ? 'PASS' : 'FAIL'}: ${name} ${extra}`); }

(async () => {
  await sleep(800);
  const doc = window.document;
  check('total count = 2 (samples)', doc.getElementById('total-count').textContent.trim() === '2', `got=${doc.getElementById('total-count').textContent}`);
  const listText = doc.getElementById('log-list-container').textContent;
  check('list shows 花泉', listText.includes('花泉'));
  check('list shows ロ万', listText.includes('ロ万'));
  check('unique brands = 2', doc.getElementById('unique-brand-count').textContent.trim() === '2');

  // Search katakana ロマン should match kana ろまん
  const search = doc.getElementById('search-input');
  search.value = 'ロマン';
  window.handleFilterChange();
  await sleep(100);
  const filtered = doc.getElementById('log-list-container').textContent;
  check('search ロマン matches ロ万', filtered.includes('ロ万'));
  check('search ロマン hides 花泉', !filtered.includes('花泉 本醸造'));
  search.value = ''; window.handleFilterChange();

  // Limited filter
  window.toggleLimitedFilter();
  await sleep(100);
  const lim = doc.getElementById('log-list-container').textContent;
  check('limited filter shows ロ万 only', lim.includes('ロ万') && !lim.includes('花泉 本醸造'));
  window.toggleLimitedFilter();

  // Settings modal + storage text
  window.openSettingsModal();
  await sleep(100);
  check('settings modal visible', !doc.getElementById('settings-modal').classList.contains('hidden'));
  check('storage usage text filled', /記録 2 件/.test(doc.getElementById('storage-usage-text').textContent), doc.getElementById('storage-usage-text').textContent);
  check('sample delete button visible', !doc.getElementById('delete-samples-btn').classList.contains('hidden'));
  window.closeSettingsModal();

  // Save a new record (same brand variant: はないずみ with different spec text) -> grouping by brandKey
  window.openRecordModal();
  doc.getElementById('input-brand').value = '花泉';
  doc.getElementById('input-kana').value = 'はないずみ';
  doc.getElementById('input-brewery').value = '花泉酒造（福島県）';
  doc.getElementById('input-spec').value = '純米吟醸';
  doc.getElementById('input-date').value = '2026-12-16';
  doc.getElementById('input-memo').value = 'テスト記録';
  window.setRating(4);
  await window.saveRecord();
  await sleep(300);
  check('after save total = 3', doc.getElementById('total-count').textContent.trim() === '3', `got=${doc.getElementById('total-count').textContent}`);

  // Brand sort grouping: 花泉 本醸造 (kana はないずみ ほんじょうぞう) vs 花泉 (はないずみ) -> keys differ by spec reading; count check via brandKey of new record
  const logs = window.eval('sakeLogs');
  const newRec = logs.find(r => r.memo === 'テスト記録');
  check('new record has brandKey', !!newRec && !!newRec.brandKey, newRec && newRec.brandKey);
  check('new record has timestamps', !!newRec.createdAt && !!newRec.updatedAt);

  // Persistence: read back from IndexedDB directly
  const fromDb = await window.eval('idbGetAllRecords()');
  check('IndexedDB holds 3 records', fromDb.length === 3, `got=${fromDb.length}`);
  check('IndexedDB record has photo field', fromDb.every(r => typeof r.photo === 'string'));

  // Import merge: importing same export should add 0
  const payload = JSON.stringify({ app: 'SAKElog', schemaVersion: 4, records: logs });
  const before = logs.length;
  // simulate import logic via file input is hard; call normalize+merge path by dispatching importBackupJson with a fake event
  const fakeFile = new window.File([payload], 'backup.json', { type: 'application/json' });
  const importResult = await window.importBackupJson({ target: { files: [fakeFile], value: '' } });
  const afterLogs = window.eval('sakeLogs');
  check('import merge keeps count (no dup, no wipe)', afterLogs.length === before, `before=${before} after=${afterLogs.length}`);
  check('import resolves after persistence completes', importResult.ok === true && importResult.total === before, JSON.stringify(importResult));

  // Import persistence failure must not report success or leave the in-memory list merged.
  const beforeFailedImport = JSON.stringify(window.eval('sakeLogs'));
  const originalIdbPutAllRecords = window.idbPutAllRecords;
  const originalSetItem = window.Storage.prototype.setItem;
  window.idbPutAllRecords = async () => { throw new Error('injected IndexedDB failure'); };
  window.Storage.prototype.setItem = function () { throw new Error('injected localStorage quota failure'); };
  const failedPayload = JSON.stringify({
    app: 'SAKElog',
    schemaVersion: 4,
    records: [{ id: 'import-failure-record', brand: '保存失敗テスト酒', date: '2026-12-17' }]
  });
  const failedFile = new window.File([failedPayload], 'failure.json', { type: 'application/json' });
  const failedImportResult = await window.importBackupJson({ target: { files: [failedFile], value: '' } });
  window.Storage.prototype.setItem = originalSetItem;
  window.idbPutAllRecords = originalIdbPutAllRecords;
  check('failed import returns persistence failure', failedImportResult.ok === false && failedImportResult.reason === 'persistence-failed', JSON.stringify(failedImportResult));
  check('failed import rolls back in-memory records', JSON.stringify(window.eval('sakeLogs')) === beforeFailedImport);

  // IndexedDB failure with a successful localStorage fallback is reported distinctly.
  window.idbPutAllRecords = async () => { throw new Error('injected IndexedDB unavailable'); };
  const fallbackImportResult = await window.importBackupJson({ target: { files: [fakeFile], value: '' } });
  window.idbPutAllRecords = originalIdbPutAllRecords;
  check('fallback import reports fallback persistence', fallbackImportResult.ok === true && fallbackImportResult.fallback === true, JSON.stringify(fallbackImportResult));

  // AI no-key guidance (no network)
  window.openRecordModal();
  await window.runAiLabelAnalysis();
  const status = doc.getElementById('ai-status-msg').textContent;
  check('AI no-key guidance shown', status.includes('Gemini APIキー'), status.slice(0, 60));

  // Detail modal history
  const roma = window.eval('sakeLogs').find(r => r.brand.includes('ロ万'));
  window.openDetailModal(roma.id);
  check('detail brand shown', doc.getElementById('detail-brand').textContent.includes('ロ万'));

  // Delete samples
  window.confirm = () => true;
  window.deleteSampleRecords();
  await sleep(200);
  const finalLogs = window.eval('sakeLogs');
  check('samples deleted, test record remains', finalLogs.length === 1 && finalLogs[0].memo === 'テスト記録', `n=${finalLogs.length}`);


  // ---- v1.1 UX checks ----
  // date group header (today/yesterday labels)
  check('date header 今日 or date shown', /今日|昨日|年.*月.*日/.test(doc.getElementById('log-list-container').textContent));
  // card has no LINE button now
  check('card LINE button removed', !doc.getElementById('log-list-container').innerHTML.includes('shareRecordToLine'));
  // record modal: dirty close asks confirm
  window.openRecordModal();
  doc.getElementById('input-brand').value = 'テスト銘柄';
  window.requestCloseRecordModal();
  check('dirty close shows confirm sheet', !doc.getElementById('confirm-sheet').classList.contains('hidden'));
  doc.getElementById('confirm-cancel-btn').click();
  check('confirm cancel keeps modal open', !doc.getElementById('record-modal').classList.contains('hidden'));
  // brand error inline (clear brand then save)
  doc.getElementById('input-brand').value = '';
  await window.saveRecord();
  check('brand error shown inline', !doc.getElementById('brand-error').classList.contains('hidden'));
  // memo tag toggle on/off
  const tagBtn = doc.querySelector('.memo-tag[data-tag="冷酒でスッキリ"]');
  window.toggleMemoTag(tagBtn);
  check('tag added', doc.getElementById('input-memo').value.includes('冷酒でスッキリ'));
  window.toggleMemoTag(tagBtn);
  check('tag removed on second tap', !doc.getElementById('input-memo').value.includes('冷酒でスッキリ'));
  // rating word
  window.setRating(5, true);
  check('rating word 最高', doc.getElementById('rating-word').textContent === '最高');
  // save valid record then delete with undo
  doc.getElementById('input-brand').value = '削除テスト酒';
  doc.getElementById('input-kana').value = 'さくじょてすと';
  await window.saveRecord();
  await sleep(200);
  const delRec = window.eval('sakeLogs').find(r => r.brand === '削除テスト酒');
  check('delete-test record saved', !!delRec);
  window.openDetailModal(delRec.id);
  window.requestDeleteCurrentDetailRecord();
  check('delete confirm sheet shown', !doc.getElementById('confirm-sheet').classList.contains('hidden'));
  doc.getElementById('confirm-ok-btn').click();
  await sleep(300);
  check('record deleted', !window.eval('sakeLogs').some(r => r.brand === '削除テスト酒'));
  check('undo button visible', !doc.getElementById('toast-action').classList.contains('hidden'));
  doc.getElementById('toast-action').click();
  await sleep(200);
  check('undo restores record', window.eval('sakeLogs').some(r => r.brand === '削除テスト酒'));
  // details opens on edit
  const anyRec = window.eval('sakeLogs')[0];
  window.openRecordModal(anyRec);
  check('details open when editing', doc.getElementById('record-details').open === true);
  window.closeRecordModal();
  // settings has install block
  window.openSettingsModal();
  check('install block inside settings modal', doc.getElementById('settings-modal').contains(doc.getElementById('install-guide-text')));
  window.closeSettingsModal();


  // ---- v1.2 icon/taste checks ----
  window.openRecordModal();
  doc.getElementById('input-brand').value = 'チャートテスト酒';
  window.setTasteSliders({ sweet: 4, acidity: 3, umami: 3, aroma: 5, finish: 3 });
  await window.saveRecord();
  await sleep(200);
  const sample = window.eval('sakeLogs').find(r => r.brand === 'チャートテスト酒');
  window.openDetailModal(sample.id);
  const chartHtml = doc.getElementById('detail-taste-chart').innerHTML;
  check('radar chart svg rendered', chartHtml.includes('<svg') && chartHtml.includes('taste-poly'));
  check('radar labels present', chartHtml.includes('甘み') && chartHtml.includes('キレ'));
  check('taste summary shown', doc.getElementById('detail-taste-summary').textContent.includes('香り華やかな'));
  check('taste chips show values', doc.getElementById('detail-taste-chips').textContent.includes('香り 5'));
  check('taste source = recorded', doc.getElementById('detail-taste-source').textContent.includes('記録した味わい'));
  // estimate from text
  const est = window.estimateTasteFromText('甘みと旨みがしっかり、後味はすっきりキレる');
  check('estimate: sweet>=3', est && est.sweet >= 3);
  check('estimate: finish>=3', est && est.finish >= 3);
  check('estimate: no keywords -> null', window.estimateTasteFromText('普通のお酒') === null);
  // AI apply sets sliders
  window.openRecordModal();
  window.applyAiResultToForm({ brand: 'AI味テスト', taste: { sweet: 5, acidity: 1, umami: 3, aroma: 4, finish: 2 } });
  check('AI taste sets slider', doc.getElementById('taste-sweet').value === '5' && doc.getElementById('taste-acidity').value === '1');
  check('slider label updated', doc.getElementById('taste-sweet-label').textContent === '強い');
  await window.saveRecord();
  await sleep(200);
  const aiRec = window.eval('sakeLogs').find(r => r.brand === 'AI味テスト');
  check('taste saved on record', !!aiRec && aiRec.taste && aiRec.taste.sweet === 5 && aiRec.taste.aroma === 4);
  // record without taste & no keywords -> guidance
  window.openRecordModal();
  doc.getElementById('input-brand').value = '無味テスト酒';
  doc.getElementById('input-ai-notes').value = '';
  doc.getElementById('input-memo').value = '';
  await window.saveRecord();
  await sleep(200);
  const plainRec = window.eval('sakeLogs').find(r => r.brand === '無味テスト酒');
  check('plain record has no taste', !!plainRec && !plainRec.taste);
  window.openDetailModal(plainRec.id);
  check('guidance shown when no taste', doc.getElementById('detail-taste-chart').textContent.includes('チャートが表示されます'));
  // estimated chart from memo keywords
  window.openRecordModal(plainRec);
  doc.getElementById('input-memo').value = '華やかな香りと甘み、キレも良い';
  await window.saveRecord();
  await sleep(200);
  window.openDetailModal(plainRec.id);
  check('estimated chart from memo', doc.getElementById('detail-taste-chart').innerHTML.includes('taste-poly') && doc.getElementById('detail-taste-source').textContent.includes('推定'));
  window.closeDetailModal();


  // ---- AI pipeline mock tests (v1.3 verification) ----
  window.AbortController = window.AbortController || AbortController;
  window.eval("appSettings.customApiKey = 'TESTKEY-1234567890'");
  window.__aiRetryDelayMs = 10;
  let lastFetch = null;
  const aiJson = JSON.stringify({
    brand: 'モック純米吟醸', kana: 'もっく', brewery: 'モック酒造（福島）', spec: '純米吟醸',
    isLimited: true, aiNotes: '華やかな香りと甘み、キレのよい味わい。冷酒がおすすめ。',
    taste: { sweet: 4, acidity: 3, umami: 3, aroma: 5, finish: 4 }
  });
  window.fetch = async (url, opts) => {
    lastFetch = { url, opts };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: aiJson }] } }] }) };
  };
  window.openRecordModal();
  doc.getElementById('input-brand').value = 'モック';
  await window.runAiLabelAnalysis();
  check('AI: endpoint is gemini-3.8-flash generateContent', lastFetch && lastFetch.url.includes('gemini-3.8-flash:generateContent'));
  check('AI: key sent via header', lastFetch && lastFetch.opts.headers['x-goog-api-key'] === 'TESTKEY-1234567890');
  const body1 = JSON.parse(lastFetch.opts.body);
  check('AI: no google_search tool (free tier only)', !body1.tools);
  check('AI: brand-only path has no inlineData', !JSON.stringify(body1).includes('inlineData'));
  check('AI: brand filled', doc.getElementById('input-brand').value === 'モック純米吟醸');
  check('AI: brewery filled', doc.getElementById('input-brewery').value.includes('モック酒造'));
  check('AI: limited set', window.eval('currentRecordLimited') === true);
  check('AI: taste sliders set', doc.getElementById('taste-aroma').value === '5' && doc.getElementById('taste-finish').value === '4');
  check('AI: details auto-opened', doc.getElementById('record-details').open === true);
  check('AI: success status', doc.getElementById('ai-status-msg').textContent.includes('解析完了'));
  check('AI: button re-enabled', doc.getElementById('ai-analyze-btn').disabled === false);
  // photo path + markdown-fenced JSON
  window.fetch = async (url, opts) => {
    lastFetch = { url, opts };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '```json\n' + aiJson + '\n```' }] } }] }) };
  };
  window.setPhotoPreview('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  await window.runAiLabelAnalysis();
  const body2 = JSON.parse(lastFetch.opts.body);
  check('AI: photo path sends inlineData jpeg', JSON.stringify(body2).includes('"mimeType":"image/jpeg"'));
  check('AI: fenced JSON parsed', doc.getElementById('input-kana').value === 'もっく');
  // 403 error path
  window.fetch = async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'API key not valid' } }) });
  await window.runAiLabelAnalysis();
  check('AI: 403 shows friendly key error', doc.getElementById('ai-status-msg').textContent.includes('APIキーが無効'));
  check('AI: button re-enabled after error', doc.getElementById('ai-analyze-btn').disabled === false);
  // quota error on primary -> fallback model succeeds, still no tools
  let fetchCount = 0;
  window.fetch = async (url, opts) => {
    fetchCount++;
    lastFetch = { url, opts };
    if (url.includes('gemini-3.8-flash')) {
      return { ok: false, status: 429, json: async () => ({ error: { message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: aiJson }] } }] }) };
  };
  await window.runAiLabelAnalysis();
  check('AI: quota falls back to lite model without tools', fetchCount === 2 && !JSON.parse(lastFetch.opts.body).tools);
  check('AI: fallback success noted', doc.getElementById('ai-status-msg').textContent.includes('解析完了'));
  // primary model unavailable (new-user gating) -> fallback model succeeds, same-model retry skipped
  fetchCount = 0;
  window.fetch = async (url, opts) => {
    fetchCount++;
    lastFetch = { url, opts };
    if (url.includes('gemini-3.8-flash')) {
      return { ok: false, status: 404, json: async () => ({ error: { message: 'This model models/gemini-3.8-flash is no longer available to new users.', status: 'NOT_FOUND' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: aiJson }] } }] }) };
  };
  await window.runAiLabelAnalysis();
  check('AI: model unavailable falls back to lite', fetchCount === 2 && lastFetch.url.includes('gemini-3.5-flash-lite:generateContent'));
  check('AI: fallback fills brand', doc.getElementById('input-brand').value === 'モック純米吟醸');
  // invalid key (400) -> friendly error, no retry
  fetchCount = 0;
  window.fetch = async () => { fetchCount++; return { ok: false, status: 400, json: async () => ({ error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }) }; };
  await window.runAiLabelAnalysis();
  check('AI: invalid key stops without retry', fetchCount === 1 && doc.getElementById('ai-status-msg').textContent.includes('APIキーが無効'));
  // transient network failure -> automatic retry succeeds
  let netCalls = 0;
  window.fetch = async (url, opts) => {
    netCalls++;
    if (netCalls === 1) throw new TypeError('Failed to fetch');
    lastFetch = { url, opts };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: aiJson }] } }] }) };
  };
  await window.runAiLabelAnalysis();
  check('AI: transient network failure retried', netCalls === 2 && doc.getElementById('ai-status-msg').textContent.includes('解析完了'));
  // server 503 through round 1 -> delayed round 2 succeeds
  let srvCalls = 0;
  window.fetch = async (url, opts) => {
    srvCalls++;
    lastFetch = { url, opts };
    if (srvCalls <= 3) return { ok: false, status: 503, json: async () => ({ error: { message: 'model overloaded', status: 'UNAVAILABLE' } }) };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: aiJson }] } }] }) };
  };
  await window.runAiLabelAnalysis();
  check('AI: 503 round retries after delay', srvCalls === 4 && doc.getElementById('ai-status-msg').textContent.includes('解析完了'));
  // persistent 503 -> failure detail shown
  window.fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: { message: 'model overloaded', status: 'UNAVAILABLE' } }) });
  await window.runAiLabelAnalysis();
  check('AI: persistent failure shows detail', doc.getElementById('ai-status-msg').textContent.includes('HTTP 503'));
  // network failure path
  window.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await window.runAiLabelAnalysis();
  check('AI: network error surfaced', doc.getElementById('ai-status-msg').textContent.includes('AI解析エラー'));

  // ---- OCR assist tests (v1.4) ----
  const ocrUnit = window.extractOcrCandidates([
    { text: '狼祭…', conf: 17, hRatio: 0.75 },
    { text: '鈍米大吟醸', conf: 64, hRatio: 0.05 },
    { text: '旭酒造株式会社', conf: 91, hRatio: 0.043 },
    { text: '限定', conf: 40, hRatio: 0.08 },
    { text: '営※>ぶ環', conf: 28, hRatio: 0.04 },
  ]);
  check('OCR unit: brand candidate first', ocrUnit.brands[0] === '狼祭');
  check('OCR unit: spec fuzzy-matched', ocrUnit.spec === '純米大吟醸');
  check('OCR unit: limited detected', ocrUnit.limited === true);
  check('OCR unit: brewery detected', ocrUnit.breweries[0] === '旭酒造株式会社');
  const ocrUnit2 = window.extractOcrCandidates([
    { text: '狼祭w', conf: 17, hRatio: 0.75 },
    { text: '導のタダ米mm', conf: 0, hRatio: 0.55 },
    { text: '山口県岩国市', conf: 87, hRatio: 0.03 },
    { text: 'ロ万', conf: 45, hRatio: 0.2 },
  ]);
  check('OCR unit: trailing latin noise stripped', ocrUnit2.brands[0] === '狼祭');
  check('OCR unit: mixed-script garbage excluded', !ocrUnit2.brands.some(b => b.includes('導')));
  check('OCR unit: address line excluded', !ocrUnit2.brands.some(b => b.includes('山口県')));
  check('OCR unit: katakana-kanji brand kept', ocrUnit2.brands.includes('ロ万'));
  const ocrBlocks = (lines) => ({ blocks: [{ paragraphs: [{ lines: lines.map(l => ({ words: [{ text: l.text, confidence: l.conf }], bbox: { x0: 0, y0: 0, x1: 100, y1: Math.round(l.hRatio * 600) } })) }] }] });
  let ocrCall = 0;
  let ocrMode = 'success';
  window.makeOcrImageDataUrl = async () => ({ dataUrl: 'data:image/png;base64,xx', height: 600 });
  window.Tesseract = {
    createWorker: async () => ({
      reinitialize: async () => {},
      setParameters: async () => {},
      recognize: async () => {
        if (ocrMode === 'empty') return { data: ocrBlocks([]) };
        ocrCall++;
        if (ocrCall === 1) return { data: ocrBlocks([{ text: '狼祭', conf: 17, hRatio: 0.75 }]) };
        if (ocrCall === 2) return { data: ocrBlocks([{ text: '鈍米大吟醸', conf: 64, hRatio: 0.05 }, { text: '旭酒造株式会社', conf: 91, hRatio: 0.043 }, { text: '限定', conf: 40, hRatio: 0.08 }]) };
        return { data: ocrBlocks([]) };
      },
    }),
  };
  window.openRecordModal();
  check('OCR: button hidden without photo', doc.getElementById('ocr-btn').classList.contains('hidden'));
  window.setPhotoPreview('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  check('OCR: button shown with photo', !doc.getElementById('ocr-btn').classList.contains('hidden'));
  await window.runOcrAssist();
  const candBox = doc.getElementById('ocr-candidates');
  check('OCR: candidates shown', !candBox.classList.contains('hidden') && candBox.textContent.includes('狼祭'));
  check('OCR: status done', doc.getElementById('ocr-status-msg').textContent.includes('読み取りました'));
  const brandChip = [...candBox.querySelectorAll('button')].find(b => b.textContent === '狼祭');
  brandChip.click();
  check('OCR: brand chip fills input', doc.getElementById('input-brand').value === '狼祭');
  const specChip = [...candBox.querySelectorAll('button')].find(b => b.textContent.includes('スペック：純米大吟醸'));
  specChip.click();
  check('OCR: spec chip fills spec', doc.getElementById('input-spec').value === '純米大吟醸');
  check('OCR: spec chip sets limited', window.eval('currentRecordLimited') === true);
  check('OCR: spec chip opens details', doc.getElementById('record-details').open === true);
  const brewChip = [...candBox.querySelectorAll('button')].find(b => b.textContent === '旭酒造株式会社');
  brewChip.click();
  check('OCR: brewery chip fills input', doc.getElementById('input-brewery').value === '旭酒造株式会社');
  window.setPhotoPreview('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  check('OCR: photo change clears candidates', doc.getElementById('ocr-candidates').classList.contains('hidden'));
  ocrMode = 'empty';
  await window.runOcrAssist();
  check('OCR: empty result message', doc.getElementById('ocr-status-msg').textContent.includes('読み取れませんでした'));
  window.loadTesseractLibrary = async () => { throw new Error('load-failed'); };
  await window.runOcrAssist();
  check('OCR: load failure message', doc.getElementById('ocr-status-msg').textContent.includes('失敗しました'));
  check('OCR: button re-enabled after failure', doc.getElementById('ocr-btn').disabled === false);
  // ---- OCR offline asset warming (v1.5) ----
  const warmedUrls = [];
  window.fetch = async (url) => { warmedUrls.push(String(url)); return { ok: true, status: 200, json: async () => ({}) }; };
  window.eval('ocrAssetsWarmed = false');
  await window.warmOcrAssets();
  check('OCR: warm fetches worker+core+lang', warmedUrls.some(u => u.includes('worker.min.js')) && warmedUrls.some(u => u.includes('tesseract-core-simd-lstm.wasm')) && warmedUrls.some(u => u.includes('jpn.traineddata.gz')) && warmedUrls.some(u => u.includes('jpn_vert.traineddata.gz')));

  // ---- Place feature tests (v1.5) ----
  Object.defineProperty(window.navigator, 'geolocation', {
    value: { getCurrentPosition: (ok) => ok({ coords: { latitude: 35.68, longitude: 139.76 } }) },
    configurable: true,
  });
  window.fetch = async (url) => {
    if (String(url).includes('nominatim')) {
      return { ok: true, status: 200, json: async () => ({ name: '居酒屋テスト', address: { amenity: '居酒屋テスト', suburb: 'テスト町', city: 'テスト市' } }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  window.openRecordModal();
  await window.detectCurrentPlace();
  check('Place: detect fills name', doc.getElementById('input-place').value === '居酒屋テスト');
  check('Place: detect status', doc.getElementById('place-status').textContent.includes('入力しました'));
  doc.getElementById('input-brand').value = '場所テスト酒';
  await window.saveRecord();
  await sleep(200);
  const placeRec = window.eval('sakeLogs').find(r => r.brand === '場所テスト酒');
  check('Place: saved with coords', !!placeRec && placeRec.place === '居酒屋テスト' && placeRec.lat === 35.68 && placeRec.lng === 139.76);
  window.openDetailModal(placeRec.id);
  check('Place: detail shows place', doc.getElementById('detail-place').textContent === '居酒屋テスト' && !doc.getElementById('detail-place-row').classList.contains('hidden'));
  check('Place: detail map link', decodeURIComponent(doc.getElementById('detail-place-map').href).includes('35.68,139.76'));
  window.closeDetailModal();
  doc.getElementById('search-input').value = '居酒屋テスト';
  window.renderLogList();
  check('Place: search by place', doc.getElementById('log-list-container').textContent.includes('場所テスト酒'));
  doc.getElementById('search-input').value = '';
  window.renderLogList();
  let openedUrl = '';
  window.open = (u) => { openedUrl = u; return {}; };
  window.shareRecordToLine(placeRec.id);
  check('Place: LINE text includes place', decodeURIComponent(openedUrl).includes('場所：居酒屋テスト'));
  window.openRecordModal();
  const recentWrap = doc.getElementById('place-recent');
  check('Place: recent chips shown', !recentWrap.classList.contains('hidden') && recentWrap.textContent.includes('居酒屋テスト'));
  [...recentWrap.querySelectorAll('button')].find(b => b.textContent === '居酒屋テスト').click();
  check('Place: recent chip fills', doc.getElementById('input-place').value === '居酒屋テスト');
  Object.defineProperty(window.navigator, 'geolocation', {
    value: { getCurrentPosition: (ok, err) => err({ code: 1 }) },
    configurable: true,
  });
  await window.detectCurrentPlace();
  check('Place: permission denied message', doc.getElementById('place-status').textContent.includes('許可されていません'));
  window.closeRecordModal();
  // sample place migration (v1.5.1)
  const origLogsJson = JSON.stringify(window.eval('sakeLogs'));
  window.eval("sakeLogs = [{ id: 'sake-1', brand: '花泉 本醸造', place: '', photo: 'x' }, { id: 'sake-2', brand: 'ロ万', place: '', photo: 'x' }, { id: 'custom-1', brand: '自作酒', place: '', photo: 'x' }]");
  window.migrateSamplePlaces();
  const migrated = window.eval('sakeLogs');
  check('Place: sample places migrated', migrated[0].place === '自宅' && migrated[1].place === '地元の居酒屋' && migrated[2].place === '');
  window.eval('sakeLogs = ' + origLogsJson);
  window.renderLogList();
  window.eval("appSettings.customApiKey = ''");
  window.closeRecordModal();


  // ---- v1.3 detail layout checks ----
  const anyRec2 = window.eval('sakeLogs')[0];
  window.openDetailModal(anyRec2.id);
  const dscroll = doc.getElementById('detail-scroll');
  check('detail: photo inside scroll area', dscroll.contains(doc.getElementById('detail-photo')));
  check('detail: taste chart inside scroll area', dscroll.contains(doc.getElementById('detail-taste-box')));
  check('detail: header brand filled', doc.getElementById('detail-header-brand').textContent === anyRec2.brand);
  check('detail: header stars filled', doc.getElementById('detail-header-stars').textContent.includes('★'));
  check('detail: header outside scroll (fixed)', !dscroll.contains(doc.getElementById('detail-header')));
  window.onDetailScroll({ scrollTop: 50 });
  check('detail: header shadow after scroll', doc.getElementById('detail-header').classList.contains('shadow-md'));
  window.onDetailScroll({ scrollTop: 0 });
  check('detail: header shadow removed at top', !doc.getElementById('detail-header').classList.contains('shadow-md'));
  window.openPhotoLightbox();
  check('lightbox opens with photo', !doc.getElementById('photo-lightbox').classList.contains('hidden') && doc.getElementById('lightbox-photo').src.length > 10);
  window.closePhotoLightbox();
  check('lightbox closes', doc.getElementById('photo-lightbox').classList.contains('hidden'));
  window.closeDetailModal();

  // ---- v1.6.0 splash version checks ----
  const splash = doc.getElementById('splash-screen');
  // ---- v1.7.0 map checks ----
  check('map: nav has map button', !!doc.getElementById('nav-map-icon'));
  check('map: prefOfCoords Tokyo', window.prefOfCoords(35.69, 139.70) === '東京都', window.prefOfCoords(35.69, 139.70));
  check('map: prefOfCoords Sapporo', window.prefOfCoords(43.06, 141.35) === '北海道');
  check('map: prefFromText city alias', window.prefFromText('名古屋の酒屋') === '愛知県');
  check('map: breweryPrefOf parens', window.breweryPrefOf({ brewery: '旭酒造（山口県）' }) === '山口県');
  check('map: breweryPrefOf field', window.breweryPrefOf({ brewery: '花泉酒造', breweryPref: '福島県' }) === '福島県');
  window.showMapView();
  await sleep(100);
  const mapSvg = doc.getElementById('map-svg');
  check('map: 47 prefecture paths', mapSvg.querySelectorAll('path.mp-pref').length === 47, String(mapSvg.querySelectorAll('path.mp-pref').length));
  check('map: brewery mode total shows Fukushima samples', doc.getElementById('map-total').textContent.includes('都道府県'), doc.getElementById('map-total').textContent);
  check('map: sheet shows top prefecture', doc.getElementById('map-sheet').textContent.includes('献'));
  const fukushimaPath = mapSvg.querySelector('path[data-pref="福島県"]');
  check('map: Fukushima shaded (samples)', !!fukushimaPath && !fukushimaPath.classList.contains('mp0'), fukushimaPath ? fukushimaPath.className.baseVal || fukushimaPath.getAttribute('class') : 'missing');
  window.setMapMode('places');
  await sleep(50);
  check('map: places mode renders', mapSvg.querySelectorAll('path.mp-pref').length === 47);
  window.setMapMode('brewery');
  window.showListView(false);
  check('map: back to list', !doc.getElementById('log-list-container').classList.contains('hidden') && doc.getElementById('map-view').classList.contains('hidden'));
  // shop + breweryPref fields save
  window.openRecordModal();
  await sleep(50);
  doc.getElementById('input-brand').value = '地図テスト酒';
  doc.getElementById('input-shop').value = '酒屋テスト';
  doc.getElementById('input-brewpref').value = '山口県';
  await window.saveRecord();
  await sleep(100);
  const mapRec = window.eval('sakeLogs').find(r => r.brand === '地図テスト酒');
  check('map: shop saved', !!mapRec && mapRec.shopPlace === '酒屋テスト', mapRec ? JSON.stringify(mapRec.shopPlace) : 'not found');
  check('map: breweryPref saved', !!mapRec && mapRec.breweryPref === '山口県');
  // v1.7.1: nav icons + zoom clustering/labels
  check('nav: icons present', !!doc.querySelector('#nav-list-icon [data-lucide="list"]') && !!doc.querySelector('#nav-map-icon [data-lucide="map"]') && !!doc.querySelector('[data-lucide="notebook-pen"]'));
  const origLogsJson2 = JSON.stringify(window.eval('sakeLogs'));
  window.eval("sakeLogs = [{ id: 'c1', brand: 'A酒', place: '新宿の店', lat: 35.6938, lng: 139.7034, photo: 'x' }, { id: 'c2', brand: 'B酒', place: '池袋の店', lat: 35.7289, lng: 139.7109, photo: 'x' }]");
  window.showMapView();
  window.setMapMode('places');
  await sleep(50);
  check('map: nearby pins clustered at k=1', mapSvg.querySelectorAll('.mp-cluster').length === 1, String(mapSvg.querySelectorAll('.mp-cluster').length));
  window.eval('mapK = 14; mapTX = 0; mapTY = 0; renderMap();');
  await sleep(50);
  check('map: pins split when zoomed', mapSvg.querySelectorAll('.mp-cluster').length === 0 && mapSvg.querySelectorAll('.mp-pin').length === 2, `clusters=${mapSvg.querySelectorAll('.mp-cluster').length} pins=${mapSvg.querySelectorAll('.mp-pin').length}`);
  check('map: labels shown when zoomed', mapSvg.querySelectorAll('.mp-pin-label').length === 2 && mapSvg.textContent.includes('新宿の店'));
  check('map: pref labels shown when zoomed', mapSvg.querySelectorAll('.mp-pref-label').length > 0);
  window.eval('mapK = 1; mapTX = 0; mapTY = 0;');
  window.eval('sakeLogs = ' + origLogsJson2);
  // v1.7.2: zoom targets the selected prefecture and stays in bounds
  window.showMapView();
  window.setMapMode('brewery');
  await sleep(50);
  window.eval("mapSelPref = '福島県'; mapSelPin = -1; renderMap();");
  window.zoomMap(1); window.zoomMap(1); window.zoomMap(1); window.zoomMap(1);
  await sleep(50);
  const fukuVisible = window.eval("(() => { const p = MAP_PREFS.find(x => x.name === '福島県'); const sx = mapX(p.c[0]) * mapK + mapTX; const sy = mapY(p.c[1]) * mapK + mapTY; return sx > 0 && sx < 1000 && sy > 0 && sy < 860; })()");
  check('map: zoom keeps selected prefecture in view', fukuVisible === true);
  const inBounds = window.eval("mapTX <= 150 && mapTY <= 130 && mapTX >= 1000 - 1000 * mapK - 150 && mapTY >= 860 - 860 * mapK - 130");
  check('map: pan clamped in bounds', inBounds === true);
  window.eval('mapK = 1; mapTX = 0; mapTY = 0; renderMap();');
  window.showListView(false);

  // v1.7.4: GitHub issues #1 #2 #3
  check('nav: icon-only (no text labels)', !doc.getElementById('nav-list-label') && !doc.getElementById('nav-map-label'));
  check('nav: accessible names kept', !!doc.querySelector('button[aria-label="一覧を表示"]') && !!doc.querySelector('button[aria-label="酒の地図を表示"]') && !!doc.querySelector('button[aria-label="写真なしで手入力で記録"]'));
  check('header: gear settings entry', !!doc.querySelector('button[aria-label="設定（Gemini APIキーの登録と使い方）"] [data-lucide="settings"]'));
  check('header: no AI text label', !doc.getElementById('header-ai-label'));
  check('settings: usage guide card', doc.getElementById('settings-modal').textContent.includes('使い方') && !!doc.querySelector('#settings-modal a[href*="GUIDE.md"]'));
  check('settings: api key input can shrink', doc.getElementById('custom-api-key-input').className.includes('min-w-0'));
  check('ai: progress element exists', !!doc.getElementById('ai-progress') && !!doc.getElementById('ai-progress-text'));
  // issue #1: switching mode refits the view; no records in target mode -> whole Japan
  window.showMapView();
  window.setMapMode('brewery');
  window.eval('mapK = 8; mapTX = -2000; mapTY = -1500; renderMap();');
  const logsBeforeFit = JSON.stringify(window.eval('sakeLogs'));
  window.eval("sakeLogs = [{ id: 'f1', brand: 'F酒', brewery: '花泉酒造', breweryPref: '福島県', photo: 'x' }]");
  window.setMapMode('places');
  await sleep(50);
  check('map: mode switch to empty mode resets to whole Japan', window.eval('mapK') === 1 && window.eval('mapTX') === 0 && window.eval('mapTY') === 0, `k=${window.eval('mapK')} tx=${window.eval('mapTX')} ty=${window.eval('mapTY')}`);
  window.setMapMode('brewery');
  await sleep(50);
  check('map: mode switch fits target records', window.eval('mapK') > 1, `k=${window.eval('mapK')}`);
  const fitVisible = window.eval("(() => { const p = MAP_PREFS.find(x => x.name === '福島県'); const sx = mapX(p.c[0]) * mapK + mapTX; const sy = mapY(p.c[1]) * mapK + mapTY; return sx > 0 && sx < 1000 && sy > 0 && sy < 860; })()");
  check('map: fitted view shows the record prefecture', fitVisible === true);
  window.eval('sakeLogs = ' + logsBeforeFit);
  window.eval('mapK = 1; mapTX = 0; mapTY = 0; renderMap();');
  window.showListView(false);

  // v1.7.5: 案A（上段メニュー削除）+ ヘッダー再配置 + 端末追従テーマ + 下部余白
  check('top: 今夜の一献 row removed', !doc.body.textContent.includes('今夜の一献') && !doc.getElementById('sort-indicator-label'));
  check('header: emblem beside title', !!doc.querySelector('button[title="起動画面を表示"] #header-emblem') && !!doc.querySelector('button[title="起動画面を表示"] #header-title'));
  check('header: no moon toggle', !doc.getElementById('theme-toggle-btn'));
  check('theme: default follows system', window.eval('appSettings.themeMode') === 'system');
  check('theme: effectiveTheme resolves', ['light', 'dark'].includes(window.effectiveTheme()));
  window.setThemeMode('dark');
  check('theme: dark fixed applies', doc.documentElement.classList.contains('dark') && window.eval('appSettings.themeMode') === 'dark');
  window.setThemeMode('light');
  check('theme: light fixed applies', !doc.documentElement.classList.contains('dark'));
  window.setThemeMode('system');
  check('theme: settings segmented present', !!doc.getElementById('theme-mode-system') && !!doc.getElementById('theme-mode-light') && !!doc.getElementById('theme-mode-dark'));
  check('nav: reduced bottom padding class', !!doc.querySelector('.nav-safe-bottom'));

  check('splash: version at bottom', /SAKElog v\d+\.\d+\.\d+/.test(splash.textContent));
  check('splash: subtitle present', splash.textContent.includes('酒の一滴は血の一滴'));
  window.showSplashScreen();
  await sleep(2600);
  check('splash: re-shown stays until tap (no auto-hide)', !splash.classList.contains('hidden'));
  window.hideSplashScreen();
  await sleep(800);
  check('splash: tap hides re-shown splash', splash.classList.contains('hidden'));

  check('no window errors', errors.length === 0, errors.join(' | ').slice(0, 200));

  console.log(results.join('\n'));
  const fails = results.filter(r => r.startsWith('FAIL'));
  console.log(fails.length === 0 ? '\nALL PASS' : `\n${fails.length} FAILURES`);
  process.exit(fails.length === 0 ? 0 : 1);
})().catch(e => { console.log(results.join('\n')); console.error('TEST CRASH', e); process.exit(2); });
