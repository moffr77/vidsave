/**
 * VidSave resolver worker (Cloudflare Workers, free tier).
 * No keys, no cookies, no secrets stored here.
 *
 * GET /health                     -> { ok }
 * GET /resolve?url=<encoded>      -> { ok, site, title, thumb, items:[{label,ext,quality,size,url,referer,cookie}] }
 * GET /proxy?u=<enc>&r=<ref>&k=<cookie>  -> streams bytes, Range aware
 */

const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const UA_CRAWLER = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';
const UA_GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,HEAD,OPTIONS',
  'access-control-expose-headers': 'content-length,content-range,content-type',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

function unescapeSlashes(s) {
  if (!s) return s;
  return s
    .replace(/\\u0025/gi, '%')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
}

function firstMatch(text, patterns) {
  for (const p of patterns) {
    const m = text.match(p);
    if (m && m[1]) return unescapeSlashes(m[1]);
  }
  return null;
}

async function fetchText(url, opts = {}) {
  const headers = {
    'user-agent': opts.ua || UA_ANDROID,
    accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9,ar;q=0.8',
    ...(opts.headers || {}),
  };
  const res = await fetch(url, { headers, redirect: 'follow' });
  const body = await res.text();
  let setCookie = [];
  if (typeof res.headers.getSetCookie === 'function') setCookie = res.headers.getSetCookie();
  return { status: res.status, url: res.url, body, setCookie };
}

function cookieHeader(setCookie) {
  return (setCookie || [])
    .map((c) => String(c).split(';')[0])
    .filter((c) => c && c.includes('='))
    .join('; ');
}

function titleFrom(text) {
  const t = firstMatch(text, [
    /property="og:title"\s+content="([^"]{1,200})"/,
    /<meta[^>]+name="title"[^>]+content="([^"]{1,200})"/,
    /<title>([^<]{1,200})<\/title>/,
  ]);
  return t ? t.replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&') : null;
}

function thumbFrom(text) {
  return firstMatch(text, [
    /property="og:image"\s+content="([^"]+)"/,
    /"originCover":"([^"]+)"/,
    /"cover":"([^"]+)"/,
    /"thumbnail_url":"([^"]+)"/,
  ]);
}

/** Check a candidate really is media, and learn its size. */
async function verifyMedia(url, referer, cookie, ua) {
  try {
    const headers = {
      'user-agent': ua || UA_ANDROID,
      accept: '*/*',
      range: 'bytes=0-1023',
    };
    if (referer) headers.referer = referer;
    if (cookie) headers.cookie = cookie;
    const res = await fetch(url, { headers, redirect: 'follow' });
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    const crange = res.headers.get('content-range') || '';
    const clen = res.headers.get('content-length') || '';
    const buf = new Uint8Array(await res.arrayBuffer());
    await res.body?.cancel?.().catch?.(() => {});
    const okType = ctype.startsWith('video/') || ctype.startsWith('audio/') || ctype === 'application/octet-stream';
    const looksMp4 =
      buf.length > 12 &&
      (String.fromCharCode(...buf.slice(4, 8)) === 'ftyp' ||
        String.fromCharCode(...buf.slice(0, 3)) === 'ID3' ||
        (buf[0] === 0x1a && buf[1] === 0x45));
    const total = crange.includes('/') ? Number(crange.split('/').pop()) : Number(clen) || 0;
    return {
      ok: (okType || looksMp4) && (res.status === 200 || res.status === 206),
      status: res.status,
      ctype,
      size: Number.isFinite(total) ? total : 0,
      finalUrl: res.url,
    };
  } catch (e) {
    return { ok: false, status: 0, ctype: '', size: 0, finalUrl: url };
  }
}

async function verifiedItems(items, cookie, ua) {
  const out = [];
  for (const it of items) {
    const v = await verifyMedia(it.url, it.referer, cookie, ua);
    if (!v.ok) continue;
    out.push({
      label: it.label,
      ext: it.ext || 'mp4',
      quality: it.quality || 'hd',
      size: v.size,
      url: v.finalUrl || it.url,
      referer: it.referer || '',
      ...(cookie ? { cookie } : {}),
    });
    if (out.length >= 4) break;
  }
  return out;
}

