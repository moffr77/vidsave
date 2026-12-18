/* Every screen must print Latin numerals (0-9) and never Arabic-Indic ones
   (٠-٩): the Arabic-Indic zero is a dot, so «١٠٠» and «١٠» collapse at small sizes. */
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

const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
const w = dom.window;
const doc = w.document;
const calls = [];
w.fetch = () => Promise.reject(new Error('offline'));
w.Native = {
  sniff() {}, resolve(u) { calls.push(['resolve', u]); },
  download(p) { const o = JSON.parse(p); calls.push(['download', o]); return o.id; },
  cancel() {}, getClipboard() { return 'ور عبر https://vm.tiktok.com/ZSGmtfrSM/'; },
  openBrowser() {}, closeBrowser() {}, openUri() {}, shareUri() {},
  history() { return '[]'; }, addHistory() {}, removeHistory() {}, clearHistory() {},
  getSettings() { return '{"theme":"dark"}'; }, setSettings() {},
  appInfo() { return '{"version":"1.7","folder":"فيديوهاتي"}'; }, toast() {},
};
w.eval(js);

const ARABIC_INDIC = /[\u0660-\u0669]/;

function screen(name) {
  const text = doc.body.textContent || '';
  const hit = text.match(ARABIC_INDIC);
  check('digits: ' + name + ' has no Arabic-Indic numeral', !hit,
    hit ? 'found «' + text.slice(Math.max(0, hit.index - 12), hit.index + 12).replace(/\s+/g, ' ') + '»' : 'clean');
}

// 1. first screen, empty history
screen('first screen');

// 2. pasted share text
doc.getElementById('btnPaste').dispatchEvent(new w.Event('click', { bubbles: true }));
screen('pasted link');

// 3. a download in progress: percentage, size, speed
doc.getElementById('link').value = 'https://x.com/CTVJLaidlaw/status/1600649710662213632';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
const job = calls.filter(c => c[0] === 'download').pop()[1];
w.onDownload(JSON.stringify({ id: job.id, state: 'running', pct: 30, bytes: 1523004, total: 5076682, speed: 1780000 }));
screen('progress row');
const active = doc.getElementById('active').textContent;
check('digits: percentage is Latin', active.indexOf('30%') >= 0, active.replace(/\s+/g, ' ').slice(0, 80));
check('digits: size is grouped Latin', active.indexOf('4.8') >= 0 || active.indexOf('1.5') >= 0);

// 4. finished download in the history list
w.onDownload(JSON.stringify({
  id: job.id, state: 'done', pct: 100, bytes: 5076682, total: 5076682,
  uri: 'content://media/external/video/media/42', name: 'فيديو إكس 1600649710662213632.mp4',
  mime: 'video/mp4', mediaUrl: 'https://cdn/x.mp4',
}));
screen('history after a download');
check('digits: history shows a date', /النهارده/.test(doc.getElementById('history').textContent));

// 5. settings, both themes
doc.getElementById('btnSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
screen('settings sheet (dark)');
doc.getElementById('btnThemeLight').dispatchEvent(new w.Event('click', { bubbles: true }));
screen('settings sheet (light)');
doc.getElementById('btnCloseSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
screen('home in light theme');
doc.getElementById('btnSettings').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnThemeDark').dispatchEvent(new w.Event('click', { bubbles: true }));
doc.getElementById('btnCloseSettings').dispatchEvent(new w.Event('click', { bubbles: true }));

// 6. the quality sheet with two sizes
w.onResolved(JSON.stringify({
  ok: true, site: 'x', title: 'test clip',
  thumb: 'https://pbs.twimg.com/x.jpg',
  items: [
    { label: '1280p', ext: 'mp4', quality: 'hd', size: 16344602, url: 'https://video.twimg.com/a.mp4' },
    { label: '720p', ext: 'mp4', quality: 'sd', size: 8000000, url: 'https://video.twimg.com/b.mp4' },
  ],
}), 'https://x.com/CTVJLaidlaw/status/1600649710662213632');
screen('quality sheet');

// 7. instagram hint
doc.getElementById('link').value = 'https://www.instagram.com/reel/CDUMkliABpa/';
doc.getElementById('btnGo').dispatchEvent(new w.Event('click', { bubbles: true }));
screen('instagram hint');

// 8. the browser sniffer card
w.onSniffed('https://scontent.cdninstagram.com/o1/v/x.mp4', 'https://www.instagram.com/reel/CDUMkliABpa/');
screen('browser sniffer card');

// 9. empty history again
w.onHistory('[]');
screen('empty history');

// 10. the app-info line carries a Latin version
check('digits: version is Latin', /1\.7|1\.8/.test(doc.getElementById('about').textContent),
  doc.getElementById('about').textContent.replace(/\s+/g, ' ').slice(0, 60));

// 11. source-level scan: the shipped files must not carry these characters at all,
//     so a scan of the repo never reports a false positive from a comment.
const ROOT = require('path').join(__dirname, '..');
const SOURCE = [
  'app/assets/www/app.js', 'app/assets/www/index.html', 'app/assets/www/styles.css',
  'app/src/com/moffr77/vidsave/MainActivity.java', 'app/src/com/moffr77/vidsave/DownloadService.java',
  'app/src/com/moffr77/vidsave/Bridge.java', 'app/src/com/moffr77/vidsave/Net.java',
  'app/src/com/moffr77/vidsave/Resolver.java', 'app/res/values/strings.xml',
];
const dirty = [];
SOURCE.forEach((rel) => {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const m = text.match(/[\u0660-\u0669\u066b\u066c]/);
  if (m) dirty.push(rel + ' :: ' + m[0]);
});
check('source: no Arabic-Indic digit, percent or decimal separator in shipped files',
  dirty.length === 0, dirty.join(', ') || 'clean');

console.log('\n' + (fails === 0 ? 'all numeral checks passed' : fails + ' FAILED'));
process.exit(fails === 0 ? 0 : 1);
