/* Full user walkthrough of the shipped UI in a real browser.
   Drives the real index.html + app.js, talks to the real worker for link parsing,
   and takes a screenshot at every step so defects are visible. */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const WWW = '/home/sandbox/vidsave/app/assets/www';
const OUT = '/downloads/ui/walk';
fs.mkdirSync(OUT, { recursive: true });

const STUB = `
window.__events = [];
window.Native = {
  sniff: function(u){ window.__events.push(['sniff',u]); window.onSniffFailed(u); },
  resolve: function(u){ window.__events.push(['resolve',u]); },
  download: function(p){ var o=JSON.parse(p); window.__events.push(['download',o]); window.__last=o; return o.id; },
  cancel: function(id){ window.__events.push(['cancel',id]); },
  getClipboard: function(){ return 'ور عبر https://vm.tiktok.com/ZSGmtfrSM/'; },
  openBrowser: function(u){ window.__events.push(['browser',u]); },
  closeBrowser: function(){}, openUri: function(u){ window.__events.push(['open',u]); },
  shareUri: function(u){ window.__events.push(['share',u]); },
  history: function(){ return window.__hist || '[]'; },
  addHistory: function(j){ var h=JSON.parse(window.__hist||'[]'); h.unshift(JSON.parse(j)); window.__hist=JSON.stringify(h); },
  removeHistory: function(u){ var h=JSON.parse(window.__hist||'[]').filter(function(x){return x.uri!==u;}); window.__hist=JSON.stringify(h); window.onHistory(window.__hist); },
  clearHistory: function(){ window.__hist='[]'; window.onHistory('[]'); },
  getSettings: function(){ return '{"theme":"dark"}'; }, setSettings: function(){},
  appInfo: function(){ return '{"version":"1.7","folder":"فيديوهاتي"}'; }, toast: function(m){ window.__toast=m; }
};
`;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 900, deviceScaleFactor: 2 });
  await page.evaluateOnNewDocument(STUB);
  await page.goto('file://' + path.join(WWW, 'index.html'), { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 600));

  const bad = [];
  const shot = async (name) => {
    await new Promise((r) => setTimeout(r, 350));
    await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
    const hit = await page.evaluate(() => {
      const m = document.body.innerText.match(/[\u0660-\u0669]/);
      return m ? document.body.innerText.slice(Math.max(0, m.index - 14), m.index + 14) : '';
    });
    if (hit) { bad.push(name + ' :: ' + hit.replace(/\s+/g, ' ')); console.log('ARABIC-INDIC DIGIT', name, hit); }
    console.log('shot', name);
  };
  const notes = [];
  const note = (s) => { notes.push(s); console.log('NOTE', s); };

  await shot('01-first-screen');

  // 1. clipboard share text -> paste
  await page.click('#btnPaste');
  await shot('02-pasted');

  // 2. tap download -> capture path -> server fallback -> progress
  await page.click('#btnGo');
  await new Promise((r) => setTimeout(r, 400));
  await shot('03-after-tap');
  const dl = await page.evaluate(() => window.__last);
  console.log('download payload url:', dl && dl.url.slice(0, 90));

  // 3. simulate real progress from a real worker download
  const real = await page.evaluate(async (jobId) => {
    const res = await fetch('https://vidsave.moffr77.workers.dev/go?url=' + encodeURIComponent('https://www.tiktok.com/@hankgreen1/video/7047596209028074758'));
    const total = Number(res.headers.get('content-length') || 0);
    const name = decodeURIComponent(res.headers.get('x-media-name') || '');
    const reader = res.body.getReader();
    let got = 0;
    let step = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      step++;
      if (step % 8 === 0) {
        window.onDownload(JSON.stringify({ id: jobId, state: 'running', pct: Math.round(got * 100 / total), bytes: got, total, speed: 1800000 }));
        await new Promise((r) => setTimeout(r, 60));
      }
    }
    return { total, got, name };
  }, dl.id);
  console.log('real bytes through /go:', real);
  await shot('04-progress');

  await page.evaluate((jobId, real) => {
    window.onDownload(JSON.stringify({ id: jobId, state: 'done', pct: 100, bytes: real.got, total: real.total, uri: 'content://media/external/video/media/42', name: real.name, mime: 'video/mp4', mediaUrl: 'https://cdn/x.mp4' }));
  }, dl.id, real);
  await shot('05-done-history');

  // 4. history actions
  await page.evaluate(() => { const b = document.querySelector('#history [data-open]'); if (b) b.click(); });
  await shot('06-after-open');

  // 5. settings
  await page.click('#btnSettings');
  await shot('07-settings');
  await page.click('#btnThemeLight');
  await shot('08-settings-light');
  await page.click('#btnCloseSettings');
  await shot('09-home-light');
  await page.click('#btnSettings');
  await page.click('#btnThemeDark');
  await page.click('#btnCloseSettings');

  // 6. quality link path
  await page.evaluate(() => { document.getElementById('link').value = 'https://x.com/CTVJLaidlaw/status/1600649710662213632'; });
  await page.click('#btnOther');
  await page.evaluate(() => window.onResolved(JSON.stringify({
    ok: true, site: 'x', title: 'How Kirstie Alley’s tragic death inspired me to share more about my cancer diagnosis.',
    thumb: 'https://pbs.twimg.com/ext_tw_video_thumb/1600649511827038209/pu/img/x.jpg',
    items: [{ label: '1280p', ext: 'mp4', quality: 'hd', size: 16344602, url: 'https://video.twimg.com/a.mp4', referer: 'https://x.com/' },
            { label: '720p', ext: 'mp4', quality: 'sd', size: 8000000, url: 'https://video.twimg.com/b.mp4', referer: 'https://x.com/' }],
  }), 'https://x.com/CTVJLaidlaw/status/1600649710662213632'));
  await shot('10-quality-sheet');

  // 7. instagram hint
  await page.evaluate(() => { document.getElementById('link').value = 'https://www.instagram.com/reel/CDUMkliABpa/'; });
  await page.click('#btnGo');
  await page.evaluate(() => window.onSniffFailed('https://www.instagram.com/reel/CDUMkliABpa/'));
  await page.evaluate(() => window.onDownload(JSON.stringify({ id: 'x1', state: 'error', error: 'instagram_needs_login' })));
  await shot('11-instagram');

  // 8. browser sniff card
  await page.evaluate(() => window.onSniffed('https://scontent.cdninstagram.com/o1/v/t16/x.mp4', 'https://www.instagram.com/reel/CDUMkliABpa/'));
  await shot('12-browser-card');

  // 9. empty history state
  await page.evaluate(() => window.onHistory('[]'));
  await shot('13-empty-history');

  // 10. several links at once: one row now, the rest queue up
  await page.reload({ waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 500));
  await page.evaluate(() => window.onHistory('[]'));
  await page.evaluate(() => {
    document.getElementById('link').value =
      'https://x.com/a/status/1600649710662213632\nhttps://www.facebook.com/reel/10155529876156509\nhttps://x.com/b/status/1600649710662213634';
  });
  await page.click('#btnGo');
  await shot('14-batch-start');
  const batchJob = await page.evaluate(() => window.__last);
  await page.evaluate((id) => window.onDownload(JSON.stringify({
    id, state: 'running', pct: 35, bytes: 1800000, total: 5076682, speed: 420000,
  })), batchJob.id);
  await shot('15-batch-eta');
  await page.evaluate((id) => window.onDownload(JSON.stringify({
    id, state: 'done', pct: 100, bytes: 5076682, total: 5076682,
    uri: 'content://media/external/video/media/51',
    name: 'فيديو إكس 1600649710662213632.mp4', mime: 'video/mp4',
  })), batchJob.id);
  await shot('16-batch-second');

  const dom = await page.evaluate(() => ({
    buttons: [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()),
    unlabeled: [...document.querySelectorAll('button')].filter((b) => !(b.textContent || '').trim()).length,
    latinDigits: (document.body.innerText.match(/[0-9]/g) || []).length,
  }));
  console.log('\nbuttons:', JSON.stringify(dom.buttons));
  console.log('unlabeled buttons:', dom.unlabeled, '| latin digits on screen:', dom.latinDigits);
  console.log(bad.length ? 'ARABIC-INDIC DIGITS FOUND:\n' + bad.join('\n') : 'no Arabic-Indic digits on any screen');
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'notes.txt'), notes.join('\n'));
  process.exit(bad.length ? 1 : 0);
})();
