package com.moffr77.vidsave;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Small HTTP helper used by the on-device resolver and the downloader. */
final class Net {

    static final String UA_ANDROID =
            "Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
    static final String UA_DESKTOP =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    static final String UA_CRAWLER = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
    static final String UA_GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

    private Net() {}

    static class Resp {
        int status;
        String url;
        String body;
        String cookie = "";
        long length;
        String contentType;
    }

    static Resp fetch(String url, String ua, String referer, String cookie, int timeoutMs) throws IOException {
        HttpURLConnection c = open(url, ua, referer, cookie, timeoutMs);
        Resp r = new Resp();
        try {
            r.status = c.getResponseCode();
            r.url = c.getURL().toString();
            r.contentType = c.getContentType();
            r.length = c.getContentLength();
            r.cookie = joinCookies(c.getHeaderFields().get("Set-Cookie"));
            InputStream in = r.status >= 400 ? c.getErrorStream() : c.getInputStream();
            r.body = in == null ? "" : readAll(in, 4 * 1024 * 1024);
            return r;
        } finally {
            c.disconnect();
        }
    }

    static HttpURLConnection open(String url, String ua, String referer, String cookie, int timeoutMs) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(timeoutMs);
        c.setReadTimeout(timeoutMs);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", ua == null ? UA_ANDROID : ua);
        c.setRequestProperty("Accept", "*/*");
        c.setRequestProperty("Accept-Language", "en-US,en;q=0.9,ar;q=0.8");
        c.setRequestProperty("Accept-Encoding", "identity");
        if (referer != null && referer.length() > 0) c.setRequestProperty("Referer", referer);
        if (cookie != null && cookie.length() > 0) c.setRequestProperty("Cookie", cookie);
        return c;
    }

    static String joinCookies(List<String> setCookie) {
        if (setCookie == null) return "";
        StringBuilder sb = new StringBuilder();
        for (String raw : setCookie) {
            if (raw == null) continue;
            int semi = raw.indexOf(';');
            String pair = semi > 0 ? raw.substring(0, semi) : raw;
            if (pair.indexOf('=') <= 0) continue;
            if (sb.length() > 0) sb.append("; ");
            sb.append(pair.trim());
        }
        return sb.toString();
    }

    static String readAll(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        int total = 0;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            total += n;
            if (total >= max) break;
        }
        in.close();
        return out.toString("UTF-8");
    }

    interface Progress {
        /** @return false to abort the copy */
        boolean onBytes(long done, long total);
    }

    static long copy(InputStream in, OutputStream out, long expected, Progress p) throws IOException {
        byte[] buf = new byte[65536];
        long done = 0;
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            done += n;
            if (p != null && !p.onBytes(done, expected)) throw new IOException("cancelled");
        }
        out.flush();
        return done;
    }

    static String enc(String s) {
        try {
            return java.net.URLEncoder.encode(s, "UTF-8");
        } catch (Exception e) {
            return s;
        }
    }
}
