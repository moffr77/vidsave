/* Share-text handling, retry ladder and quiet fallbacks. */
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
  resolve(u) { calls.push(['resolve', u]); },
  download(p) { const o = JSON.parse(p); calls.push(['download', o]); return o.id; },
  cancel(id) { calls.push(['cancel', id]); },
  getClipboard() { return ''; }, openBrowser(u) { calls.push(['openBrowser', u]); },
  closeBrowser() {}, openUri() {}, shareUri() {}, history() { return '[]'; }, addHistory() {},
  removeHistory() {}, clearHistory() {}, getSettings() { return '{"theme":"dark"}'; },
  setSettings() {}, appInfo() { return '{"version":"1.3","folder":"فيديوهاتي"}'; }, toast() {},
};
w.eval(js);

function tap(text) {
  doc.getElementById('link').value = text;
  doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
  return calls.filter(c => c[0] === 'download').pop();
}

/* Downloads run one at a time now, so finish the running one before the next case. */
function finishLast() {
  const last = calls.filter(c => c[0] === 'download').pop();
  if (!last) return;
  w.onDownload(JSON.stringify({
    id: last[1].id, state: 'done', pct: 100, bytes: 1000, total: 1000,
    uri: 'content://m/' + Date.now(), name: 'x.mp4', mime: 'video/mp4',
  }));
}

/* A running row also blocks a second tap on the same link. */
function cancelAll() {
  Array.prototype.forEach.call(doc.querySelectorAll('#active [data-cancel]'), function (b) {
    b.dispatchEvent(new w.Event('click', { bubbles: true }));
  });
}

// 1. his exact share text
let dl = tap('ور عبر https://vm.tiktok.com/ZSGmtfrSM/');
check('share text: url extracted from the Arabic sentence',
  dl && dl[1].url.includes(encodeURIComponent('https://vm.tiktok.com/ZSGmtfrSM/')),
  dl ? decodeURIComponent(dl[1].url).slice(0, 90) : 'none');
check('share text: the sentence is not sent to the worker',
  dl && !dl[1].url.includes(encodeURIComponent('ور عبر')));

// 2. punctuation and extra text
finishLast();
dl = tap('شوف الفيديو ده https://www.tiktok.com/@hankgreen1/video/7047596209028074758؟ حلو أوي');
check('punctuation: arabic question mark stripped',
  dl && dl[1].url.includes(encodeURIComponent('https://www.tiktok.com/@hankgreen1/video/7047596209028074758')),
  dl ? decodeURIComponent(dl[1].url).slice(0, 100) : 'none');

// 3. bare domain typed by hand
finishLast();
cancelAll();
dl = tap('vm.tiktok.com/ZSGmtfrSM/');
check('bare domain: becomes https url',
  dl && dl[1].url.includes(encodeURIComponent('https://vm.tiktok.com/ZSGmtfrSM/')),
  dl ? decodeURIComponent(dl[1].url).slice(0, 90) : 'none');

// 4. no url at all -> nothing sent, friendly toast (no download row)
const before = calls.length;
tap('كلام من غير لينك');
check('no url: nothing sent', calls.length === before);

// 5. share intent path
finishLast();
calls.length = 0;
cancelAll();
w.onSharedLink('من تيك توك: https://vt.tiktok.com/ZSGmtfrSM/');
dl = calls.filter(c => c[0] === 'download').pop();
check('share intent: extracted and downloaded', dl && dl[1].url.includes('vt.tiktok.com'));

// 6. retry ladder: two failures then success keeps one row and never shows an error toast
const id = dl[1].id;
w.onDownload(JSON.stringify({ id, state: 'error', error: '{"ok":false,"error":"tiktok_no_media(10231)"}' }));
check('retry: first failure keeps the row alive', !doc.getElementById('activeWrap').classList.contains('hidden'));
check('retry: no technical text on screen', !doc.querySelector('#active .detail') &&
  !/10231|http|error/i.test(doc.getElementById('active').textContent));

setTimeout(() => {
  const dl2 = calls.filter(c => c[0] === 'download').pop();
  const before = doc.querySelectorAll('#history .item').length;
  w.onDownload(JSON.stringify({ id: dl2[1].id, state: 'done', pct: 100, bytes: 5076682, total: 5076682, uri: 'content://m/1', name: 'x.mp4', mime: 'video/mp4', mediaUrl: 'https://cdn/x.mp4' }));
  check('retry: success after a retry lands in history',
    doc.querySelectorAll('#history .item').length === before + 1);

  // 7. three failures -> device resolver, then browser
  calls.length = 0;
  cancelAll();
  const dl3 = tap('https://vm.tiktok.com/ZSGmtfrSM/');
  const jid = dl3[1].id;
  w.onDownload(JSON.stringify({ id: jid, state: 'error', error: 'attempt1' }));
  setTimeout(() => {
    const a2 = calls.filter(c => c[0] === 'download').pop();
    w.onDownload(JSON.stringify({ id: a2[1].id, state: 'error', error: 'attempt2' }));
    setTimeout(() => {
      const a3 = calls.filter(c => c[0] === 'download').pop();
      w.onDownload(JSON.stringify({ id: a3[1].id, state: 'error', error: 'attempt3' }));
      setTimeout(() => {
        check('ladder: device resolver tried after the retries', calls.some(c => c[0] === 'resolve'));
        w.onResolved(JSON.stringify({ ok: false, site: 'tiktok', error: 'tiktok_no_media(10231)' }), 'https://vm.tiktok.com/ZSGmtfrSM/');
        check('ladder: falls back to the in-app browser, not an error', calls.some(c => c[0] === 'openBrowser'));
        const failed = fails;
        console.log('\n' + (failed === 0 ? 'all share/retry checks passed' : failed + ' FAILED'));
        process.exit(failed === 0 ? 0 : 1);
      }, 6000);
    }, 4000);
  }, 3000);
}, 3000);
