import fs from 'node:fs';
const BASE = 'https://vidsave.moffr77.workers.dev';
const cases = [
  ['tiktok-2', 'https://www.tiktok.com/@khaby.lame/video/7137423965982453509'],
  ['tiktok-short', 'https://vt.tiktok.com/ZS2cUq8Kb/'],
  ['x-twitter-host', 'https://twitter.com/BrooklynNets/status/1349794411333394432'],
  ['x-2', 'https://x.com/DavidToons_/status/1578353380363501568'],
  ['fb-reel', 'https://www.facebook.com/reel/10155529876156509'],
  ['fb-watch', 'https://www.facebook.com/watch/?v=10155529876156509'],
  ['direct-query', 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4?token=abc'],
  ['bad', 'https://example.com/'],
  ['bad2', 'not a link at all'],
];
const rows = [];
for (const [name, url] of cases) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/resolve?url=${encodeURIComponent(url)}`);
    const r = await res.json();
    const row = { name, ok: r.ok, site: r.site, err: r.error || '', note: r.note || '', ms: Date.now() - t0, items: (r.items || []).length };
    if (r.ok && r.items && r.items[0]) {
      const it = r.items[0];
      row.label = it.label; row.size = it.size;
      const purl = `${BASE}/proxy?u=${encodeURIComponent(it.url)}&r=${encodeURIComponent(it.referer || '')}&k=${encodeURIComponent(it.cookie || '')}`;
      const pr = await fetch(purl, { headers: { range: 'bytes=0-2047' } });
      const buf = Buffer.from(await pr.arrayBuffer());
      row.proxy = pr.status + '/' + buf.length + '/' + buf.slice(4, 8).toString('latin1');
      if (name.startsWith('tiktok') || name.startsWith('fb') || name.startsWith('x')) {
        fs.writeFileSync(`tests/out/${name}.mp4`, buf);
      }
    }
    rows.push(row);
  } catch (e) {
    rows.push({ name, ok: false, err: 'fetch:' + e.message });
  }
}
console.log(JSON.stringify(rows, null, 1));