/* ------------------------------- TikTok ------------------------------- */

function parseTikTokPage(raw) {
  const m = raw.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  let data;
  try {
    data = JSON.parse(m[1]);
  } catch (e) {
    return null;
  }
  const scope = data.__DEFAULT_SCOPE__ || {};
  let code = null;
  for (const key of Object.keys(scope)) {
    const node = scope[key];
    if (!node || typeof node !== 'object') continue;
    if (node.statusCode !== undefined && node.statusCode !== 0 && code === null) code = node.statusCode;
    const cand = node.itemInfo && node.itemInfo.itemStruct;
    if (cand && cand.video) return { item: cand, code: 0 };
  }
  return { item: null, code };
}

async function extractTikTok(pageUrl) {
  let lastCode = null;
  let cookie = '';
  for (const ua of [UA_ANDROID, UA_DESKTOP]) {
    const page = await fetchText(pageUrl, { ua });
    if (page.status >= 400) {
      lastCode = lastCode || 'http_' + page.status;
      continue;
    }
    if (!/\/video\/\d+/.test(page.url) && !/\/photo\/\d+/.test(page.url)) {
      throw new Error('tiktok_short_link_dead');
    }
    if (!cookie) cookie = cookieHeader(page.setCookie);
    const parsed = parseTikTokPage(page.body);
    if (!parsed || !parsed.item) {
      lastCode = (parsed && parsed.code) || lastCode;
      continue;
    }
    const item = parsed.item;
    const v = item.video;
    const rawItems = [];
    if (v.playAddr) rawItems.push({ label: 'أعلى جودة', ext: 'mp4', quality: 'hd', url: v.playAddr, referer: 'https://www.tiktok.com/' });
    if (Array.isArray(v.bitrateInfo)) {
      for (const b of v.bitrateInfo) {
        const u = b && b.PlayAddr && b.PlayAddr.UrlList && b.PlayAddr.UrlList[0];
        if (u) rawItems.push({ label: b.GearName || 'جودة عالية', ext: 'mp4', quality: 'hd', url: u, referer: 'https://www.tiktok.com/' });
      }
    }
    if (v.downloadAddr) rawItems.push({ label: 'نسخة التنزيل', ext: 'mp4', quality: 'hd', url: v.downloadAddr, referer: 'https://www.tiktok.com/' });
    if (!rawItems.length) {
      lastCode = lastCode || 'no_video_field';
      continue;
    }
    const items = await verifiedItems(rawItems, cookie);
    if (!items.length) {
      lastCode = lastCode || 'cdn_blocked';
      continue;
    }
    return {
      site: 'tiktok',
      title: item.desc || titleFrom(page.body) || 'فيديو تيك توك',
      thumb: v.cover || v.originCover || null,
      items,
    };
  }
  throw new Error('tiktok_no_media(' + (lastCode === null ? 'unknown' : lastCode) + ')');
}

/* --------------------------------- X ---------------------------------- */

function xSyndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/0|\./g, '');
}

