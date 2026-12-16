const BASE = 'https://vidsave.moffr77.workers.dev';
const cases = [
  ['his share link (short -> 7719951480354295060)', 'https://vm.tiktok.com/ZSGmtfrSM/'],
  ['long link, 2021 video', 'https://www.tiktok.com/@hankgreen1/video/7047596209028074758'],
  ['long link, 2022 video', 'https://www.tiktok.com/@cookierun_dev/video/7039716639834656002'],
  ['long link, 2021 video #2', 'https://www.tiktok.com/@barudakhb_/video/6984138651336838402'],
  ['expired short link', 'https://vm.tiktok.com/ZTR45GpSF'],
  ['deleted / unavailable video', 'https://www.tiktok.com/@x/video/7137423965982453509'],
];
for (const [label, link] of cases) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/go?url=${encodeURIComponent(link)}`);
  const ctype = res.headers.get('content-type') || '';
  let bytes = 0;
  let err = '';
  if (ctype.includes('json')) {
    err = (await res.text()).slice(0, 120);
  } else {
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
    }
  }
  console.log(`${label}\n   status=${res.status} bytes=${bytes} name=${decodeURIComponent(res.headers.get('x-media-name') || '')} ${err} (${Date.now() - t0}ms)`);
}
