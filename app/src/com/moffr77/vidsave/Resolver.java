package com.moffr77.vidsave;

import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * On-device fallback resolver. Used when the Cloudflare worker is unreachable,
 * and for Instagram pages the phone can open but a server cannot.
 */
final class Resolver {

    private Resolver() {}

    static final String WORKER = "https://vidsave.moffr77.workers.dev";

    static String detectSite(String url) {
        String u = url.toLowerCase();
        if (u.matches(".*(^|[/.])(tiktok\\.com|vt\\.tiktok\\.com|vm\\.tiktok\\.com)/.*")) return "tiktok";
        if (u.contains("twitter.com/") || u.contains("x.com/")) return "x";
        if (u.contains("facebook.com/") || u.contains("fb.watch/") || u.contains("fb.me/")) return "facebook";
        if (u.contains("instagram.com/")) return "instagram";
        if (u.contains("youtube.com/") || u.contains("youtu.be/")) return "youtube";
        return "generic";
    }

    /** Resolve through the worker first, then on device. Returns the JSON string handed to the UI. */
    static String resolve(String rawUrl) {
        String url = rawUrl == null ? "" : rawUrl.trim();
        if (url.length() == 0) return err("empty", "اكتب لينك الأول");
        if (!url.startsWith("http://") && !url.startsWith("https://")) url = "https://" + url;
        if (!url.matches("^https?://[^\\s/]+\\.[^\\s/]+.*$")) {
            return err("invalid", "اللينك مش صحيح، الصق لينك كامل");
        }

        String viaWorker = tryWorker(url);
        if (viaWorker != null) return viaWorker;

        try {
            return resolveOnDevice(url);
        } catch (Exception e) {
            return err(detectSite(url), msgOf(e));
        }
    }

    private static String tryWorker(String url) {
        try {
            Net.Resp r = Net.fetch(WORKER + "/resolve?url=" + Net.enc(url), Net.UA_ANDROID, null, null, 20000);
            if (r.status != 200 || r.body == null || r.body.length() < 5) return null;
            JSONObject o = new JSONObject(r.body);
            if (!o.optBoolean("ok", false)) return null;
            JSONArray items = o.optJSONArray("items");
            if (items == null || items.length() == 0) return null;
            return o.toString();
        } catch (Exception e) {
            return null;
        }
    }

    static String resolveOnDevice(String url) throws Exception {
        String site = detectSite(url);
        if (site.equals("tiktok")) return tiktok(url);
        if (site.equals("x")) return x(url);
        if (site.equals("facebook")) return facebook(url);
        if (site.equals("instagram")) return instagram(url);
        if (site.equals("youtube")) return err("youtube", "يوتيوب مش مدعوم في النسخة دي");
        return generic(url);
    }

    /* ----------------------------- helpers ----------------------------- */

    private static JSONObject item(String label, String ext, String quality, long size, String url, String referer, String cookie) {
        JSONObject it = new JSONObject();
        try {
            it.put("label", label);
            it.put("ext", ext);
            it.put("quality", quality);
            it.put("size", size);
            it.put("url", url);
            it.put("referer", referer == null ? "" : referer);
            if (cookie != null && cookie.length() > 0) it.put("cookie", cookie);
        } catch (Exception ignored) {
        }
        return it;
    }

