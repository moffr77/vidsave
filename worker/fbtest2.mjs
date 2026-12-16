const desktop='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const id='10155529876156509';
const r=await fetch('https://www.facebook.com/watch/?v='+id,{headers:{'user-agent':desktop,accept:'text/html'}});
const t=await r.text();
console.log('len',t.length);
const keys=['browser_native_hd_url','browser_native_sd_url','playable_url_quality_hd','playable_url','hd_src','sd_src'];
for (const k of keys) {
  const m=t.match(new RegExp('"'+k+'":"([^"]+)"'));
  console.log(k, m? m[1].replace(/\\\//g,'/').slice(0,130):'--');
}
const m=t.match(/"playable_url(?:_quality_hd)?":"([^"]+)"/);
if (m) {
  const url=m[1].replace(/\\\//g,'/');
  const dl=await fetch(url,{headers:{'user-agent':desktop,accept:'*/*',referer:'https://www.facebook.com/'}});
  const b=new Uint8Array(await dl.arrayBuffer());
  console.log('DL', dl.status, dl.headers.get('content-type'), dl.headers.get('content-length'), b.length, JSON.stringify(String.fromCharCode(...b.slice(4,12))));
}
