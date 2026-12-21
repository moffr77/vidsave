/* Headless UI test for the 1.1 flow: one tap -> download, plus the secondary
   quality picker, history, settings, sniffer and error mapping. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const WWW = '/home/sandbox/vidsave/app/assets/www';
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(WWW, 'app.js'), 'utf8');

const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: !!cond });
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  [' + detail + ']' : ''));
}

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
const { window } = dom;
const doc = window.document;

const calls = [];
const historyStore = [];
const settingsStore = { theme: 'dark' };
const pings = [];
window.fetch = function (url) { pings.push(String(url)); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); };
window.Native = {
  resolve(u) { calls.push(['resolve', u]); },
  download(p) { const o = JSON.parse(p); calls.push(['download', o]); return o.id; },
  cancel(id) { calls.push(['cancel', id]); },
  sniff(u) { calls.push(['sniff', u]); },
  getClipboard() { return 'https://www.facebook.com/watch/?v=1600649710662213632'; },
  openBrowser(u) { calls.push(['openBrowser', u]); },
  closeBrowser() {}, openUri(u) { calls.push(['openUri', u]); }, shareUri(u) { calls.push(['shareUri', u]); },
  history() { return JSON.stringify(historyStore); },
  addHistory(j) { historyStore.unshift(JSON.parse(j)); },
  removeHistory(uri) { const i = historyStore.findIndex(h => h.uri === uri); if (i >= 0) historyStore.splice(i, 1); window.onHistory(JSON.stringify(historyStore)); },
  clearHistory() { historyStore.length = 0; window.onHistory('[]'); },
  getSettings() { return JSON.stringify(settingsStore); },
  setSettings(j) { Object.assign(settingsStore, JSON.parse(j)); },
  appInfo() { return JSON.stringify({ version: '1.1', folder: 'فيديوهاتي' }); },
  toast() {},
};

window.eval(js);
const click = (id) => {
  const el = doc.getElementById(id);
  if (!el) throw new Error('missing #' + id);
  el.dispatchEvent(new window.Event('click', { bubbles: true }));
};

// boot
// the warm-up is deferred past the first paint on purpose: no network in boot
check('boot: nothing is fetched before the first paint', pings.length === 0, pings.join(' '));
check('boot: empty history message', !doc.getElementById('histEmpty').classList.contains('hidden'));
check('boot: no result card on open', doc.getElementById('result').classList.contains('hidden'));

// paste + one tap download
click('btnPaste');
check('paste: link filled', doc.getElementById('link').value.includes('facebook.com'));
click('btnGo');
let dl = calls.filter(c => c[0] === 'download').pop();
check('one tap: download started immediately', !!dl, dl ? dl[1].url.slice(0, 60) : 'none');
check('one tap: uses the single-request /go endpoint', dl && dl[1].url.includes('/go?url='), dl ? dl[1].url.slice(0, 80) : '');
check('one tap: no resolve round trip', !calls.some(c => c[0] === 'resolve'));
check('one tap: progress row visible at once', !doc.getElementById('activeWrap').classList.contains('hidden'));
check('one tap: row shows a real title', /فيديو/.test(doc.querySelector('#active .itemhead b').textContent),
  doc.querySelector('#active .itemhead b').textContent);
check('one tap: row says it started', doc.querySelector('#active .itemhead .nowrap').textContent.indexOf('بيبدأ') === 0);

const jobId = dl[1].id;
window.onDownload(JSON.stringify({ id: jobId, state: 'running', pct: 35, bytes: 1700000, total: 5076682, speed: 2100000 }));
check('progress: bar width', doc.querySelector('#active .bar > i').style.width === '35%');
check('progress: latin percent', doc.querySelector('#active .itemhead .muted').textContent.includes('35%'));
window.onDownload(JSON.stringify({
  id: jobId, state: 'done', pct: 100, bytes: 5076682, total: 5076682,
  uri: 'content://media/external/video/media/7', name: 'how many frogs.mp4', mime: 'video/mp4',
  mediaUrl: 'https://cdn.example/media.mp4', mediaReferer: 'https://www.tiktok.com/',
}));
check('done: history row added', doc.querySelectorAll('#history .item').length === 1);
check('done: title from served filename', doc.querySelector('#history .item b').textContent.includes('how many frogs'), doc.querySelector('#history .item b').textContent);

// second tap on the same link uses the cached media url (no /go)
calls.length = 0;
click('btnGo');
dl = calls.filter(c => c[0] === 'download').pop();
check('repeat: cached media url used', dl && dl[1].url.includes('/proxy?u='), dl ? dl[1].url.slice(0, 70) : 'none');
check('repeat: no second resolve request', dl && !dl[1].url.includes('/go?'));

// secondary quality path
calls.length = 0;
doc.getElementById('link').value = 'https://www.facebook.com/watch/?v=1234567890';
click('btnOther');
check('quality link: resolve requested', calls.some(c => c[0] === 'resolve'));
window.onResolved(JSON.stringify({
  ok: true, site: 'x', title: 'فيديو إكس', thumb: '',
  items: [{ label: '720p', ext: 'mp4', quality: 'hd', size: 244207, url: 'https://cdn.example/a.mp4', referer: 'https://x.com/' },
          { label: '480p', ext: 'mp4', quality: 'sd', size: 120000, url: 'https://cdn.example/b.mp4', referer: 'https://x.com/' }],
}), 'https://www.facebook.com/watch/?v=1234567890');
check('quality sheet: card shown', !doc.getElementById('result').classList.contains('hidden'));
check('quality sheet: two options', doc.querySelectorAll('#rQuals .qual').length === 2);
doc.querySelectorAll('#rQuals .qual')[1].dispatchEvent(new window.Event('click', { bubbles: true }));
doc.querySelector('#rQuals .btn.primary').dispatchEvent(new window.Event('click', { bubbles: true }));
const picked = calls.filter(c => c[0] === 'download').pop();
check('quality sheet: picked url downloaded', picked && picked[1].url === 'https://cdn.example/b.mp4', picked ? picked[1].url : 'none');

// error mapping through the download event (a real job first: an error for an id
// the page never started is ignored on purpose)
doc.getElementById('link').value = 'https://www.instagram.com/reel/CDUMkliABpa/';
doc.getElementById('btnGo').dispatchEvent(new window.Event('click', { bubbles: true }));
const igJob = calls.filter(c => c[0] === 'download').pop();
window.onDownload(JSON.stringify({
  id: igJob ? igJob[1].id : 'jx', state: 'error', error: '{"ok":false,"error":"instagram_needs_login"}',
}));
check('error: instagram hint on failed download', !doc.getElementById('igHint').classList.contains('hidden'));

// history actions
doc.querySelector('#history [data-open]').dispatchEvent(new window.Event('click', { bubbles: true }));
doc.querySelector('#history [data-share]').dispatchEvent(new window.Event('click', { bubbles: true }));
check('history: open called', calls.some(c => c[0] === 'openUri'));
check('history: share called', calls.some(c => c[0] === 'shareUri'));
doc.querySelector('#history [data-del]').dispatchEvent(new window.Event('click', { bubbles: true }));
check('history: delete works', doc.querySelectorAll('#history .item').length === 0);

// sniffer + settings
window.onSniffed('https://cdn.example/sniffed.mp4', 'https://www.instagram.com/reel/x/');
check('sniff: card shown', !doc.getElementById('sniffWrap').classList.contains('hidden'));
click('sniffDl');
check('sniff: download started', calls.some(c => c[0] === 'download' && c[1].url === 'https://cdn.example/sniffed.mp4'));
click('btnSettings');
click('btnThemeLight');
check('settings: theme toggles', doc.body.classList.contains('light') && settingsStore.theme === 'light');
check('settings: light segment marked', doc.getElementById('btnThemeLight').classList.contains('on'));
click('btnThemeDark');
check('settings: back to dark', doc.body.classList.contains('dark') && settingsStore.theme === 'dark');
click('btnCloseSettings');

const failed = results.filter(r => !r.pass);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
if (failed.length) { console.log('FAILED: ' + failed.map(f => f.name).join(' | ')); process.exit(1); }
