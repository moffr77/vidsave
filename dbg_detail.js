const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const WWW = '/home/sandbox/vidsave/app/assets/www';
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(WWW, 'app.js'), 'utf8');
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://local.test/' });
const w = dom.window;
const calls = [];
w.fetch = () => Promise.reject(new Error('x'));
w.Native = {
  resolve() { calls.push('resolve'); }, download(p) { const o = JSON.parse(p); calls.push(o); return o.id; },
  cancel() {}, getClipboard() { return ''; }, openBrowser(u) { calls.push('browser:' + u); }, closeBrowser() {},
  openUri() {}, shareUri() {}, history() { return '[]'; }, addHistory() {}, removeHistory() {}, clearHistory() {},
  getSettings() { return '{"theme":"dark"}'; }, setSettings() {}, appInfo() { return '{}'; }, toast() {},
};
w.eval(js);
w.onSharedLink('https://vm.tiktok.com/ZSGmtfrSM/');
const first = calls.filter(c => typeof c === 'object').pop();
console.log('job id', first.id);
w.onDownload(JSON.stringify({ id: first.id, state: 'error', error: 'tiktok_no_media(10231)' }));
console.log('active html:', w.document.getElementById('active').innerHTML.slice(0, 400));