async function extractX(pageUrl) {
  const idm = pageUrl.match(/\/status(?:es)?\/(\d+)/);
  if (!idm) throw new Error('x_no_id');
  const id = idm[1];
  const api = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${xSyndicationToken(id)}&lang=en`;
  const res = await fetchText(api, { ua: UA_GOOGLEBOT, headers: { accept: 'application/json' } });
  if (res.status >= 400) throw new Error('x_api_' + res.status);
  let data;
  try {
    data = JSON.parse(res.body);
  } catch (e) {
    throw new Error('x_bad_json');
  }
  const medias = [];
  if (Array.isArray(data.mediaDetails)) medias.push(...data.mediaDetails);
  if (data.quoted_tweet && Array.isArray(data.quoted_tweet.mediaDetails)) medias.push(...data.quoted_tweet.mediaDetails);
  const rawItems = [];
  for (const media of medias) {
    const variants = (media.video_info && media.video_info.variants) || [];
    const mp4 = variants
      .filter((v) => v && v.url && /mp4/i.test(v.content_type || v.url))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    if (mp4.length) {
      const best = mp4[0];
      const dim = /\/vid\/(\d+)x(\d+)\//.exec(best.url);
      rawItems.push({
        label: dim ? dim[2] + 'p' : 'HD',
        ext: 'mp4',
        quality: 'hd',
        url: best.url,
        referer: 'https://x.com/',
      });
    } else if (media.media_url_https) {
      rawItems.push({ label: 'صورة', ext: 'jpg', quality: 'img', url: media.media_url_https, referer: 'https://x.com/' });
    }
  }
  if (!rawItems.length) throw new Error('x_no_media');
  const items = await verifiedItems(rawItems, null);
  if (!items.length) throw new Error('x_media_blocked');
  return {
    site: 'x',
    title: (data.text || 'فيديو إكس').slice(0, 180),
    thumb: (medias[0] && medias[0].media_url_https) || null,
    items,
  };
}

/* ------------------------------ Facebook ------------------------------ */

function facebookCandidates(html) {
  const out = [];
  const push = (label, url, quality) => {
    if (!url) return;
    const u = unescapeSlashes(url);
    if (!/^https?:/.test(u)) return;
    if (u.includes('lookaside.fbsbx.com')) return; // crawler redirect stub, not media
    if (out.some((x) => x.url === u)) return;
    out.push({ label, ext: 'mp4', quality: quality || 'hd', url: u, referer: 'https://www.facebook.com/' });
  };
  push('HD', firstMatch(html, [/"browser_native_hd_url":"([^"]+)"/, /"playable_url_quality_hd":"([^"]+)"/]));
  push('SD', firstMatch(html, [/"browser_native_sd_url":"([^"]+)"/, /"playable_url":"([^"]+)"/]), 'sd');
  push('HD', firstMatch(html, [/"hd_src(?:_no_ratelimit)?":"([^"]+)"/]));
  push('SD', firstMatch(html, [/"sd_src(?:_no_ratelimit)?":"([^"]+)"/]), 'sd');
  push('فيديو', firstMatch(html, [/property="og:video:url"\s+content="([^"]+)"/, /property="og:video"\s+content="([^"]+)"/]));
  return out;
}

function facebookVideoId(url) {
  const m = url.match(/\/(?:reel|videos?)\/(\d{6,})/) || url.match(/[?&]v=(\d{6,})/);
  return m ? m[1] : null;
}

async function extractFacebook(pageUrl) {
  const variants = [
    { url: pageUrl, ua: UA_DESKTOP },
    { url: pageUrl, ua: UA_CRAWLER },
    { url: pageUrl.replace('://www.facebook.com', '://m.facebook.com'), ua: UA_DESKTOP },
    { url: pageUrl, ua: UA_ANDROID },
  ];
  const vid = facebookVideoId(pageUrl);
  if (vid) {
    variants.unshift({ url: 'https://www.facebook.com/watch/?v=' + vid, ua: UA_DESKTOP });
    variants.push({ url: 'https://www.facebook.com/watch/?v=' + vid, ua: UA_CRAWLER });
  }
  const tried = [];
  let title = null;
  let thumb = null;
  for (const v of variants) {
    try {
      const page = await fetchText(v.url, { ua: v.ua });
      tried.push(page.status);
      if (page.status >= 400) continue;
      title = title || titleFrom(page.body);
      thumb = thumb || thumbFrom(page.body);
      const cands = facebookCandidates(page.body);
      if (!cands.length) continue;
      const items = await verifiedItems(cands, null, UA_DESKTOP);
      if (items.length) return { site: 'facebook', title: title || 'فيديو فيسبوك', thumb, items };
    } catch (e) {
      tried.push('err');
    }
  }
  throw new Error('facebook_no_media(' + tried.join(',') + ')');
}

/* ----------------------------- Instagram ------------------------------ */

const IG_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function shortcodeToMediaId(code) {
  let n = 0n;
  for (const ch of code) {
    const idx = IG_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    n = n * 64n + BigInt(idx);
  }
  return n.toString();
}

async function extractInstagram(pageUrl) {
  const codeMatch = pageUrl.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
  if (!codeMatch) throw new Error('ig_no_code');
  const code = codeMatch[1];
  const tried = [];
  const rawItems = [];
  let title = null;
  let thumb = null;

  const collect = (html) => {
    title = title || titleFrom(html);
    thumb = thumb || thumbFrom(html);
    const u = firstMatch(html, [
      /property="og:video"\s+content="([^"]+)"/,
      /"video_url":"([^"]+)"/,
      /"contentUrl":"([^"]+)"/,
    ]);
    if (u) rawItems.push({ label: 'HD', ext: 'mp4', quality: 'hd', url: u, referer: 'https://www.instagram.com/' });
  };

  for (const [name, url, ua] of [
    ['page', `https://www.instagram.com/reel/${code}/`, UA_ANDROID],
    ['embed', `https://www.instagram.com/p/${code}/embed/captioned/`, UA_CRAWLER],
    ['embed2', `https://www.instagram.com/reel/${code}/embed/`, UA_DESKTOP],
  ]) {
    try {
      const page = await fetchText(url, { ua });
      tried.push(name + ':' + page.status);
      if (page.status < 400) collect(page.body);
      if (rawItems.length) break;
    } catch (e) {
      tried.push(name + ':err');
    }
  }

  if (!rawItems.length) {
    const mediaId = shortcodeToMediaId(code);
    if (mediaId) {
      try {
        const api = await fetchText(`https://i.instagram.com/api/v1/media/${mediaId}/info/`, {
          ua: 'Instagram 219.0.0.12.117 Android (33/13; 420dpi; 1080x2400; samsung; SM-A536B; a53x; qcom; en_US; 346139083)',
          headers: { 'x-ig-app-id': '936619743392459' },
        });
        tried.push('api:' + api.status);
        const data = JSON.parse(api.body);
        const item = data.items && data.items[0];
        for (const v of (item && item.video_versions) || []) {
          rawItems.push({ label: v.width + 'px', ext: 'mp4', quality: 'hd', url: v.url, referer: 'https://www.instagram.com/' });
        }
        if (item && item.caption) title = item.caption.text;
      } catch (e) {
        tried.push('api:err');
      }
    }
  }

  if (rawItems.length) {
    const items = await verifiedItems(rawItems, null);
    if (items.length) {
      return { site: 'instagram', title: title || 'فيديو إنستجرام', thumb, items };
    }
  }
  throw new Error('instagram_needs_login(' + tried.join(',') + ')');
}

