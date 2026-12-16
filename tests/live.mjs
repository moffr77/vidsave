import fs from 'node:fs';
const BASE = 'https://vidsave.moffr77.workers.dev';
const cases = [
  ['tiktok', 'https://www.tiktok.com/@tiktok/video/7106594312292453675'],
  ['x', 'https://x.com/CTVJLaidlaw/status/1600649710662213632'],
  ['facebook', 'https://www.facebook.com/cnn/videos/10155529876156509/'],
  ['instagram', 'https://www.instagram.com/reel/CDUMkliABpa/'],
  ['direct', 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4'],
  ['youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
];
const rows = [];
for (const [name, url] of cases) {
  const t0 = Date.now();
  let r;
  try {
    const res = await fetch(`${BASE}/resolve?url=${encodeURIComponent(url)}`);
    r = await res.json();
  } catch (e) {
    rows.push({ name, ok: false, err: 'resolve_fetch_' + e.message });
    continue;
  }
  const tResolve = Date.now() - t0;
  if (!r.ok) { rows.push({ name, ok: false, err: r.error, tResolve }); continue; }
  const item = r.items[0];
  const pt0 = Date.now();
  const purl = `${BASE}/proxy?u=${encodeURIComponent(item.url)}&r=${encodeURIComponent(item.referer || '')}&k=${encodeURIComponent(item.cookie || '')}`;
  const pres = await fetch(purl);
  const buf = Buffer.from(await pres.arrayBuffer());
  const file = `tests/out/${name}.mp4`;
  fs.writeFileSync(file, buf);
  rows.push({
    name, ok: true, site: r.site, title: (r.title || '').slice(0, 40), label: item.label,
    declared: item.size, got: buf.length, ctype: pres.headers.get('content-type'),
    head: buf.slice(4, 12).toString('latin1'), tResolve, tDownload: Date.now() - pt0, file,
  });
}
console.log(JSON.stringify(rows, null, 1));
