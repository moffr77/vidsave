const BASE='https://vidsave.moffr77.workers.dev';
const urls=[
 ['tk-hankgreen','https://www.tiktok.com/@hankgreen1/video/7047596209028074758'],
 ['tk-hara','https://www.tiktok.com/@hara_yoimiya/video/7253412088251534594'],
 ['tk-short-vm','https://vm.tiktok.com/ZTR45GpSF'],
 ['tk-short-vt','https://vt.tiktok.com/ZSe4FqkKd'],
 ['fb-reel','https://www.facebook.com/reel/10155529876156509'],
];
for (const [name,u] of urls) {
  const t0=Date.now();
  const r=await (await fetch(`${BASE}/resolve?url=${encodeURIComponent(u)}`)).json();
  let extra='';
  if (r.ok && r.items?.[0]) {
    const it=r.items[0];
    const pr=await fetch(`${BASE}/proxy?u=${encodeURIComponent(it.url)}&r=${encodeURIComponent(it.referer||'')}&k=${encodeURIComponent(it.cookie||'')}`,{headers:{range:'bytes=0-2047'}});
    const b=Buffer.from(await pr.arrayBuffer());
    extra=` proxy=${pr.status}/${b.length}/${b.slice(4,8).toString('latin1')} size=${it.size} label=${it.label}`;
  }
  console.log(name, 'ok='+r.ok, 'site='+r.site, 'err='+(r.error||''), (Date.now()-t0)+'ms'+extra);
}
