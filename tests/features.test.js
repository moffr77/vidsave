/* The extras: one notification per batch, copy the original link from history,
   the save-folder choice, and the clipboard card. */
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
let folders = [];
let batches = [];
let copies = [];
let clipboardText = '';
let sniffs = [];
let openFolderCalls = 0;
w.fetch = () => Promise.reject(new Error('offline'));
w.Native = {
  sniff(u) { sniffs.push(u); }, resolve() {},
  download(p) { const o = JSON.parse(p); calls.push(o); return o.id; },
  cancel() {}, getClipboard() { return clipboardText; },
  openBrowser() {}, closeBrowser() {}, openUri() {}, shareUri() {},
  openFolder() { openFolderCalls++; },
  history() { return '[]'; }, addHistory() {}, removeHistory() {}, clearHistory() {},
  getSettings() { return '{"theme":"dark"}'; }, setSettings() {},
  setFolder(k) { folders.push(k); },
  setBatch(v) { batches.push(['set', v]); },
  notifyBatch(n) { batches.push(['notify', n]); },
  copy(t) { copies.push(t); },
  appInfo() { return '{"version":"2.1","folder":"فيديوهاتي","folderKey":"movies_folder"}'; },
  toast() {},
};
w.eval(js);

const downloads = () => calls;
const drain = () => {
  // cancelling a row starts the next queued one, so empty the queue too
  for (let i = 0; i < 8; i++) {
    const rows = doc.querySelectorAll('#active [data-cancel]');
    if (!rows.length) break;
    rows.forEach((b) => b.dispatchEvent(new w.Event('click', { bubbles: true })));
  }
};
const cancelAll = () => Array.prototype.forEach.call(
  doc.querySelectorAll('#active [data-cancel]'),
  (b) => b.dispatchEvent(new w.Event('click', { bubbles: true })));
const tap = (text) => {
  doc.getElementById('link').value = text;
  doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
};

// 1. two links -> batch mode on, one summary at the end
tap('https://www.facebook.com/watch/?v=1600649710662213632 https://www.facebook.com/watch/?v=1600649710662213633');
check('batch: setBatch(true) once', batches.length === 1 && batches[0][0] === 'set' && batches[0][1] === true);
w.onDownload(JSON.stringify({
  id: downloads()[0].id, state: 'done', pct: 100, bytes: 100, total: 100,
  uri: 'content://m/1', name: 'a.mp4', mime: 'video/mp4',
}));
check('batch: no summary while the second is still running', !batches.some((b) => b[0] === 'notify'));
w.onDownload(JSON.stringify({
  id: downloads()[1].id, state: 'done', pct: 100, bytes: 200, total: 200,
  uri: 'content://m/2', name: 'b.mp4', mime: 'video/mp4',
}));
const notes = batches.filter((b) => b[0] === 'notify');
check('batch: exactly one summary at the end', notes.length === 1, JSON.stringify(batches));
check('batch: the summary counts both videos', notes[0] && notes[0][1] === 2, JSON.stringify(notes));

// 2. a single video is not a batch
batches.length = 0;
tap('https://www.facebook.com/watch/?v=1600649710662213634');
w.onDownload(JSON.stringify({
  id: downloads()[downloads().length - 1].id, state: 'done', pct: 100, bytes: 1, total: 1,
  uri: 'content://m/3', name: 'c.mp4', mime: 'video/mp4',
}));
check('single: no batch notification', batches.length === 0, JSON.stringify(batches));

// 3. history keeps the original link and copies it back
const rows = doc.querySelectorAll('#history .item');
const lastRow = rows[0];
const copyBtn = lastRow.querySelector('[data-copy]');
check('history: a copy-link button exists', !!copyBtn, lastRow.textContent.replace(/\s+/g, ' ').slice(0, 80));
copyBtn.dispatchEvent(new w.Event('click', { bubbles: true }));
check('history: copies the original link, not the stream url',
  copies.length === 1 && copies[0] === 'https://www.facebook.com/watch/?v=1600649710662213634', copies[0]);
check('history: the share button shares the file itself',
  !!lastRow.querySelector('[data-share]') &&
  lastRow.querySelector('[data-share]').getAttribute('data-share').indexOf('content://') === 0);

