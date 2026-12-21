/* The version check reads one small file from the public repo: no new permission,
   no external page. It must never leave the settings sheet empty or wrong. */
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

function boot(version, latest) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
  const w = dom.window;
  const asked = [];
  w.fetch = (url) => {
    asked.push(url);
    if (latest === null) return Promise.reject(new Error('offline'));
    return Promise.resolve({ text: () => Promise.resolve(latest) });
  };
  w.Native = {
    sniff() {}, resolve() {}, download() { return 'x'; }, cancel() {},
    getClipboard() { return ''; }, openBrowser() {}, closeBrowser() {}, openUri() {}, shareUri() {},
    history() { return '[]'; }, addHistory() {}, removeHistory() {}, clearHistory() {},
    getSettings() { return '{"theme":"dark"}'; }, setSettings() {}, setFolder() {}, openFolder() {},
    setBatch() {}, notifyBatch() {}, copy() {},
    appInfo() { return '{"version":"' + version + '","folder":"فيديوهاتي","folderKey":"movies_folder"}'; },
    toast() {},
  };
  w.eval(js);
  return { dom, w, asked };
}

// the version check is deferred until after the first paint
const tick = () => new Promise((r) => setTimeout(r, 900));

(async () => {
  let { dom, asked } = boot('2.2', '2.3\n');
  await tick();
  const line = dom.window.document.getElementById('updateLine').textContent;
  check('update: a newer version is announced', /2\.3/.test(line), line);
  check('update: it says it is newer', /أحدث/.test(line), line);
  check('update: it reads the repo version file',
    asked.some((u) => u.indexOf('raw.githubusercontent.com/moffr77/vidsave') >= 0), asked.join(' '));
  check('update: no external page is opened',
    !dom.window.document.body.textContent.includes('github.com/moffr77/vidsave/releases'));

  ({ dom } = boot('2.3', '2.3\n'));
  await tick();
  const same = dom.window.document.getElementById('updateLine').textContent;
  check('update: the same version says up to date', /أحدث نسخة/.test(same), same);

  ({ dom } = boot('2.3', null));
  await tick();
  const offline = dom.window.document.getElementById('updateLine').textContent;
  check('update: offline still shows the current version', /2\.3/.test(offline), offline);

  ({ dom } = boot('2.3', 'not a version'));
  await tick();
  const junk = dom.window.document.getElementById('updateLine').textContent;
  check('update: junk in the file does not break the sheet', /2\.3/.test(junk), junk);

  console.log('\n' + (fails === 0 ? 'all update checks passed' : fails + ' FAILED'));
  process.exit(fails === 0 ? 0 : 1);
})();
