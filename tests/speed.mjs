const BASE = 'https://vidsave.moffr77.workers.dev';
const TK = 'https://www.tiktok.com/@hankgreen1/video/7047596209028074758';
const FB = 'https://www.facebook.com/cnn/videos/10155529876156509/';

async function go(link, label) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/go?url=${encodeURIComponent(link)}`);
  const ttfb = Date.now() - t0;
  let bytes = 0;
  const reader = res.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
  }
  const total = Date.now() - t0;
  console.log(`${label}  status=${res.status} ttfb=${ttfb}ms total=${total}ms bytes=${bytes} name=${decodeURIComponent(res.headers.get('x-media-name') || '')}`);
  return { ttfb, total, bytes };
}

async function oldPath(link, label) {
  const t0 = Date.now();
  const r = await (await fetch(`${BASE}/resolve?url=${encodeURIComponent(link)}`)).json();
  const tResolve = Date.now() - t0;
  const it = r.items[0];
  const t1 = Date.now();
  const res = await fetch(`${BASE}/proxy?u=${encodeURIComponent(it.url)}&r=${encodeURIComponent(it.referer || '')}&k=${encodeURIComponent(it.cookie || '')}`);
  const ttfb = Date.now() - t1;
  let bytes = 0;
  const reader = res.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
  }
  console.log(`${label}  resolve=${tResolve}ms download-ttfb=${ttfb}ms total=${Date.now() - t0}ms bytes=${bytes}`);
}

console.log('--- one-request /go (cold) ---');
await go(TK, 'tiktok cold');
await go(FB, 'facebook cold');
console.log('--- one-request /go (repeat, resolve cached) ---');
await go(TK, 'tiktok warm');
await go(FB, 'facebook warm');
console.log('--- old two-step resolve+proxy (v1.0 behaviour) ---');
await oldPath(TK, 'tiktok old');
await oldPath(FB, 'facebook old');