// 4. save folder choice
doc.getElementById('btnSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnFolderRoot').dispatchEvent(new w.Event('click', { bubbles: true }));
check('folder: choice is saved', folders[folders.length - 1] === 'movies_root', folders.join(','));
check('folder: the sheet shows the new path',
  doc.getElementById('savePath').textContent.indexOf('أفلام') >= 0 &&
  doc.getElementById('savePath').textContent.indexOf('فيديوهاتي') < 0,
  doc.getElementById('savePath').textContent);
check('folder: the chosen one is marked', doc.getElementById('btnFolderRoot').classList.contains('on'));
doc.getElementById('btnFolderDown').dispatchEvent(new w.Event('click', { bubbles: true }));
check('folder: downloads option works', folders[folders.length - 1] === 'downloads');
doc.getElementById('btnCloseSettings').dispatchEvent(new w.Event('click', { bubbles: true }));

// 5. clipboard card
check('clipboard: card starts hidden', doc.getElementById('clipCard').classList.contains('hidden'));
w.onClipboard('شوف الفيديو ده https://vm.tiktok.com/ZSGmtfrSM/');
check('clipboard: card appears for a copied link',
  !doc.getElementById('clipCard').classList.contains('hidden'));
check('clipboard: it names the site',
  doc.getElementById('clipSite').textContent.indexOf('تيك توك') >= 0,
  doc.getElementById('clipSite').textContent);
sniffs = [];
doc.getElementById('btnClipGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('clipboard: one tap starts the download',
  sniffs.length === 1 && sniffs[0] === 'https://vm.tiktok.com/ZSGmtfrSM/',
  JSON.stringify(sniffs));
check('clipboard: the row shows the site', /تيك توك/.test(doc.getElementById('active').textContent));
check('clipboard: the card closes after tapping', doc.getElementById('clipCard').classList.contains('hidden'));
w.onClipboard('https://vm.tiktok.com/ZSGmtfrSM/');
check('clipboard: the same link does not nag again',
  doc.getElementById('clipCard').classList.contains('hidden'));

