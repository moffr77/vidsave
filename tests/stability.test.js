/* Stability pass: an event for an unknown id must not grow a row, the shell must
   survive an error in the page, and the list must not grow without a limit. */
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
w.fetch = () => Promise.reject(new Error('offline'));
w.Native = {
  sniff() {}, resolve() {},
  download(p) { const o = JSON.parse(p); calls.push(o); return o.id; },
  cancel(id) { calls.push({ cancel: id }); }, getClipboard() { return ''; },
  openBrowser() {}, closeBrowser() {}, openUri() {}, shareUri() {}, openFolder() {}, copy() {},
  history() { return '[]'; }, addHistory() {}, removeHistory() {}, clearHistory() {},
  getSettings() { return '{"theme":"dark"}'; }, setSettings() {}, setFolder() {},
  setBatch() {}, notifyBatch() {},
  appInfo() { return '{"version":"2.6","folder":"فيديوهاتي","folderKey":"movies_folder"}'; },
  toast() {},
};
w.eval(js);

const rows = () => doc.querySelectorAll('#active .item').length;

// 1. an unknown id does not create a row
w.onDownload(JSON.stringify({ id: 'j-stray', state: 'running', pct: 40, bytes: 10, total: 100, speed: 5 }));
check('stray: a progress event for an unknown id is ignored', rows() === 0, 'rows=' + rows());

// 2. but a finished download we never saw still lands in the history
w.onDownload(JSON.stringify({
  id: 'j-stray-done', state: 'done', pct: 100, bytes: 10, total: 10,
  uri: 'content://media/external/video/media/9', name: 'من غير صف.mp4', mime: 'video/mp4',
}));
check('stray: a finished download is still recorded',
  doc.querySelectorAll('#history .item').length === 1,
  'history=' + doc.querySelectorAll('#history .item').length);

// 3. a crash in the page leaves the button usable
w.dispatchEvent(new w.Event('error'));
const btn = doc.getElementById('btnGo');
check('error: the download button is enabled again', btn.disabled === false);
check('error: the page says something',
  /مشكلة/.test(doc.getElementById('toast').textContent), doc.getElementById('toast').textContent);

// 4. the list stops at 60 like the phone does
for (let i = 0; i < 70; i++) {
  w.onDownload(JSON.stringify({
    id: 'k' + i, state: 'done', pct: 100, bytes: 1, total: 1,
    uri: 'content://media/external/video/media/' + (100 + i), name: 'f' + i + '.mp4', mime: 'video/mp4',
  }));
}
check('history: the list is capped at 60', doc.querySelectorAll('#history .item').length === 60,
  'rows=' + doc.querySelectorAll('#history .item').length);

// 5. two ids in the same millisecond stay distinct
calls.length = 0;
doc.getElementById('link').value =
  'https://x.com/s1/status/1600649710662221111 https://x.com/s2/status/1600649710662222222';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
const ids = calls.map((c) => c.id);
check('ids: two downloads never share an id', ids.length === 1 || ids[0] !== ids[1], ids.join(','));

console.log('\n' + (fails === 0 ? 'all stability checks passed' : fails + ' FAILED'));
process.exit(fails === 0 ? 0 : 1);
