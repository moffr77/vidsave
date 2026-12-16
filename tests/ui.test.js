/* Headless UI test: loads the real index.html + app.js in jsdom with a fake
   Native bridge, then drives the real flows: paste -> resolve -> pick quality ->
   download -> progress -> done -> history -> open/share/remove, settings, sniff. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const WWW = '/home/sandbox/vidsave/app/assets/www';
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(WWW, 'app.js'), 'utf8');

const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: !!cond, detail: detail || '' });
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  [' + detail + ']' : ''));
}

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'file:///android_asset/www/index.html' });
const { window } = dom;
const doc = window.document;

// ---- fake native bridge -------------------------------------------------
const calls = [];
const historyStore = [];
const settingsStore = { theme: 'dark' };
window.Native = {
  resolve(url) { calls.push(['resolve', url]); },
  download(payload) { calls.push(['download', JSON.parse(payload)]); return JSON.parse(payload).id; },
  cancel(id) { calls.push(['cancel', id]); },
  getClipboard() { return 'https://www.tiktok.com/@tiktok/video/7106594312292453675'; },
  openBrowser(url) { calls.push(['openBrowser', url]); },
  closeBrowser() { calls.push(['closeBrowser']); },
  openUri(u) { calls.push(['openUri', u]); },
  shareUri(u) { calls.push(['shareUri', u]); },
  history() { return JSON.stringify(historyStore); },
  addHistory(json) { historyStore.unshift(JSON.parse(json)); },
  removeHistory(uri) { const i = historyStore.findIndex(h => h.uri === uri); if (i >= 0) historyStore.splice(i, 1); window.onHistory(JSON.stringify(historyStore)); },
  clearHistory() { historyStore.length = 0; window.onHistory('[]'); },
  getSettings() { return JSON.stringify(settingsStore); },
  setSettings(json) { Object.assign(settingsStore, JSON.parse(json)); },
  appInfo() { return JSON.stringify({ version: '1.0', package: 'com.moffr77.vidsave', worker: 'https://vidsave.moffr77.workers.dev', folder: 'فيديوهاتي' }); },
  toast() {},
};

window.eval(js);

function click(id) {
  const el = doc.getElementById(id);
  if (!el) throw new Error('missing element #' + id);
  el.dispatchEvent(new window.Event('click', { bubbles: true }));
  return el;
}

// 1. boot state
check('boot: history empty message visible', !doc.getElementById('histEmpty').classList.contains('hidden'));
check('boot: about filled with version', /١٫٠|١\.٠/.test(doc.getElementById('about').innerHTML) || doc.getElementById('about').innerHTML.includes('١٠'), doc.getElementById('about').textContent.slice(0, 40));
check('boot: save path uses folder name', doc.getElementById('savePath').textContent.includes('فيديوهاتي'), doc.getElementById('savePath').textContent);

// 2. paste button fills the field from the native clipboard
click('btnPaste');
check('paste: link filled', doc.getElementById('link').value.includes('tiktok.com'), doc.getElementById('link').value);

// 3. resolve flow
click('btnGo');
check('resolve: native called', calls.some(c => c[0] === 'resolve'), JSON.stringify(calls[calls.length - 1]));
check('resolve: button shows busy text', doc.getElementById('btnGo').querySelector('span').textContent === 'بيحلل…');

// 4. successful result render
window.onResolved(JSON.stringify({
  ok: true, site: 'tiktok', title: 'فيديو تجربة', thumb: 'https://example.com/t.jpg',
  items: [
    { label: 'أعلى جودة', ext: 'mp4', quality: 'hd', size: 3288875, url: 'https://cdn.example/a.mp4', referer: 'https://www.tiktok.com/', cookie: 'ttwid=1' },
    { label: 'بدون علامة مائية', ext: 'mp4', quality: 'hd', size: 3000000, url: 'https://cdn.example/b.mp4', referer: 'https://www.tiktok.com/', cookie: 'ttwid=1' },
  ],
}), 'https://www.tiktok.com/@tiktok/video/7106594312292453675');
check('result: card shown', !doc.getElementById('result').classList.contains('hidden'));
check('result: title rendered', doc.getElementById('rTitle').textContent === 'فيديو تجربة');
check('result: two quality chips', doc.querySelectorAll('#rQuals .qual').length === 2, String(doc.querySelectorAll('#rQuals .qual').length));
check('result: size in arabic-indic', doc.querySelector('#rQuals .qual .size').textContent.includes('م.ب'), doc.querySelector('#rQuals .qual .size').textContent);
check('result: site line arabic', doc.getElementById('rSite').textContent.includes('تيك توك'), doc.getElementById('rSite').textContent);
check('result: download button present', !!doc.querySelector('#rQuals .btn.primary'));

// 5. pick second quality then download
doc.querySelectorAll('#rQuals .qual')[1].dispatchEvent(new window.Event('click', { bubbles: true }));
check('result: second chip selected', doc.querySelectorAll('#rQuals .qual')[1].classList.contains('sel'));
doc.querySelector('#rQuals .btn.primary').dispatchEvent(new window.Event('click', { bubbles: true }));
const dlCall = calls.filter(c => c[0] === 'download').pop();
check('download: native called with picked url', dlCall && dlCall[1].url === 'https://cdn.example/b.mp4', dlCall ? dlCall[1].url : 'none');
check('download: referer and cookie passed', dlCall && dlCall[1].referer === 'https://www.tiktok.com/' && dlCall[1].cookie === 'ttwid=1');
check('download: active section visible', !doc.getElementById('activeWrap').classList.contains('hidden'));
const jobId = dlCall[1].id;

// 6. progress updates
window.onDownload(JSON.stringify({ id: jobId, state: 'running', pct: 42, bytes: 1380000, total: 3288875, speed: 900000 }));
const bar = doc.querySelector('#active .bar > i');
check('progress: bar width set', bar && bar.style.width === '42%', bar ? bar.style.width : 'no bar');
check('progress: percent in arabic-indic', doc.querySelector('#active .itemhead .muted').textContent.includes('٤٢'), doc.querySelector('#active .itemhead .muted').textContent);
check('progress: speed text', doc.querySelector('#active .meta').textContent.includes('/ث'), doc.querySelector('#active .meta').textContent);

// 7. cancel path
doc.querySelector('#active [data-cancel]').dispatchEvent(new window.Event('click', { bubbles: true }));
check('cancel: native cancel called', calls.some(c => c[0] === 'cancel'));
check('cancel: active section hidden again', doc.getElementById('activeWrap').classList.contains('hidden'));

// 8. done -> history
window.onDownload(JSON.stringify({ id: jobId, state: 'done', pct: 100, bytes: 3288875, total: 3288875, uri: 'content://media/external/video/media/123', name: 'فيديو تجربة.mp4', mime: 'video/mp4' }));
check('done: history stored natively', historyStore.length === 1, String(historyStore.length));
check('done: history row rendered', doc.querySelectorAll('#history .item').length === 1);
check('done: empty message hidden', doc.getElementById('histEmpty').classList.contains('hidden'));
check('done: row has open/share/delete', !!doc.querySelector('#history [data-open]') && !!doc.querySelector('#history [data-share]') && !!doc.querySelector('#history [data-del]'));

// 9. open + share from history
doc.querySelector('#history [data-open]').dispatchEvent(new window.Event('click', { bubbles: true }));
doc.querySelector('#history [data-share]').dispatchEvent(new window.Event('click', { bubbles: true }));
check('history: openUri called with content uri', calls.some(c => c[0] === 'openUri' && c[1] === 'content://media/external/video/media/123'));
check('history: shareUri called', calls.some(c => c[0] === 'shareUri'));

// 10. delete one row
doc.querySelector('#history [data-del]').dispatchEvent(new window.Event('click', { bubbles: true }));
check('history: delete removes row', doc.querySelectorAll('#history .item').length === 0);
check('history: empty message back', !doc.getElementById('histEmpty').classList.contains('hidden'));

// 11. error paths
window.onResolved(JSON.stringify({ ok: false, site: 'instagram', error: 'instagram_needs_login' }), 'https://www.instagram.com/reel/abc/');
check('error: instagram hint shown', !doc.getElementById('igHint').classList.contains('hidden'));
click('btnOpenIg');
check('error: instagram browser opened', calls.some(c => c[0] === 'openBrowser' && c[1].includes('instagram.com')));
window.onResolved(JSON.stringify({ ok: false, site: 'youtube', error: 'youtube_blocked' }), 'https://youtu.be/x');
check('error: youtube does not show ig hint', doc.getElementById('igHint').classList.contains('hidden'));

// 12. share-intent intake
window.onSharedLink('https://x.com/someone/status/1234567890123456789');
check('shared: link filled and resolve called', calls.some(c => c[0] === 'resolve' && c[1].includes('x.com')));

// 13. browser sniffer card -> download
window.onSniffed('https://cdn.example/sniffed.mp4', 'https://www.instagram.com/reel/abc/');
check('sniff: section shown', !doc.getElementById('sniffWrap').classList.contains('hidden'));
click('sniffDl');
const sniffDl = calls.filter(c => c[0] === 'download').pop();
check('sniff: download started with sniffed url', sniffDl && sniffDl[1].url === 'https://cdn.example/sniffed.mp4', sniffDl ? sniffDl[1].url : 'none');
check('sniff: referer is the page', sniffDl && sniffDl[1].referer.includes('instagram.com'));

// 14. settings
click('btnSettings');
check('settings: sheet opens', !doc.getElementById('settingsSheet').classList.contains('hidden'));
click('btnTheme');
check('settings: theme toggles to light', doc.body.classList.contains('light') && settingsStore.theme === 'light', JSON.stringify(settingsStore));
click('btnCloseSettings');
check('settings: sheet closes', doc.getElementById('settingsSheet').classList.contains('hidden'));

// 15. clear history button
historyStore.push({ id: 'x', title: 't', uri: 'content://media/1', at: Date.now() });
window.onHistory(JSON.stringify(historyStore));
click('btnClearHistory');
check('history: clear all works', historyStore.length === 0 && doc.querySelectorAll('#history .item').length === 0);

// 16. clear button
doc.getElementById('link').value = 'something';
click('btnClear');
check('clear: field emptied', doc.getElementById('link').value === '');

const failed = results.filter(r => !r.pass);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
if (failed.length) { console.log('FAILED: ' + failed.map(f => f.name).join(' | ')); process.exit(1); }
