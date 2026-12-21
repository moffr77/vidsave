/* The next round: history filters, a list of links kept for later, the card that
   offers open/share right after a save, and a start that touches no network. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const WWW = '/home/sandbox/vidsave/app/assets/www';
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(WWW, 'app.js'), 'utf8');

let fails = 0;
function check(name, cond, detail) {
  if (!cond) fails++;
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  [' + detail + ']' : ''));
}

const store = {};
const calls = [];
let fetchCalls = 0;

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
const w = dom.window;
const doc = w.document;
w.localStorage.clear();
w.fetch = () => { fetchCalls++; return Promise.reject(new Error('offline')); };
w.Native = {
  sniff() {}, resolve() {},
  download(p) { const o = JSON.parse(p); calls.push(o); return o.id; },
  cancel() {}, getClipboard() { return ''; }, openBrowser() {}, closeBrowser() {},
  openUri(u) { store.opened = u; }, shareUri(u) { store.shared = u; },
  openFolder() {}, copy(t) { store.copied = t; },
  history() { return store.history || '[]'; }, addHistory(j) { store.history = j; },
  removeHistory() {}, clearHistory() {},
  getSettings() { return '{"theme":"dark"}'; }, setSettings() {}, setFolder() {},
  setBatch() {}, notifyBatch() {},
  appInfo() { return '{"version":"2.5","folder":"فيديوهاتي","folderKey":"movies_folder"}'; },
  toast() {},
};
w.eval(js);

check('start: nothing touches the network before the first paint', fetchCalls === 0, 'fetches=' + fetchCalls);

const downloads = () => calls;
const tap = (text) => {
  doc.getElementById('link').value = text;
  doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
};
const done = (id, uri, name, bytes) => w.onDownload(JSON.stringify({
  id, state: 'done', pct: 100, bytes: bytes || 1000, total: bytes || 1000,
  uri, name, mime: 'video/mp4',
}));

// 1. after a save, open and share are one tap away
tap('https://www.facebook.com/watch/?v=1600649710662213632');
done(downloads()[0].id, 'content://media/external/video/media/7', 'فيديو إكس 1.mp4', 5076682);
check('done card: appears after a download',
  !doc.getElementById('doneCard').classList.contains('hidden'));
check('done card: names the video', /فيديو إكس/.test(doc.getElementById('doneTitle').textContent),
  doc.getElementById('doneTitle').textContent);
check('done card: shows the size', /م\.ب/.test(doc.getElementById('doneHint').textContent),
  doc.getElementById('doneHint').textContent);
doc.getElementById('btnDoneOpen').dispatchEvent(new w.Event('click', { bubbles: true }));
check('done card: open opens the saved file', store.opened === 'content://media/external/video/media/7', store.opened);
doc.getElementById('btnDoneShare').dispatchEvent(new w.Event('click', { bubbles: true }));
check('done card: share shares the saved file', store.shared === 'content://media/external/video/media/7', store.shared);
doc.getElementById('btnDoneClose').dispatchEvent(new w.Event('click', { bubbles: true }));
check('done card: can be dismissed', doc.getElementById('doneCard').classList.contains('hidden'));

// 2. history filters
done('j2', 'content://media/external/video/media/8', 'فيديو إكس 2.mp4', 1000);
w.onResolved(JSON.stringify({ ok: false, site: 'x', error: 'nope' }), 'https://www.facebook.com/watch/?v=1600649710662213633');
tap('https://www.facebook.com/watch/?v=1600649710662213633');
const failId = downloads()[downloads().length - 1].id;
for (let i = 0; i < 4; i++) w.onDownload(JSON.stringify({ id: failId, state: 'error', error: 'nope' }));
w.onResolved(JSON.stringify({ ok: false, site: 'x', error: 'nope' }), 'https://www.facebook.com/watch/?v=1600649710662213633');

const rowsNow = () => doc.querySelectorAll('#history .item').length;
doc.getElementById('btnFilterAll').dispatchEvent(new w.Event('click', { bubbles: true }));
const all = rowsNow();
doc.getElementById('btnFilterDone').dispatchEvent(new w.Event('click', { bubbles: true }));
const onlyDone = rowsNow();
check('filter: "خلص" hides the failed ones', onlyDone < all && onlyDone > 0, `all=${all} done=${onlyDone}`);
check('filter: no failed row in the done view',
  !Array.prototype.some.call(doc.querySelectorAll('#history .item'), (r) => r.querySelector('[data-retry]')));
doc.getElementById('btnFilterFailed').dispatchEvent(new w.Event('click', { bubbles: true }));
const onlyFailed = rowsNow();
check('filter: "فشل" shows only the failed one', onlyFailed === 1, 'failed=' + onlyFailed);
check('filter: the failed view marks the button',
  doc.getElementById('btnFilterFailed').classList.contains('on'));
doc.getElementById('btnFilterAll').dispatchEvent(new w.Event('click', { bubbles: true }));
check('filter: "الكل" brings everything back', rowsNow() === all);

// 3. a list of links can wait for later
doc.getElementById('link').value = 'https://www.facebook.com/watch/?v=1600649710662217777 https://www.facebook.com/watch/?v=1600649710662218889';
doc.getElementById('link').dispatchEvent(new w.Event('input', { bubbles: true }));
check('queue: the save button appears for a list',
  !doc.getElementById('btnSaveQueue').classList.contains('hidden'));
doc.getElementById('btnSaveQueue').dispatchEvent(new w.Event('click', { bubbles: true }));
check('queue: the waiting card shows up', !doc.getElementById('queueCard').classList.contains('hidden'));
check('queue: it counts the links', /2/.test(doc.getElementById('queueTitle').textContent),
  doc.getElementById('queueTitle').textContent);
const before = downloads().length;
doc.getElementById('btnRunQueue').onclick();
check('queue: running it starts the first link', downloads().length === before + 1,
  'downloads=' + (downloads().length - before));
check('queue: the card goes away once it runs',
  doc.getElementById('queueCard').classList.contains('hidden'));

// 4. an interrupted batch is still waiting when the app opens again
w.localStorage.setItem('savedQueue', JSON.stringify(['https://www.facebook.com/watch/?v=1600649710662211111']));
const dom2 = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
const w2 = dom2.window;
w2.localStorage.setItem('savedQueue', JSON.stringify(['https://www.facebook.com/watch/?v=1600649710662211111']));
w2.fetch = () => Promise.reject(new Error('offline'));
w2.Native = {
  sniff() {}, resolve() {}, download() { return 'x'; }, cancel() {}, getClipboard() { return ''; },
  openBrowser() {}, closeBrowser() {}, openUri() {}, shareUri() {}, openFolder() {}, copy() {},
  history() { return '[]'; }, addHistory() {}, removeHistory() {}, clearHistory() {},
  getSettings() { return '{"theme":"dark"}'; }, setSettings() {}, setFolder() {},
  setBatch() {}, notifyBatch() {},
  appInfo() { return '{"version":"2.5"}'; }, toast() {},
};
w2.eval(js);
check('resume: a waiting list survives a restart',
  !w2.document.getElementById('queueCard').classList.contains('hidden'));
check('resume: it says what is waiting',
  /لينك/.test(w2.document.getElementById('queueTitle').textContent),
  w2.document.getElementById('queueTitle').textContent);

console.log('\n' + (fails === 0 ? 'all round checks passed' : fails + ' FAILED'));
process.exit(fails === 0 ? 0 : 1);
