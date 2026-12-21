/* TikTok path: silent on-device capture first, server path only as a fallback. */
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

function make() {
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
  const w = dom.window;
  const calls = [];
  w.fetch = () => Promise.reject(new Error('offline'));
  w.Native = {
    sniff(u) { calls.push(['sniff', u]); },
    resolve(u) { calls.push(['resolve', u]); },
    download(p) { const o = JSON.parse(p); calls.push(['download', o]); return o.id; },
    cancel() {}, getClipboard() { return ''; }, openBrowser(u) { calls.push(['browser', u]); },
    closeBrowser() {}, openUri() {}, shareUri() {}, history() { return '[]'; }, addHistory() {},
    removeHistory() {}, clearHistory() {}, getSettings() { return '{"theme":"dark"}'; },
    setSettings() {}, appInfo() { return '{"version":"1.3"}'; }, toast() {},
  };
  const timers = [];
  const realSetTimeout = w.setTimeout.bind(w);
  w.setTimeout = (fn, ms) => { timers.push(ms); return realSetTimeout(fn, ms); };
  w.eval(js);
  return { w, calls, timers, doc: w.document };
}

// 1. his exact link goes to the silent capture, not the server
let { w, calls, timers, doc } = make();
doc.getElementById('link').value = 'ور عبر https://vm.tiktok.com/ZSGmtfrSM/';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('tiktok: silent capture started', calls.some(c => c[0] === 'sniff' && c[1].includes('vm.tiktok.com')), JSON.stringify(calls));
check('tiktok: no server request yet', !calls.some(c => c[0] === 'download'));
check('tiktok: progress row shown immediately', !doc.getElementById('activeWrap').classList.contains('hidden'));
check('tiktok: the silent capture has a deadline of its own',
  timers.indexOf(25000) >= 0, 'timers=' + timers.join(','));

// 2. capture succeeded -> the native download row takes over
w.onSniffed('https://v16-webapp-prime.us.tiktok.com/video/tos/x.mp4', 'https://www.tiktok.com/@ali_alabdallh/video/7719951480354295060');
check('capture: waiting row cleared', doc.querySelectorAll('#active .item').length === 0);
w.onDownload(JSON.stringify({ id: 'native1', state: 'running', pct: 20, bytes: 1000000, total: 5000000, speed: 900000 }));
check('capture: native progress rendered', doc.querySelectorAll('#active .item').length === 1);
w.onDownload(JSON.stringify({ id: 'native1', state: 'done', pct: 100, bytes: 5000000, total: 5000000, uri: 'content://m/9', name: 'his video.mp4', mime: 'video/mp4', mediaUrl: 'https://cdn/x.mp4' }));
check('capture: saved to history', doc.querySelectorAll('#history .item').length === 1);

// 3. capture failed -> silent fallback to the server path
({ w, calls, doc } = make());
doc.getElementById('link').value = 'https://www.tiktok.com/@someone/video/123';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('fallback: capture attempted first', calls.some(c => c[0] === 'sniff'));
w.onSniffFailed('https://www.tiktok.com/@someone/video/123');
check('fallback: server request started silently', calls.some(c => c[0] === 'download' && c[1].url.includes('/go?url=')),
  JSON.stringify(calls.filter(c => c[0] === 'download').map(c => c[1].url.slice(0, 40))));
check('fallback: still one row, no error shown', doc.querySelectorAll('#active .item').length === 1);

// 3b. the capture module itself fails to load -> silent server fallback, app still usable
({ w, calls, doc } = make());
w.Native.sniff = function () { throw new Error('capture module unavailable'); };
doc.getElementById('link').value = 'https://www.tiktok.com/@someone/video/999';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('capture module broken: server path runs instead',
  calls.some(c => c[0] === 'download' && c[1].url.includes('/go?url=')),
  JSON.stringify(calls.map(c => c[0])));
check('capture module broken: page still alive', !!doc.getElementById('btnGo'));

// 4. Facebook keeps the fast server path
({ w, calls, doc } = make());
doc.getElementById('link').value = 'https://www.facebook.com/watch/?v=10155529876156509';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
check('facebook: server /go used', calls.some(c => c[0] === 'download' && c[1].url.includes('/go?url=')));
check('facebook: no capture attempt', !calls.some(c => c[0] === 'sniff'));

// X refuses server IPs, so it tries the phone's own browser first
const xRun = make();
xRun.doc.getElementById('link').value = 'https://x.com/someone/status/1600649710662213632';
xRun.doc.getElementById('btnGo').dispatchEvent(new xRun.w.Event('click', { bubbles: true }));
check('x: capture tried before the server',
  xRun.calls.some(c => c[0] === 'sniff' && c[1].includes('x.com')),
  JSON.stringify(xRun.calls));
check('x: the capture gets a shorter deadline than the others',
  xRun.timers.indexOf(10000) >= 0, 'timers=' + xRun.timers.join(','));
check('x: no server request before the capture answers',
  !xRun.calls.some(c => c[0] === 'download'));
xRun.w.onSniffFailed('https://x.com/someone/status/1600649710662213632');
check('x: the server path still runs as a fallback',
  xRun.calls.some(c => c[0] === 'download' && c[1].url.includes('/go?url=')));

console.log('\n' + (fails === 0 ? 'all capture-path checks passed' : fails + ' FAILED'));
process.exit(fails === 0 ? 0 : 1);
