/* Proof of mechanism: a real browser loads the TikTok page for his link and we
   capture the media request the page itself makes (this is what the app's hidden
   WebView does on his phone). */
const puppeteer = require('puppeteer-core');
const fs = require('fs');

const LINKS = process.argv.slice(2);
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  for (const link of LINKS) {
    const page = await browser.newPage();
    await page.setUserAgent(UA);
    const media = [];
    page.on('request', (req) => {
      const u = req.url();
      if (/\.mp4|\.m4v|\/video\/tos\/|video\.twimg|\.webm/i.test(u)) media.push(u);
    });
    page.on('response', async (res) => {
      const u = res.url();
      const ct = res.headers()['content-type'] || '';
      if (ct.startsWith('video/') && !media.includes(u)) media.push(u);
    });
    try {
      await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await new Promise((r) => setTimeout(r, 8000));
      const state = await page.evaluate(() => {
        const v = document.querySelector('video');
        return {
          url: location.href,
          title: document.title,
          videoSrc: v ? (v.currentSrc || v.src || '') : '',
          videoCount: document.querySelectorAll('video').length,
        };
      });
      console.log('\n=== ' + link);
      console.log('   final:', state.url.slice(0, 110));
      console.log('   title:', state.title.slice(0, 80), '| <video> count:', state.videoCount);
      console.log('   video.src:', state.videoSrc.slice(0, 120));
      console.log('   captured media requests:', media.length);
      media.slice(0, 3).forEach((m) => console.log('     ', m.slice(0, 130)));
      if (media.length) {
        const target = media[0];
        const r = await page.evaluate(async (u) => {
          try {
            const res = await fetch(u, { headers: { range: 'bytes=0-1023' } });
            const b = new Uint8Array(await res.arrayBuffer());
            return { status: res.status, ct: res.headers.get('content-type'), len: b.length, head: String.fromCharCode(...b.slice(4, 8)) };
          } catch (e) { return { error: String(e) }; }
        }, target);
        console.log('   fetch inside page:', JSON.stringify(r));
      }
    } catch (e) {
      console.log('\n=== ' + link + ' ERROR ' + e.message);
    }
    await page.close();
  }
  await browser.close();
})();
