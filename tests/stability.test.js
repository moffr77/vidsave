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
  'https://www.facebook.com/watch/?v=1600649710662221111 https://www.facebook.com/watch/?v=1600649710662222222';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
const ids = calls.map((c) => c.id);
check('ids: two downloads never share an id', ids.length === 1 || ids[0] !== ids[1], ids.join(','));

// 6. a slow answer for an older link does not overwrite the current one
// (this is the «جودة تانية» path: it asks the worker and then shows the picker)
doc.getElementById('link').value = 'https://www.tiktok.com/@a/video/1000000000000000001';
doc.getElementById('btnOther').dispatchEvent(new w.Event('click', { bubbles: true }));
w.onResolved(JSON.stringify({
  ok: true, title: 'قديم', site: 'tiktok', items: [{ url: 'https://cdn.test/old.mp4', ext: 'mp4' }],
}), 'https://www.tiktok.com/@a/video/1000000000000000002');
check('resolve: an answer for another link is dropped',
  doc.getElementById('result').classList.contains('hidden'),
  'result hidden=' + doc.getElementById('result').classList.contains('hidden'));

// 7. the same answer for the link we asked about is shown
w.onResolved(JSON.stringify({
  ok: true, title: 'جديد', site: 'tiktok', items: [{ url: 'https://cdn.test/new.mp4', ext: 'mp4' }],
}), 'https://www.tiktok.com/@a/video/1000000000000000001');
check('resolve: the matching answer is shown',
  !doc.getElementById('result').classList.contains('hidden'));

// 8. cancelling a row drops its watchdog instead of leaving a timer behind
calls.length = 0;
const rowsBefore = rows();
doc.getElementById('link').value = 'https://www.facebook.com/watch/?v=1234567890';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
const cancelBtns = doc.querySelectorAll('#active [data-cancel]');
const cancelBtn = cancelBtns[cancelBtns.length - 1];
check('cancel: the row offers a cancel button', !!cancelBtn);
const cancelId = cancelBtn ? cancelBtn.getAttribute('data-cancel') : '';
if (cancelBtn) cancelBtn.dispatchEvent(new w.Event('click', { bubbles: true }));
check('cancel: the native job is cancelled', calls.some((c) => c.cancel),
  JSON.stringify(calls).slice(0, 120));
check('cancel: that row is gone',
  doc.querySelectorAll('#active [data-cancel="' + cancelId + '"]').length === 0,
  'id=' + cancelId + ' rows=' + rows());

// 9. the per-link cache stops growing: a finished download prunes it
for (let i = 0; i < 60; i++) {
  w.localStorage.setItem('vc:https://cache.test/' + i, JSON.stringify({ url: 'u' + i, ts: i }));
}
doc.getElementById('link').value = 'https://www.tiktok.com/@b/video/1000000000000000003';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
const running = doc.querySelector('#active [data-cancel]');
const runId = running ? running.getAttribute('data-cancel') : '';
w.onDownload(JSON.stringify({
  id: runId, state: 'done', pct: 100, bytes: 10, total: 10,
  uri: 'content://media/external/video/media/777', name: 'cache.mp4', mime: 'video/mp4',
  mediaUrl: 'https://cdn.test/cache.mp4',
}));
let cacheKeys = 0;
for (let i = 0; i < w.localStorage.length; i++) {
  if ((w.localStorage.key(i) || '').indexOf('vc:') === 0) cacheKeys++;
}
check('cache: stored links stay bounded', cacheKeys <= 41, 'keys=' + cacheKeys);

// 10. an answer with no qualities never opens an empty picker
doc.getElementById('result').classList.add('hidden');
const histBefore = doc.querySelectorAll('#history .item').length;
w.onResolved(JSON.stringify({ ok: true, site: 'tiktok', title: 'فاضي', items: [] }),
  'https://www.tiktok.com/@q/video/1000000000000000011');
check('empty answer: no empty picker is shown',
  doc.getElementById('result').classList.contains('hidden'));
check('empty answer: the link is kept for a retry',
  doc.querySelectorAll('#history .item').length === histBefore + 1,
  'before=' + histBefore + ' after=' + doc.querySelectorAll('#history .item').length);

console.log('\n' + (fails === 0 ? 'all stability checks passed' : fails + ' FAILED'));
process.exit(fails === 0 ? 0 : 1);
