const UAS={
 android:'Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
 crawler:'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
 iphone:'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
 desktop:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};
const id='10155529876156509';
const forms=[
 'https://www.facebook.com/cnn/videos/'+id+'/',
 'https://m.facebook.com/cnn/videos/'+id+'/',
 'https://mbasic.facebook.com/cnn/videos/'+id+'/',
 'https://www.facebook.com/watch/?v='+id,
 'https://www.facebook.com/reel/'+id,
 'https://www.facebook.com/video.php?v='+id,
];
const keys=[/"browser_native_hd_url":"([^"]+)"/,/"playable_url_quality_hd":"([^"]+)"/,/"playable_url":"([^"]+)"/,/"hd_src":"([^"]+)"/,/"sd_src":"([^"]+)"/,/property="og:video"\s+content="([^"]+)"/];
for (const f of forms) {
  for (const [name,ua] of Object.entries(UAS)) {
    try {
      const r=await fetch(f,{headers:{'user-agent':ua,accept:'text/html,application/xhtml+xml', 'accept-language':'en-US,en;q=0.9'},redirect:'follow'});
      const t=await r.text();
      const hits=keys.map(k=>{const m=t.match(k);return m?m[1].slice(0,60):null;}).filter(Boolean);
      console.log(`${f.slice(0,52).padEnd(54)} ${name.padEnd(8)} ${r.status} len=${String(t.length).padEnd(7)} keys=${hits.length} ${hits[0]||''}`);
    } catch(e) { console.log(f.slice(0,52), name, 'ERR', e.message); }
  }
}
