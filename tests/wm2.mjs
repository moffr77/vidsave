import fs from 'node:fs';
import { execSync } from 'node:child_process';
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ids = ['7139980461132074283', '7065799023130643713', '7039716639834656002', '6984138651336838402'];
for (const id of ids) {
  try {
    const page = await fetch(`https://www.tiktok.com/@x/video/${id}`, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow' });
    const setc = page.headers.getSetCookie ? page.headers.getSetCookie() : [];
    const cookie = setc.map((c) => c.split(';')[0]).join('; ');
    const html = await page.text();
    const m = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) { console.log(id, 'no universal data'); continue; }
    const data = JSON.parse(m[1]);
    let item = null;
    for (const k of Object.keys(data.__DEFAULT_SCOPE__)) {
      const c = data.__DEFAULT_SCOPE__[k]?.itemInfo?.itemStruct;
      if (c?.video) { item = c; break; }
    }
    if (!item) { console.log(id, 'no item'); continue; }
    const v = item.video;
    console.log('\n' + id, 'bitrateInfo:', Array.isArray(v.bitrateInfo) ? v.bitrateInfo.length : 0, '| author', item.author?.uniqueId);
    if (!Array.isArray(v.bitrateInfo) || !v.bitrateInfo.length) continue;
    const top = [...v.bitrateInfo].sort((a, b) => (b.Bitrate || 0) - (a.Bitrate || 0))[0];
    const url = top.PlayAddr?.UrlList?.[0];
    console.log('  top gear', top.GearName, top.Bitrate, 'quality', top.QualityType);
    if (!url) continue;
    const r = await fetch(url, { headers: { 'user-agent': UA, referer: 'https://www.tiktok.com/', cookie, accept: '*/*' } });
    const b = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(`/tmp/gear-${id}.mp4`, b);
    console.log('  downloaded', r.status, b.length);
    try {
      execSync(`ffmpeg -y -v error -ss 4 -i /tmp/gear-${id}.mp4 -frames:v 1 /downloads/ui/gear-${id}.png`);
      console.log('  frame -> /downloads/ui/gear-' + id + '.png');
    } catch (e) { console.log('  frame fail'); }
  } catch (e) { console.log(id, 'ERR', e.message); }
}
