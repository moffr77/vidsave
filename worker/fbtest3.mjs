const desktop='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const r=await fetch('https://www.facebook.com/watch/?v=10155529876156509',{headers:{'user-agent':desktop,accept:'text/html'}});
const t=await r.text();
for (const k of ['browser_native_hd_url','browser_native_sd_url']) {
  const m=t.match(new RegExp('"'+k+'":"([^"]+)"'));
  if (!m) continue;
  const url=m[1].replace(/\\\//g,'/');
  const dl=await fetch(url,{headers:{'user-agent':desktop,accept:'*/*',referer:'https://www.facebook.com/','range':'bytes=0-65535'}});
  const b=new Uint8Array(await dl.arrayBuffer());
  console.log(k, dl.status, dl.headers.get('content-type'), dl.headers.get('content-range'), b.length, JSON.stringify(String.fromCharCode(...b.slice(4,12))));
}
