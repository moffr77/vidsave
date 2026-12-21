package com.moffr77.vidsave;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Streams one URL into an output, resuming with HTTP Range when the connection
 * drops. Plain Java on purpose: the resume logic is exercised on a JVM against a
 * local server that drops mid-stream, so a flaky mobile network cannot silently
 * restart a 16 MB video from zero.
 */
final class Fetcher {

    interface Output {
        /** Opens the destination; offset > 0 means "append from here", 0 means "start fresh". */
        OutputStream open(long offset) throws IOException;
    }

    interface Progress {
        /** @return false to stop the download */
        boolean onBytes(long done, long total);
    }

    interface Head {
        /** Called once, with the first response, before any byte is written. */
        void onResponse(int code, String contentType, long length, Map<String, String> headers);
    }

    static final int MAX_RESUMES = 3;
    static final int CONNECT_TIMEOUT_MS = 15000;
    static final int READ_TIMEOUT_MS = 20000;

    private Fetcher() {
    }

    static long fetch(String url, String ua, String referer, String cookie,
                      Head head, Output output, Progress progress) throws IOException {
        long done = 0;
        long total = 0;
        int resumes = 0;
        boolean first = true;

        while (true) {
            HttpURLConnection c = open(url, ua, referer, cookie);
            boolean keepGoing = false;
            try {
                if (done > 0) c.setRequestProperty("Range", "bytes=" + done + "-");
                int code = c.getResponseCode();
                if (code == 416 && done > 0) return done; // already have the whole thing
                if (code >= 400) throw new IOException("HTTP " + code);
                if (done > 0 && code == 200) done = 0; // the server ignored the range

                long length = c.getContentLength();
                if (length > 0) total = done + length;
                if (first) {
                    first = false;
                    if (head != null) head.onResponse(code, c.getContentType(), length, headers(c));
                }

                OutputStream out = output.open(done);
                InputStream in = c.getInputStream();
                try {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        if (progress != null && !progress.onBytes(done, total)) {
                            throw new IOException("cancelled");
                        }
                    }
                    out.flush();
                    // A connection that closes early looks like a normal end of stream:
                    // without this the gallery would keep a truncated video as if it
                    // were complete.
                    if (total > 0 && done < total) throw new IOException("short read");
                } catch (IOException drop) {
                    if ("cancelled".equals(drop.getMessage())) throw drop;
                    if (resumes >= MAX_RESUMES) throw drop;
                    resumes++;
                    keepGoing = true;
                    pause(400L * resumes);
                } finally {
                    closeQuietly(in);
                    closeQuietly(out);
                }
                if (!keepGoing) return done;
            } finally {
                c.disconnect();
            }
        }
    }

    private static HttpURLConnection open(String url, String ua, String referer, String cookie)
            throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(CONNECT_TIMEOUT_MS);
        c.setReadTimeout(READ_TIMEOUT_MS);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", ua == null ? Net.UA_ANDROID : ua);
        c.setRequestProperty("Accept", "*/*");
        c.setRequestProperty("Accept-Language", "en-US,en;q=0.9,ar;q=0.8");
        c.setRequestProperty("Accept-Encoding", "identity");
        if (referer != null && referer.length() > 0) c.setRequestProperty("Referer", referer);
        if (cookie != null && cookie.length() > 0) c.setRequestProperty("Cookie", cookie);
        return c;
    }

    private static Map<String, String> headers(HttpURLConnection c) {
        Map<String, String> out = new HashMap<>();
        for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
            String k = e.getKey();
            if (k == null || e.getValue() == null || e.getValue().isEmpty()) continue;
            out.put(k.toLowerCase(), e.getValue().get(0));
        }
        return out;
    }

    private static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }

    private static void closeQuietly(java.io.Closeable c) {
        try {
            if (c != null) c.close();
        } catch (Exception ignored) {
        }
    }
}
