import worker from './worker.js';
const { resolveUrl } = worker._test;
const urls = [
  ['tiktok', 'https://www.tiktok.com/@tiktok/video/7106594312292453675'],
  ['x', 'https://x.com/CTVJLaidlaw/status/1600649710662213632'],
  ['facebook', 'https://www.facebook.com/cnn/videos/10155529876156509/'],
  ['instagram', 'https://www.instagram.com/reel/CDUMkliABpa/'],
  ['direct', 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4'],
  ['youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
];
for (const [name, u] of urls) {
  const t0 = Date.now();
  try {
    const r = await resolveUrl(u);
    const ms = Date.now() - t0;
    console.log(`\n### ${name} (${ms}ms) ok=${r.ok} site=${r.site} err=${r.error || ''} note=${r.note || ''}`);
    console.log('   title:', (r.title || '').slice(0, 60), '| thumb:', (r.thumb || '').slice(0, 50));
    for (const it of (r.items || [])) console.log('   item:', it.label, it.ext, it.quality, (it.url || '').slice(0, 90));
    // download first item through the proxy handler
    if (r.ok && r.items && r.items[0]) {
      const it = r.items[0];
      const proxyUrl = `https://w.example/proxy?u=${encodeURIComponent(it.url)}&r=${encodeURIComponent(it.referer || '')}&k=${encodeURIComponent(it.cookie || '')}`;
      const res = await worker.fetch(new Request(proxyUrl, { headers: { range: 'bytes=0-65535' } }));
      const buf = new Uint8Array(await res.arrayBuffer());
      const head = Array.from(buf.slice(0, 16)).map((b) => String.fromCharCode(b)).join('');
      console.log(`   proxy: status=${res.status} ctype=${res.headers.get('content-type')} bytes=${buf.length} head=${JSON.stringify(head)}`);
    }
  } catch (e) {
    console.log(`### ${name} THREW`, e.message);
  }
}