/* ------------------------------ YouTube ------------------------------- */

async function extractYouTube(pageUrl) {
  const idm = pageUrl.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
  if (!idm) throw new Error('yt_no_id');
  const videoId = idm[1];
  const clients = [
    { name: 'ANDROID', version: '19.09.37', key: 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w', extra: { androidSdkVersion: 30 } },
    { name: 'IOS', version: '19.09.3', key: 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc', extra: { deviceModel: 'iPhone14,3' } },
    { name: 'WEB', version: '2.20240726.00.00', key: 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8', extra: {} },
  ];
  for (const c of clients) {
    try {
      const body = JSON.stringify({
        context: { client: { clientName: c.name, clientVersion: c.version, hl: 'en', gl: 'US', ...c.extra } },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      });
      const res = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${c.key}&prettyPrint=false`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': UA_ANDROID },
        body,
      });
      if (!res.ok) continue;
      const data = await res.json();
      const status = data.playabilityStatus && data.playabilityStatus.status;
      if (status && status !== 'OK') continue;
      const muxed = (data.streamingData && data.streamingData.formats) || [];
      const adaptive = (data.streamingData && data.streamingData.adaptiveFormats) || [];
      const pool = muxed.concat(adaptive).filter((f) => f.url && /mp4/.test(f.mimeType || ''));
      if (!pool.length) continue;
      pool.sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0));
      const best = pool[0];
      const items = await verifiedItems(
        [{ label: best.height ? best.height + 'p' : 'HD', ext: 'mp4', quality: 'hd', url: best.url, referer: 'https://www.youtube.com/' }],
        null
      );
      if (!items.length) continue;
      return {
        site: 'youtube',
        title: (data.videoDetails && data.videoDetails.title) || 'فيديو يوتيوب',
        thumb:
          (data.videoDetails && data.videoDetails.thumbnail && data.videoDetails.thumbnail.thumbnails.slice(-1)[0].url) || null,
        items,
        note: 'youtube_best_effort',
      };
    } catch (e) {
      /* next client */
    }
  }
  throw new Error('youtube_blocked');
}

/* ------------------------------ generic ------------------------------- */

async function extractGeneric(pageUrl) {
  const page = await fetchText(pageUrl, { ua: UA_ANDROID });
  if (page.status >= 400) throw new Error('page_' + page.status);
  const html = page.body;
  const cands = [];
  for (const p of [
    /property="og:video:secure_url"\s+content="([^"]+)"/,
    /property="og:video:url"\s+content="([^"]+)"/,
    /property="og:video"\s+content="([^"]+)"/,
    /"contentUrl":"([^"]+\.mp4[^"]*)"/,
    /<video[^>]+src="([^"]+)"/,
    /<source[^>]+src="([^"]+\.mp4[^"]*)"/,
  ]) {
    const m = html.match(p);
    if (m && m[1]) cands.push(unescapeSlashes(m[1]));
  }
  const uniq = [...new Set(cands)].filter((u) => /^https?:/.test(u) && !/\/embed\//.test(u) && !/youtube\.com/.test(u));
  if (!uniq.length) throw new Error('no_media_found');
  const items = await verifiedItems(
    uniq.slice(0, 3).map((u) => ({ label: 'فيديو', ext: 'mp4', quality: 'hd', url: u, referer: pageUrl })),
    null
  );
  if (!items.length) throw new Error('no_media_found');
  return { site: 'direct', title: titleFrom(html) || 'فيديو', thumb: thumbFrom(html), items };
}

/* ------------------------------- router ------------------------------- */

function detectSite(url) {
  const u = String(url).toLowerCase();
  if (/(^|[/.])(tiktok\.com|vt\.tiktok\.com|vm\.tiktok\.com)\//.test(u)) return 'tiktok';
  if (/(^|[/.])(twitter\.com|x\.com)\//.test(u)) return 'x';
  if (/(^|[/.])(facebook\.com|fb\.watch|fb\.me)\//.test(u)) return 'facebook';
  if (/(^|[/.])instagram\.com\//.test(u)) return 'instagram';
  if (/(^|[/.])(youtube\.com|youtu\.be)\//.test(u)) return 'youtube';
  return 'generic';
}

function isDirectMedia(url) {
  return /\.(mp4|m4v|webm|mov|mp3|m4a)(\?|$)/i.test(url);
}

async function resolveUrl(rawUrl) {
  let url = String(rawUrl || '').trim();
  if (!url) throw new Error('empty_url');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const site = detectSite(url);

  if (isDirectMedia(url)) {
    const v = await verifyMedia(url, '', '', UA_ANDROID);
    if (!v.ok) throw new Error('direct_unreachable');
    return {
      ok: true,
      site: 'direct',
      title: decodeURIComponent((url.split('/').pop() || '').split('?')[0]) || 'فيديو',
      thumb: null,
      items: [
        {
          label: 'الأصلي',
          ext: 'mp4',
          quality: 'hd',
          size: v.size,
          url: v.finalUrl || url,
          referer: '',
        },
      ],
    };
  }

  const map = {
    tiktok: extractTikTok,
    x: extractX,
    facebook: extractFacebook,
    instagram: extractInstagram,
    youtube: extractYouTube,
    generic: extractGeneric,
  };
  const fn = map[site] || extractGeneric;
  try {
    const r = await fn(url);
    return { ok: true, ...r };
  } catch (e) {
    if (site !== 'generic') {
      try {
        const g = await extractGeneric(url);
        return { ok: true, ...g, note: site + '_fallback' };
      } catch (e2) {
        /* keep the original error */
      }
    }
    return { ok: false, site, error: String((e && e.message) || e) };
  }
}

async function proxyStream(request, url, referer, cookie, extraHeaders) {
  const range = request.headers.get('range');
  const headers = { 'user-agent': UA_ANDROID, accept: '*/*', 'accept-language': 'en-US,en;q=0.9' };
  if (referer) headers.referer = referer;
  if (cookie) headers.cookie = cookie;
  if (range) headers.range = range;
  const upstream = await fetch(url, { headers, redirect: 'follow' });
  const out = new Headers();
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const v = upstream.headers.get(k);
    if (v) out.set(k, v);
  }
  if (!out.get('content-type')) out.set('content-type', 'video/mp4');
  if (extraHeaders) for (const k of Object.keys(extraHeaders)) out.set(k, extraHeaders[k]);
  out.set('access-control-allow-origin', '*');
  out.set('cache-control', 'no-store');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

/** Short-lived resolve cache: a repeat download of the same link skips extraction. */
const RESOLVE_TTL = 600;

function cacheKey(url) {
  return new Request('https://vidsave.cache/resolve?u=' + encodeURIComponent(url), { method: 'GET' });
}

async function cachedResolve(url) {
  try {
    const cache = caches.default;
    const hit = await cache.match(cacheKey(url));
    if (hit) {
      const body = await hit.json();
      if (body && body.ok) return body;
    }
  } catch (e) {
    /* cache is best effort */
  }
  const result = await resolveUrl(url);
  if (result && result.ok) {
    try {
      const cache = caches.default;
      const res = new Response(JSON.stringify(result), {
        headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=' + RESOLVE_TTL },
      });
      await cache.put(cacheKey(url), res);
    } catch (e) {
      /* ignore */
    }
  }
  return result;
}

function fileNameFor(site, title, ext) {
  let base = String(title || '')
    .replace(/[\\/:*?"<>|\n\r\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (base.length > 48) base = base.slice(0, 48).trim();
  if (!base) base = site + '-' + Date.now();
  return base + '.' + (ext || 'mp4');
}

export default {
  _test: { resolveUrl, detectSite, xSyndicationToken },
  async fetch(request) {
    const u = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (u.pathname === '/health') return json({ ok: true, ts: Date.now(), v: 2 });
    if (u.pathname === '/resolve') {
      const target = u.searchParams.get('url');
      if (!target) return json({ ok: false, error: 'missing_url' }, 400);
      try {
        return json(await resolveUrl(target));
      } catch (e) {
        return json({ ok: false, error: String((e && e.message) || e) }, 500);
      }
    }
    if (u.pathname === '/proxy') {
      const target = u.searchParams.get('u');
      if (!target) return json({ ok: false, error: 'missing_u' }, 400);
      try {
        return await proxyStream(request, target, u.searchParams.get('r') || '', u.searchParams.get('k') || '');
      } catch (e) {
        return json({ ok: false, error: String((e && e.message) || e) }, 502);
      }
    }

    // One-request download: resolve the page link and stream the best file straight back.
    if (u.pathname === '/go') {
      const link = u.searchParams.get('url');
      if (!link) return json({ ok: false, error: 'missing_url' }, 400);
      const r = await cachedResolve(link);
      if (!r || !r.ok || !r.items || !r.items.length) {
        return json({ ok: false, error: (r && r.error) || 'no_media', site: (r && r.site) || '' }, 404);
      }
      const it = r.items[0];
      const name = fileNameFor(r.site || 'video', r.title, it.ext || 'mp4');
      try {
        return await proxyStream(request, it.url, it.referer || '', it.cookie || '', {
          'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
          'x-media-url': it.url,
          'x-media-referer': it.referer || '',
          'x-media-name': encodeURIComponent(name),
          'x-items': String(r.items.length),
        });
      } catch (e) {
        return json({ ok: false, error: 'stream_failed' }, 502);
      }
    }

    // Warm-up ping: lets the app pay the cold start before the first tap.
    if (u.pathname === '/ping') return new Response('pong', { headers: { 'content-type': 'text/plain', ...CORS } });
    return json({ ok: true, service: 'vidsave', routes: ['/resolve', '/proxy', '/health'] });
  },
};