    private static String ok(String site, String title, String thumb, List<JSONObject> items) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("site", site);
            o.put("title", title == null ? "" : title);
            o.put("thumb", thumb == null ? "" : thumb);
            JSONArray arr = new JSONArray();
            for (JSONObject it : items) arr.put(it);
            o.put("items", arr);
            return o.toString();
        } catch (Exception e) {
            return err(site, msgOf(e));
        }
    }

    static String err(String site, String message) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("site", site == null ? "" : site);
            o.put("error", message == null ? "فشل التحليل" : message);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"error\":\"فشل التحليل\"}";
        }
    }

    private static String msgOf(Exception e) {
        String m = e.getMessage();
        return m == null ? e.getClass().getSimpleName() : m;
    }

    private static String unescape(String s) {
        if (s == null) return null;
        return s.replace("\\u0025", "%").replace("\\u0026", "&").replace("\\u003d", "=")
                .replace("\\u002F", "/").replace("\\/", "/").replace("&amp;", "&");
    }

    private static String first(String text, String... patterns) {
        for (String p : patterns) {
            Matcher m = Pattern.compile(p, Pattern.DOTALL).matcher(text);
            if (m.find() && m.group(1) != null) return unescape(m.group(1));
        }
        return null;
    }

    private static String titleOf(String html) {
        String t = first(html,
                "property=\"og:title\"\\s+content=\"([^\"]{1,200})\"",
                "<title>([^<]{1,200})</title>");
        return t == null ? "" : t.replace("&amp;", "&");
    }

    private static String thumbOf(String html) {
        String t = first(html, "property=\"og:image\"\\s+content=\"([^\"]+)\"");
        return t == null ? "" : t;
    }

    /* ------------------------------ TikTok ----------------------------- */

    private static String tiktok(String url) throws Exception {
        Net.Resp r = Net.fetch(url, Net.UA_ANDROID, null, null, 20000);
        if (r.status >= 400) throw new Exception("tiktok_page_" + r.status);
        if (!r.url.matches("(?s).*/video/\\d+.*") && !r.url.matches("(?s).*/photo/\\d+.*")) {
            throw new Exception("tiktok_short_link_dead");
        }
        String cookie = r.cookie;
        List<JSONObject> items = new ArrayList<JSONObject>();
        String title = "";
        String thumb = "";
        Matcher m = Pattern.compile("<script id=\"__UNIVERSAL_DATA_FOR_REHYDRATION__\"[^>]*>(.*?)</script>", Pattern.DOTALL).matcher(r.body);
        if (m.find()) {
            try {
                JSONObject data = new JSONObject(m.group(1));
                JSONObject scope = data.optJSONObject("__DEFAULT_SCOPE__");
                if (scope != null) {
                    java.util.Iterator<String> keys = scope.keys();
                    while (keys.hasNext()) {
                        JSONObject node = scope.optJSONObject(keys.next());
                        JSONObject info = node == null ? null : node.optJSONObject("itemInfo");
                        JSONObject it = info == null ? null : info.optJSONObject("itemStruct");
                        JSONObject v = it == null ? null : it.optJSONObject("video");
                        if (v == null) continue;
                        title = it.optString("desc", "");
                        thumb = v.optString("cover", v.optString("originCover", ""));
                        String play = v.optString("playAddr", "");
                        if (play.length() > 0) items.add(item("أعلى جودة", "mp4", "hd", 0, play, "https://www.tiktok.com/", cookie));
                        String dl = v.optString("downloadAddr", "");
                        if (dl.length() > 0) items.add(item("بدون علامة مائية", "mp4", "hd", 0, dl, "https://www.tiktok.com/", cookie));
                        break;
                    }
                }
            } catch (Exception ignored) {
            }
        }
        if (items.isEmpty()) {
            String play = first(r.body, "\"playAddr\":\"([^\"]+)\"");
            String dl = first(r.body, "\"downloadAddr\":\"([^\"]+)\"");
            if (play != null) items.add(item("أعلى جودة", "mp4", "hd", 0, play, "https://www.tiktok.com/", cookie));
            if (dl != null) items.add(item("بدون علامة مائية", "mp4", "hd", 0, dl, "https://www.tiktok.com/", cookie));
        }
        if (items.isEmpty()) throw new Exception("tiktok_no_media");
        return ok("tiktok", title.length() > 0 ? title : titleOf(r.body), thumb, items);
    }

    /* -------------------------------- X -------------------------------- */

    static String syndicationToken(String id) {
        double n = (Double.parseDouble(id) / 1e15) * Math.PI;
        String digits = "0123456789abcdefghijklmnopqrstuvwxyz";
        long ip = (long) n;
        double frac = n - ip;
        StringBuilder sb = new StringBuilder();
        if (ip == 0) sb.append('0');
        while (ip > 0) {
            sb.insert(0, digits.charAt((int) (ip % 36)));
            ip /= 36;
        }
        sb.append('.');
        for (int i = 0; i < 14; i++) {
            frac *= 36;
            int d = (int) frac;
            sb.append(digits.charAt(d));
            frac -= d;
        }
        return sb.toString().replace("0", "").replace(".", "");
    }

    private static String x(String url) throws Exception {
        Matcher idm = Pattern.compile("/status(?:es)?/(\\d+)").matcher(url);
        if (!idm.find()) throw new Exception("x_no_id");
        String id = idm.group(1);
        String api = "https://cdn.syndication.twimg.com/tweet-result?id=" + id + "&token=" + syndicationToken(id) + "&lang=en";
        Net.Resp r = Net.fetch(api, Net.UA_GOOGLEBOT, null, null, 20000);
        if (r.status >= 400) throw new Exception("x_api_" + r.status);
        JSONObject d = new JSONObject(r.body);
        List<JSONObject> items = new ArrayList<JSONObject>();
        collectX(d, items);
        JSONObject quoted = d.optJSONObject("quoted_tweet");
        if (quoted != null) collectX(quoted, items);
        if (items.isEmpty()) throw new Exception("x_no_media");
        String thumb = "";
        JSONArray md = d.optJSONArray("mediaDetails");
        if (md != null && md.length() > 0) thumb = md.optJSONObject(0).optString("media_url_https", "");
        return ok("x", d.optString("text", "فيديو إكس"), thumb, items);
    }

    private static void collectX(JSONObject tweet, List<JSONObject> items) {
        JSONArray medias = tweet.optJSONArray("mediaDetails");
        if (medias == null) return;
        for (int i = 0; i < medias.length(); i++) {
            JSONObject media = medias.optJSONObject(i);
            if (media == null) continue;
            JSONObject info = media.optJSONObject("video_info");
            JSONArray variants = info == null ? null : info.optJSONArray("variants");
            String best = null;
            long bestRate = -1;
            String dims = "HD";
            if (variants != null) {
                for (int j = 0; j < variants.length(); j++) {
                    JSONObject v = variants.optJSONObject(j);
                    if (v == null) continue;
                    String u = v.optString("url", "");
                    String ct = v.optString("content_type", "");
                    if (u.length() == 0 || (!u.contains(".mp4") && !ct.contains("mp4"))) continue;
                    long rate = v.optLong("bitrate", 0);
                    if (rate > bestRate) {
                        bestRate = rate;
                        best = u;
                        Matcher dm = Pattern.compile("/vid/(\\d+)x(\\d+)/").matcher(u);
                        if (dm.find()) dims = dm.group(2) + "p";
                    }
                }
            }
            if (best != null) {
                items.add(item(dims, "mp4", "hd", 0, best, "https://x.com/", null));
            } else if (media.optString("media_url_https", "").length() > 0) {
                items.add(item("صورة", "jpg", "img", 0, media.optString("media_url_https"), "https://x.com/", null));
            }
        }
    }

    /* ----------------------------- Facebook ---------------------------- */

    private static String facebook(String url) throws Exception {
        java.util.List<String> urls = new java.util.ArrayList<String>();
        Matcher vidm = Pattern.compile("/(?:reel|videos?)/(\\d{6,})").matcher(url);
        if (!vidm.find()) vidm = Pattern.compile("[?&]v=(\\d{6,})").matcher(url);
        if (vidm.find()) urls.add("https://www.facebook.com/watch/?v=" + vidm.group(1));
        urls.add(url);
        String[] uas = new String[]{Net.UA_DESKTOP, Net.UA_CRAWLER, Net.UA_ANDROID};
        String title = "";
        String thumb = "";
        for (String target : urls) {
            for (String ua : uas) {
                Net.Resp r = Net.fetch(target, ua, null, null, 20000);
                if (r.status >= 400) continue;
                if (title.length() == 0) title = titleOf(r.body);
                if (thumb.length() == 0) thumb = thumbOf(r.body);
                List<JSONObject> items = new ArrayList<JSONObject>();
                addFb(items, "HD", first(r.body, "\"browser_native_hd_url\":\"([^\"]+)\"", "\"playable_url_quality_hd\":\"([^\"]+)\"", "\"hd_src(?:_no_ratelimit)?\":\"([^\"]+)\""));
                addFb(items, "SD", first(r.body, "\"browser_native_sd_url\":\"([^\"]+)\"", "\"playable_url\":\"([^\"]+)\"", "\"sd_src(?:_no_ratelimit)?\":\"([^\"]+)\""));
                addFb(items, "فيديو", first(r.body, "property=\"og:video:url\"\\s+content=\"([^\"]+)\"", "property=\"og:video\"\\s+content=\"([^\"]+)\""));
                if (!items.isEmpty()) return ok("facebook", title, thumb, items);
            }
        }
        throw new Exception("facebook_no_media");
    }

    private static void addFb(List<JSONObject> items, String label, String url) {
        if (url == null || url.length() < 10) return;
        if (url.contains("lookaside.fbsbx.com")) return;
        for (JSONObject it : items) {
            if (url.equals(it.optString("url", ""))) return;
        }
        items.add(item(label, "mp4", label.equals("SD") ? "sd" : "hd", 0, url, "https://www.facebook.com/", null));
    }

    /* ---------------------------- Instagram ---------------------------- */

    private static final String IG_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

    static String shortcodeToMediaId(String code) {
        java.math.BigInteger n = java.math.BigInteger.ZERO;
        for (int i = 0; i < code.length(); i++) {
            int idx = IG_ALPHABET.indexOf(code.charAt(i));
            if (idx < 0) return null;
            n = n.multiply(java.math.BigInteger.valueOf(64)).add(java.math.BigInteger.valueOf(idx));
        }
        return n.toString();
    }

    private static String instagram(String url) throws Exception {
        Matcher cm = Pattern.compile("instagram\\.com/(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)").matcher(url);
        if (!cm.find()) throw new Exception("ig_no_code");
        String code = cm.group(1);
        List<JSONObject> items = new ArrayList<JSONObject>();
        String title = "";
        String thumb = "";

        String[] pages = new String[]{
                "https://www.instagram.com/reel/" + code + "/",
                "https://www.instagram.com/p/" + code + "/embed/captioned/"
        };
        String[] uas = new String[]{Net.UA_ANDROID, Net.UA_CRAWLER};
        for (int i = 0; i < pages.length && items.isEmpty(); i++) {
            try {
                Net.Resp r = Net.fetch(pages[i], uas[i], null, null, 20000);
                if (r.status >= 400) continue;
                if (title.length() == 0) title = titleOf(r.body);
                if (thumb.length() == 0) thumb = thumbOf(r.body);
                String v = first(r.body, "property=\"og:video\"\\s+content=\"([^\"]+)\"", "\"video_url\":\"([^\"]+)\"", "\"contentUrl\":\"([^\"]+)\"");
                if (v != null) items.add(item("HD", "mp4", "hd", 0, v, "https://www.instagram.com/", null));
            } catch (Exception ignored) {
            }
        }
        if (items.isEmpty()) {
            String mid = shortcodeToMediaId(code);
            if (mid != null) {
                try {
                    Net.Resp r = Net.fetch("https://i.instagram.com/api/v1/media/" + mid + "/info/",
                            "Instagram 219.0.0.12.117 Android (33/13; 420dpi; 1080x2400; samsung; SM-A536B; a53x; qcom; en_US; 346139083)",
                            "https://www.instagram.com/", null, 20000);
                    JSONObject d = new JSONObject(r.body);
                    JSONArray arr = d.optJSONArray("items");
                    JSONObject first = arr == null ? null : arr.optJSONObject(0);
                    JSONArray versions = first == null ? null : first.optJSONArray("video_versions");
                    if (versions != null) {
                        for (int i = 0; i < versions.length(); i++) {
                            JSONObject v = versions.optJSONObject(i);
                            if (v == null) continue;
                            items.add(item(v.optInt("width", 0) + "px", "mp4", "hd", 0, v.optString("url", ""), "https://www.instagram.com/", null));
                        }
                    }
                } catch (Exception ignored) {
                }
            }
        }
        if (items.isEmpty()) throw new Exception("instagram_needs_login");
        return ok("instagram", title, thumb, items);
    }

    /* ----------------------------- generic ----------------------------- */

    private static String generic(String url) throws Exception {
        Net.Resp r = Net.fetch(url, Net.UA_ANDROID, null, null, 20000);
        if (r.status >= 400) throw new Exception("page_" + r.status);
        Set<String> cands = new LinkedHashSet<String>();
        String[] pats = new String[]{
                "property=\"og:video:secure_url\"\\s+content=\"([^\"]+)\"",
                "property=\"og:video:url\"\\s+content=\"([^\"]+)\"",
                "property=\"og:video\"\\s+content=\"([^\"]+)\"",
                "\"contentUrl\":\"([^\"]+\\.mp4[^\"]*)\"",
                "<video[^>]+src=\"([^\"]+)\"",
                "<source[^>]+src=\"([^\"]+\\.mp4[^\"]*)\""
        };
        for (String p : pats) {
            String v = first(r.body, p);
            if (v != null && v.startsWith("http") && !v.contains("/embed/") && !v.contains("youtube.com")) cands.add(v);
        }
        if (cands.isEmpty()) {
            if (url.matches("(?i).*\\.(mp4|m4v|webm|mov|mp3|m4a)(\\?.*)?$")) {
                List<JSONObject> items = new ArrayList<JSONObject>();
                items.add(item("الأصلي", "mp4", "hd", 0, url, "", null));
                return ok("direct", url.substring(url.lastIndexOf('/') + 1), "", items);
            }
            throw new Exception("no_media_found");
        }
        List<JSONObject> items = new ArrayList<JSONObject>();
        for (String u : cands) {
            items.add(item("فيديو", "mp4", "hd", 0, u, url, null));
            if (items.size() >= 3) break;
        }
        return ok("direct", titleOf(r.body), thumbOf(r.body), items);
    }
}
