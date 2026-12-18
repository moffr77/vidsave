/* Startup robustness: the shipped index.html + app.js must paint and stay usable
   even when the network layer and the native bridge misbehave. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const WWW = require('path').join(__dirname, '..', 'app', 'assets', 'www');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(WWW, 'app.js'), 'utf8');

let fails = 0;
function check(name, cond, detail) {
  if (!cond) fails++;
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  [' + detail + ']' : ''));
}

function boot(scenario) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
  const w = dom.window;
  const errors = [];
  w.addEventListener('error', (e) => errors.push(String(e.message)));
  if (scenario.fetchThrows) {
    w.fetch = function () { throw new TypeError('network blocked'); };
  } else if (scenario.fetchRejects) {
    w.fetch = function () { return Promise.reject(new Error('offline')); };
  }
  if (scenario.nativeMissing) {
    // no window.Native at all
  } else {
    const calls = [];
    w.Native = {
      resolve() { calls.push('resolve'); },
      download(p) { calls.push('download'); return JSON.parse(p).id; },
      cancel() {}, getClipboard() { return ''; }, openBrowser() {}, closeBrowser() {},
      openUri() {}, shareUri() {}, history() { return '[]'; }, addHistory() {}, removeHistory() {},
      clearHistory() {}, getSettings() { return '{"theme":"dark"}'; }, setSettings() {},
      appInfo() { return '{"version":"1.2","folder":"فيديوهاتي"}'; }, toast() {},
    };
    w.__calls = calls;
  }
  w.eval(js);
  return { w, errors };
}

// 1. fetch throws synchronously on the warm-up ping
let r = boot({ fetchThrows: true });
check('fetch throws: no uncaught error', r.errors.length === 0, r.errors.join('|'));
check('fetch throws: link field painted', !!r.w.document.getElementById('link'));
check('fetch throws: download button painted', !!r.w.document.getElementById('btnGo'));
r.w.document.getElementById('link').value = 'https://www.tiktok.com/@x/video/1';
r.w.document.getElementById('btnGo').dispatchEvent(new r.w.Event('click', { bubbles: true }));
check('fetch throws: download still starts', (r.w.__calls || []).includes('download'), JSON.stringify(r.w.__calls || []));

// 2. fetch rejects (offline)
r = boot({ fetchRejects: true });
check('fetch rejects: no uncaught error', r.errors.length === 0, r.errors.join('|'));
check('fetch rejects: button works', !!r.w.document.getElementById('btnGo'));

// 3. no native bridge at all (worst case: JS interface missing)
r = boot({ nativeMissing: true });
check('no bridge: page still renders', !!r.w.document.getElementById('link') && !!r.w.document.getElementById('btnGo'));
r.w.document.getElementById('link').value = 'https://x.com/a/status/1';
let threw = false;
try { r.w.document.getElementById('btnGo').dispatchEvent(new r.w.Event('click', { bubbles: true })); } catch (e) { threw = true; }
check('no bridge: tapping the button does not crash the page', !threw);

// 4. localStorage broken (file:// origin in some WebViews)
r = boot({});
const realSet = r.w.localStorage.setItem;
Object.defineProperty(r.w, 'localStorage', { get() { throw new Error('SecurityError'); } });
r.w.document.getElementById('link').value = 'https://www.tiktok.com/@x/video/2';
threw = false;
try { r.w.document.getElementById('btnGo').dispatchEvent(new r.w.Event('click', { bubbles: true })); } catch (e) { threw = true; }
check('localStorage blocked: download still starts', !threw && (r.w.__calls || []).includes('download'));

console.log('\n' + (fails === 0 ? 'all startup-robustness checks passed' : fails + ' FAILED'));
process.exit(fails === 0 ? 0 : 1);
