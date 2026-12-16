package com.moffr77.vidsave;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

/** Bridge between the Arabic web UI (assets/www) and the native downloader. */
public class Bridge {

    private final MainActivity activity;
    private final WebView web;
    private final SharedPreferences prefs;

    Bridge(MainActivity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        this.prefs = activity.getSharedPreferences("vidsave", Context.MODE_PRIVATE);
    }

    private void js(final String code) {
        activity.runOnUiThread(new Runnable() {
            public void run() {
                if (Build.VERSION.SDK_INT >= 19) web.evaluateJavascript(code, null);
                else web.loadUrl("javascript:" + code);
            }
        });
    }

    private static String q(String s) {
        return JSONObject.quote(s == null ? "" : s);
    }

    /* ------------------------------ resolve ---------------------------- */

    @JavascriptInterface
    public void resolve(final String url) {
        new Thread(new Runnable() {
            public void run() {
                final String result = Resolver.resolve(url);
                js("window.onResolved(" + q(result) + "," + q(url) + ")");
            }
        }, "resolve").start();
    }

    /* ----------------------------- download ---------------------------- */

    @JavascriptInterface
    public String download(String itemJson) {
        try {
            JSONObject o = new JSONObject(itemJson);
            Intent i = new Intent(activity, DownloadService.class);
            i.putExtra("id", "j" + System.currentTimeMillis());
            i.putExtra("url", o.optString("url"));
            i.putExtra("referer", o.optString("referer"));
            i.putExtra("cookie", o.optString("cookie"));
            i.putExtra("title", o.optString("title"));
            i.putExtra("mime", o.optString("mime", "video/mp4"));
            i.putExtra("ext", o.optString("ext", "mp4"));
            if (Build.VERSION.SDK_INT >= 26) activity.startForegroundService(i);
            else activity.startService(i);
            return o.optString("id", "");
        } catch (Exception e) {
            return "";
        }
    }

    @JavascriptInterface
    public void cancel(String id) {
        Intent i = new Intent(activity, DownloadService.class);
        i.putExtra("action", "cancel");
        i.putExtra("id", id);
        activity.startService(i);
    }

    /* ------------------------------ history ---------------------------- */

    @JavascriptInterface
    public String history() {
        return prefs.getString("history", "[]");
    }

    @JavascriptInterface
    public void addHistory(String json) {
        try {
            JSONArray old = new JSONArray(prefs.getString("history", "[]"));
            JSONArray out = new JSONArray();
            JSONObject fresh = new JSONObject(json);
            out.put(fresh);
            for (int i = 0; i < old.length() && i < 60; i++) {
                JSONObject it = old.optJSONObject(i);
                if (it == null) continue;
                if (it.optString("uri").equals(fresh.optString("uri"))) continue;
                out.put(it);
            }
            prefs.edit().putString("history", out.toString()).apply();
            js("window.onHistory(" + q(out.toString()) + ")");
        } catch (Exception ignored) {
        }
    }

    @JavascriptInterface
    public void removeHistory(String uri) {
        try {
            JSONArray old = new JSONArray(prefs.getString("history", "[]"));
            JSONArray out = new JSONArray();
            for (int i = 0; i < old.length(); i++) {
                JSONObject it = old.optJSONObject(i);
                if (it == null) continue;
                if (it.optString("uri").equals(uri)) continue;
                out.put(it);
            }
            prefs.edit().putString("history", out.toString()).apply();
            js("window.onHistory(" + q(out.toString()) + ")");
        } catch (Exception ignored) {
        }
    }

    @JavascriptInterface
    public void clearHistory() {
        prefs.edit().putString("history", "[]").apply();
        js("window.onHistory('[]')");
    }

    /* --------------------------- open / share -------------------------- */

    @JavascriptInterface
    public void openUri(String uri, String mime) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(Uri.parse(uri), mime == null || mime.length() == 0 ? "video/*" : mime);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
        } catch (Exception e) {
            toast("مفيش تطبيق يفتح الملف ده");
        }
    }

    @JavascriptInterface
    public void shareUri(String uri, String mime) {
        try {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType(mime == null || mime.length() == 0 ? "video/*" : mime);
            i.putExtra(Intent.EXTRA_STREAM, Uri.parse(uri));
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(Intent.createChooser(i, "مشاركة الفيديو"));
        } catch (Exception e) {
            toast("مش قادر يشارك الملف");
        }
    }

    /* ------------------------------ browser ---------------------------- */

    /** Silent capture path: load the page on the phone and grab its media request. */
    @JavascriptInterface
    public void sniff(String link) {
        activity.sniff(link);
    }

    void onSniffFailed(String link) {
        js("window.onSniffFailed(" + q(link) + ")");
    }

    void onSniffed(String url, String page) {
        js("window.onSniffed(" + q(url) + "," + q(page) + ")");
    }

    @JavascriptInterface
    public void openBrowser(String url) {
        activity.openBrowser(url);
    }

    @JavascriptInterface
    public void closeBrowser() {
        activity.closeBrowser();
    }

    @JavascriptInterface
    public void browserBack() {
        activity.browserBack();
    }

    /* ----------------------------- settings ---------------------------- */

    @JavascriptInterface
    public String getSettings() {
        return prefs.getString("settings", "{\"theme\":\"dark\"}");
    }

    @JavascriptInterface
    public void setSettings(String json) {
        prefs.edit().putString("settings", json).apply();
    }

    @JavascriptInterface
    public String appInfo() {
        String info = "";
        try {
            info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName;
        } catch (Exception ignored) {
        }
        try {
            JSONObject o = new JSONObject();
            o.put("version", info);
            o.put("package", activity.getPackageName());
            o.put("worker", Resolver.WORKER);
            o.put("folder", DownloadService.FOLDER);
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public String getClipboard() {
        try {
            android.content.ClipboardManager cm =
                    (android.content.ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null || cm.getPrimaryClip() == null) return "";
            CharSequence t = cm.getPrimaryClip().getItemAt(0).coerceToText(activity);
            return t == null ? "" : t.toString();
        } catch (Exception e) {
            return "";
        }
    }

    @JavascriptInterface
    public void toast(String msg) {
        final String m = msg;
        activity.runOnUiThread(new Runnable() {
            public void run() {
                Toast.makeText(activity, m, Toast.LENGTH_SHORT).show();
            }
        });
    }

    /* ------------------------- shared text intake ---------------------- */

    void deliverShared(final String text) {
        js("window.onSharedLink(" + q(text) + ")");
    }

    void deliverDownloadEvent(String json) {
        js("window.onDownload(" + q(json) + ")");
    }

    void deliverSniffed(String url, String pageUrl) {
        js("window.onSniffed(" + q(url) + "," + q(pageUrl) + ")");
    }
}