w.onClipboard('https://www.facebook.com/reel/10155529876156509');
doc.getElementById('btnClipNo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('clipboard: "بعدين" closes it', doc.getElementById('clipCard').classList.contains('hidden'));
w.onClipboard('https://www.facebook.com/reel/10155529876156509');
check('clipboard: "بعدين" is remembered', doc.getElementById('clipCard').classList.contains('hidden'));

// 6. a link that is not a video link is ignored
w.onClipboard('كلام عادي من غير أي لينك');
check('clipboard: plain text shows nothing', doc.getElementById('clipCard').classList.contains('hidden'));

// 7. a failed download leaves a retry row in the history
cancelAll();
calls.length = 0;
doc.getElementById('link').value = 'https://www.facebook.com/watch/?v=1600649710662218888';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
const failId = calls[calls.length - 1].id;
for (let i = 0; i < 4; i++) {
  w.onDownload(JSON.stringify({ id: failId, state: 'error', error: 'nope' }));
}
w.onResolved(JSON.stringify({ ok: false, site: 'x', error: 'nope' }),
  'https://www.facebook.com/watch/?v=1600649710662218888');
const failedRow = Array.prototype.filter.call(
  doc.querySelectorAll('#history .item'), (r) => r.querySelector('[data-retry]'))[0];
check('retry: a failed download is listed with "جرّب تاني"', !!failedRow,
  doc.getElementById('history').textContent.replace(/\s+/g, ' ').slice(0, 80));
calls.length = 0;
if (failedRow) failedRow.querySelector('[data-retry]').dispatchEvent(new w.Event('click', { bubbles: true }));
check('retry: tapping it starts the same link again',
  calls.length === 1 && decodeURIComponent(calls[0].url).includes('1600649710662218888'));

// 8. default quality picks the middle item
doc.getElementById('btnSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnQMid').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnCloseSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
w.onResolved(JSON.stringify({
  ok: true, site: 'x', title: 't', items: [
    { label: '1080p', ext: 'mp4', size: 3000, url: 'https://cdn/a.mp4' },
    { label: '720p', ext: 'mp4', size: 2000, url: 'https://cdn/b.mp4' },
    { label: '480p', ext: 'mp4', size: 1000, url: 'https://cdn/c.mp4' },
  ],
}), 'https://www.facebook.com/watch/?v=1600649710662217777');
const quals = doc.querySelectorAll('#rQuals .qual');
const sel = Array.prototype.findIndex.call(quals, (q) => q.classList.contains('sel'));
check('quality: "متوسطة" preselects the middle one', sel === 1, 'selected index=' + sel);

// 9. two downloads at once when the setting says so
drain();
calls.length = 0;
doc.getElementById('btnSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnP2').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnCloseSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('link').value =
  'https://www.facebook.com/watch/?v=1600649710662211111 https://www.facebook.com/watch/?v=1600649710662212222';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('parallel: two start together when set to 2', calls.length === 2, 'downloads=' + calls.length);
// a row left over from an earlier case can still be running, so >= 2 is the rule
check('parallel: both rows are on screen', doc.querySelectorAll('#active .item').length >= 2,
  'rows=' + doc.querySelectorAll('#active .item').length);

// 10. the size limit stops a too-big video and says why
cancelAll();
calls.length = 0;
doc.getElementById('btnSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnSize50').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnCloseSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('link').value = 'https://www.facebook.com/watch/?v=1600649710662216666';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
const bigId = calls[calls.length - 1].id;
w.onDownload(JSON.stringify({ id: bigId, state: 'running', pct: 1, bytes: 1000, total: 90000000, speed: 1000 }));
check('size: the download is cancelled', doc.querySelectorAll('#active .item').length === 0);
check('size: the reason is on screen',
  /أكبر من الحد/.test(doc.getElementById('toast').textContent),
  doc.getElementById('toast').textContent);
doc.getElementById('btnSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnSizeOff').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnCloseSettings').dispatchEvent(new w.Event('click', { bubbles: true }));

// 11. clear only the failed ones
w.onHistory(JSON.stringify([
  { id: 'f1', title: 'فيديو', uri: '', link: 'https://x.com/1', failed: true, at: Date.now() },
  { id: 'ok1', title: 'فيديو إكس 1', uri: 'content://m/9', link: 'https://x.com/2', at: Date.now(), bytes: 10 },
]));
check('history: the clear-failed button shows up',
  !doc.getElementById('btnClearFailed').classList.contains('hidden'));
doc.getElementById('btnClearFailed').dispatchEvent(new w.Event('click', { bubbles: true }));
const left = doc.querySelectorAll('#history .item');
check('history: only the failed row is removed',
  left.length === 1 && !left[0].querySelector('[data-retry]'), 'left=' + left.length);
check('history: the good row is untouched', !!left[0].querySelector('[data-open]'));

// 12. open the folder from the history header
check('folder button: visible when there is a download',
  !doc.getElementById('btnOpenFolder').classList.contains('hidden'));
doc.getElementById('btnOpenFolder').dispatchEvent(new w.Event('click', { bubbles: true }));
check('folder button: asks the phone to open the gallery', openFolderCalls === 1, 'calls=' + openFolderCalls);

// 13. a screen reader can tell which option is chosen, and when the button works
doc.getElementById('btnSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnQMid').dispatchEvent(new w.Event('click', { bubbles: true }));
check('a11y: the chosen quality is announced',
  doc.getElementById('btnQMid').getAttribute('aria-pressed') === 'true' &&
  doc.getElementById('btnQHigh').getAttribute('aria-pressed') === 'false',
  'mid=' + doc.getElementById('btnQMid').getAttribute('aria-pressed') +
  ' high=' + doc.getElementById('btnQHigh').getAttribute('aria-pressed'));
doc.getElementById('btnCloseSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('link').value = 'https://www.tiktok.com/@z/video/1000000000000000009';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('a11y: the toast is a live region',
  doc.getElementById('toast').getAttribute('role') === 'status');
check('a11y: the running list is a live region',
  doc.getElementById('active').getAttribute('aria-live') === 'polite');

// 14. the source line never promises X
const srcLine = doc.querySelector('.srcs') ? doc.querySelector('.srcs').textContent : '';
check('copy: X is offered as a try, not a promise',
  /إكس/.test(srcLine) && /مش مضمون/.test(srcLine), srcLine.trim());

console.log('\n' + (fails === 0 ? 'all feature checks passed' : fails + ' FAILED'));
process.exit(fails === 0 ? 0 : 1);
