const UA='Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
// 1. X media fetch diagnostics
const xurl='https://video.twimg.com/ext_tw_video/1600649511827038209/pu/vid/320x568/cN66lICnTrsZLKpR.mp4';
for (const h of [{}, {'referer':'https://x.com/'}, {'range':'bytes=0-65535'}, {'range':'bytes=0-65535','referer':'https://x.com/'}]) {
  const r=await fetch(xurl,{headers:{'user-agent':UA,accept:'*/*',...h}});
  const b=new Uint8Array(await r.arrayBuffer());
  console.log('X', JSON.stringify(h), r.status, r.headers.get('content-type'), b.length, JSON.stringify(String.fromCharCode(...b.slice(0,12))));
}
// 2. FB lookaside body
const fb='https://lookaside.fbsbx.com/lookaside/crawler/media/?media_id=10155529876156509';
for (const h of [{}, {'referer':'https://www.facebook.com/'}]) {
  const r=await fetch(fb,{headers:{'user-agent':UA,accept:'*/*',...h}});
  const t=await r.text();
  console.log('FB lookaside', JSON.stringify(h), r.status, r.headers.get('content-type'), JSON.stringify(t.slice(0,400)));
}
// 3. FB embed page
for (const u of ['https://www.facebook.com/video/embed?video_id=10155529876156509','https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fcnn%2Fvideos%2F10155529876156509%2F']) {
  const r=await fetch(u,{headers:{'user-agent':UA,accept:'text/html'}});
  const t=await r.text();
  const m=t.match(/"playable_url(?:_quality_hd)?":"([^"]+)"/) || t.match(/"browser_native_hd_url":"([^"]+)"/) || t.match(/property="og:video"\s+content="([^"]+)"/);
  console.log('FB embed', u.slice(0,60), r.status, t.length, m? m[1].replace(/\\\//g,'/').slice(0,120):'none');
}
// 4. TikTok with cookies from page
const page=await fetch('https://www.tiktok.com/@tiktok/video/7106594312292453675',{headers:{'user-agent':UA,accept:'text/html'}});
const setc=page.headers.getSetCookie ? page.headers.getSetCookie() : [];
const html=await page.text();
console.log('tiktok set-cookie count', setc.length, setc.map(c=>c.split('=')[0]));
const cookie=setc.map(c=>c.split(';')[0]).join('; ');
const m=html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
const data=JSON.parse(m[1]);
let item=null; for (const k of Object.keys(data.__DEFAULT_SCOPE__)) { const c=data.__DEFAULT_SCOPE__[k]?.itemInfo?.itemStruct; if (c?.video) { item=c; break; } }
const v=item.video;
for (const [name,u] of [['play',v.playAddr],['download',v.downloadAddr]]) {
  const r=await fetch(u,{headers:{'user-agent':UA,'referer':'https://www.tiktok.com/','cookie':cookie,accept:'*/*'}});
  const b=new Uint8Array(await r.arrayBuffer());
  console.log('TIKTOK',name,r.status,r.headers.get('content-type'),b.length,JSON.stringify(String.fromCharCode(...b.slice(4,12))));
}
