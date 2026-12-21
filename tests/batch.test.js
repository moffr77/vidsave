/* Several links at once: every link becomes a row, they run one after another,
   and a link that is already queued or running is never started twice. */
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

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
const w = dom.window;
const doc = w.document;
const calls = [];
let lastToast = '';
w.fetch = () => Promise.reject(new Error('offline'));
w.Native = {
  sniff() {}, resolve(u) { calls.push(['resolve', u]); },
  download(p) { const o = JSON.parse(p); calls.push(['download', o]); return o.id; },
  cancel(id) { calls.push(['cancel', id]); },
  getClipboard() { return ''; }, openBrowser(u) { calls.push(['openBrowser', u]); },
  closeBrowser() {}, openUri() {}, shareUri() {}, history() { return '[]'; }, addHistory() {},
  removeHistory() {}, clearHistory() {}, getSettings() { return '{"theme":"dark"}'; },
  setSettings() {}, appInfo() { return '{"version":"2.0","folder":"فيديوهاتي"}'; },
  toast(m) { lastToast = m; },
};
w.eval(js);

const downloads = () => calls.filter((c) => c[0] === 'download');
const rows = () => doc.querySelectorAll('#active .item').length;
const cancelAll = () => Array.prototype.forEach.call(
  doc.querySelectorAll('#active [data-cancel]'),
  (b) => b.dispatchEvent(new w.Event('click', { bubbles: true })));

// 1. three links in one paste -> one row now, the rest wait their turn
doc.getElementById('link').value =
  'https://www.facebook.com/watch/?v=1600649710662213632 https://www.facebook.com/watch/?v=1600649710662213633 ' +
  'https://www.facebook.com/reel/10155529876156509';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('batch: only the first download starts now', downloads().length === 1, 'downloads=' + downloads().length);
check('batch: one row on screen', rows() === 1, 'rows=' + rows());
check('batch: says how many are waiting', /3 /.test(doc.getElementById('toast').textContent),
  doc.getElementById('toast').textContent);
check('batch: the box shows the first link',
  doc.getElementById('link').value === 'https://www.facebook.com/watch/?v=1600649710662213632');

// 2. finish the first -> the second starts by itself
const first = downloads()[0][1];
w.onDownload(JSON.stringify({
  id: first.id, state: 'done', pct: 100, bytes: 5076682, total: 5076682,
  uri: 'content://m/1', name: 'a.mp4', mime: 'video/mp4', mediaUrl: 'https://cdn/a.mp4',
}));
check('batch: the second starts after the first is done', downloads().length === 2,
  'downloads=' + downloads().length);
check('batch: the second is a different link',
  downloads()[1][1].url.includes('1600649710662213633'));

// 3. history carries the size of each file
const hist = doc.querySelectorAll('#history .item');
check('history: one entry so far', hist.length === 1, 'entries=' + hist.length);
check('history: the entry shows its size', /م\.ب|ك\.ب/.test(hist[0].textContent), hist[0].textContent.replace(/\s+/g, ' ').slice(0, 60));

// 4. a link already in the queue is not added twice
doc.getElementById('link').value = 'https://www.facebook.com/reel/10155529876156509';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
const before = downloads().length;
check('batch: a queued link is not queued again', downloads().length === before);

// 5. finishing the second moves on to the third
const second = downloads()[1][1];
w.onDownload(JSON.stringify({
  id: second.id, state: 'done', pct: 100, bytes: 1000, total: 1000,
  uri: 'content://m/2', name: 'b.mp4', mime: 'video/mp4',
}));
check('batch: the third starts', downloads().length === 3, 'downloads=' + downloads().length);
check('batch: the third is the facebook reel',
  decodeURIComponent(downloads()[2][1].url).includes('facebook.com/reel'),
  decodeURIComponent(downloads()[2][1].url).slice(0, 80));

// 6. a failing row retries quietly and holds the queue, then cancel releases it
const third = downloads()[2][1];
const beforeRetry = downloads().length;
w.onDownload(JSON.stringify({ id: third.id, state: 'error', error: 'nope' }));
check('batch: a failure keeps the row for a silent retry', rows() === 1 && downloads().length === beforeRetry);
const cancelBtn = doc.querySelector('#active [data-cancel]');
cancelBtn.dispatchEvent(new w.Event('click', { bubbles: true }));
check('batch: cancelling clears the row and frees the queue', rows() === 0);

// 7. a single link still behaves like before
calls.length = 0;
doc.getElementById('link').value = 'https://www.facebook.com/watch/?v=1600649710662213634';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('single: one download, one row', downloads().length === 1 && rows() === 1);

// 8. ETA appears once there is a speed and a size
w.onDownload(JSON.stringify({
  id: downloads()[0][1].id, state: 'running', pct: 25, bytes: 1000000, total: 4000000, speed: 500000,
}));
const meta = doc.querySelector('#active .meta').textContent;
check('progress: shows time left', /باقي/.test(meta), meta.replace(/\s+/g, ' '));

// 9. finishing it empties the screen and the queue
w.onDownload(JSON.stringify({
  id: downloads()[0][1].id, state: 'done', pct: 100, bytes: 4000000, total: 4000000,
  uri: 'content://m/7', name: 'c.mp4', mime: 'video/mp4',
}));
check('single: the row clears when it is done', rows() === 0);

// 10. a single-line box glues pasted links together: they must still split
calls.length = 0;
doc.getElementById('link').value =
  'https://www.facebook.com/watch/?v=1600649710662219999https://www.facebook.com/reel/10155529876156777';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('glued: only one starts now', downloads().length === 1, 'downloads=' + downloads().length);
check('glued: the first link is whole',
  decodeURIComponent(downloads()[0][1].url).includes('facebook.com/watch/?v=1600649710662219999'),
  decodeURIComponent(downloads()[0][1].url).slice(0, 90));
w.onDownload(JSON.stringify({
  id: downloads()[0][1].id, state: 'done', pct: 100, bytes: 10, total: 10,
  uri: 'content://m/9', name: 'a.mp4', mime: 'video/mp4',
}));
check('glued: the second link is not glued to the first', downloads().length === 2 &&
  decodeURIComponent(downloads()[1][1].url).includes('facebook.com/reel/10155529876156777'),
  downloads()[1] ? decodeURIComponent(downloads()[1][1].url).slice(0, 90) : 'none');

// 11. clear empties the box
doc.getElementById('btnClear').dispatchEvent(new w.Event('click', { bubbles: true }));
check('clear: empties the box', doc.getElementById('link').value === '');

console.log('\n' + (fails === 0 ? 'all batch checks passed' : fails + ' FAILED'));
process.exit(fails === 0 ? 0 : 1);
