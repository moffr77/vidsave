import fs from 'node:fs';
const UA='Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const page=await fetch('https://www.tiktok.com/@hankgreen1/video/7047596209028074758',{headers:{'user-agent':UA,accept:'text/html'}});
const setc=page.headers.getSetCookie?page.headers.getSetCookie():[];
const cookie=setc.map(c=>c.split(';')[0]).join('; ');
const html=await page.text();
const m=html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
const data=JSON.parse(m[1]);
let item=null; for (const k of Object.keys(data.__DEFAULT_SCOPE__)) { const c=data.__DEFAULT_SCOPE__[k]?.itemInfo?.itemStruct; if (c?.video){item=c;break;} }
const v=item.video;
console.log('playAddr(watermarked stream):', v.playAddr.slice(0,80));
console.log('downloadAddr(no watermark):', v.downloadAddr.slice(0,80));
for (const [name,url] of [['watermarked',v.playAddr],['nowm',v.downloadAddr]]) {
  const r=await fetch(url,{headers:{'user-agent':UA,referer:'https://www.tiktok.com/',cookie,accept:'*/*'}});
  const b=Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(`/tmp/${name}.mp4`, b);
  console.log(name, r.status, r.headers.get('content-type'), b.length);
}
