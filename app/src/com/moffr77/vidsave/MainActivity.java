package com.moffr77.vidsave;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Locale;

public class MainActivity extends Activity {

    private FrameLayout root;
    private WebView mainWeb;
    private FrameLayout browserLayer;
    private WebView browserWeb;
    private TextView browserTitle;
    private Button browserDownload;
    private Bridge bridge;

    private String sniffedUrl = "";
    private String sniffedPage = "";
    private String pendingShared = null;
    private String lastClipboard = "";

    // Silent capture lives in this holder, which is only created when a download is
    // requested. Nothing here touches the startup path.
    private static final class Capture {
        WebView web;
        android.os.Handler ui;
        Runnable timeout;
        String link = "";
        boolean active = false;
    }

    private Capture capture;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            getWindow().setStatusBarColor(Color.parseColor("#0E0F12"));
            getWindow().setNavigationBarColor(Color.parseColor("#0E0F12"));
        } catch (Throwable ignored) {
        }

        try {
            root = new FrameLayout(this);
            mainWeb = buildWebView();
            bridge = new Bridge(this, mainWeb);
            mainWeb.addJavascriptInterface(bridge, "Native");
            mainWeb.setWebViewClient(new WebViewClient());
            mainWeb.loadUrl("file:///android_asset/www/index.html");
            root.addView(mainWeb, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            setContentView(root);
        } catch (Throwable t) {
            // Even if the web UI cannot start, show something instead of dying.
            try {
                TextView fallback = new TextView(this);
                fallback.setText("فيديوهاتي");
                setContentView(fallback);
            } catch (Throwable ignored) {
            }
            return;
        }

        // The in-app browser is built on first use, never during startup.

        try {
            DownloadService.setListener(new DownloadService.Listener() {
                public void onDownloadEvent(String json) {
                    if (bridge != null) bridge.deliverDownloadEvent(json);
                }
            });
        } catch (Throwable t) {
            // Never let the download plumbing take the whole app down at startup.
        }

        try {
            askNotificationPermission();
        } catch (Throwable ignored) {
        }
        try {
            handleIntent(getIntent());
        } catch (Throwable ignored) {
        }
    }

    private WebView buildWebView() {
        WebView w = new WebView(this);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 21) {
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
        }
        CookieManager.getInstance().setAcceptCookie(true);
        w.setBackgroundColor(Color.parseColor("#0E0F12"));
        w.setWebChromeClient(new WebChromeClient());
        return w;
    }

    private void buildBrowserLayer() {
        browserLayer = new FrameLayout(this);
        browserLayer.setBackgroundColor(Color.parseColor("#0E0F12"));
        browserLayer.setVisibility(View.GONE);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#171A1F"));
        bar.setPadding(dp(8), dp(8), dp(8), dp(8));

        Button close = new Button(this);
        close.setText("إغلاق");
        close.setAllCaps(false);
        close.setTextColor(Color.parseColor("#F2E9D8"));
        close.setBackgroundColor(Color.parseColor("#2A2F38"));
        close.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                closeBrowser();
            }
        });
        bar.addView(close, new LinearLayout.LayoutParams(dp(78), dp(44)));

        browserTitle = new TextView(this);
        browserTitle.setTextColor(Color.parseColor("#9AA3AF"));
        browserTitle.setTextSize(12);
        browserTitle.setSingleLine(true);
        browserTitle.setPadding(dp(8), 0, dp(8), 0);
        bar.addView(browserTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        browserDownload = new Button(this);
        browserDownload.setText("⬇ تنزيل");
        browserDownload.setAllCaps(false);
        browserDownload.setTextColor(Color.parseColor("#1A1400"));
        browserDownload.setBackgroundColor(Color.parseColor("#E8B44A"));
        browserDownload.setVisibility(View.GONE);
        browserDownload.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                onBrowserDownloadClick();
            }
        });
        bar.addView(browserDownload, new LinearLayout.LayoutParams(dp(96), dp(44)));

        browserLayer.addView(bar, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        browserWeb = buildWebView();
        browserWeb.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                view.loadUrl(url);
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    String url = request.getUrl().toString();
                    if (looksLikeMedia(url)) {
                        sniffedUrl = url;
                        sniffedPage = request.getUrl().toString();
                        runOnUiThread(new Runnable() {
                            public void run() {
                                showSniffed();
                            }
                        });
                    }
                } catch (Exception ignored) {
                }
                return null;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                browserTitle.setText(shortUrl(url));
                view.evaluateJavascript(
                        "(function(){try{var v=document.querySelector('video');" +
                                "var s=v?(v.currentSrc||v.src||''):'';" +
                                "if(!s){var m=document.querySelector('meta[property=\"og:video\"]');if(m)s=m.content;}" +
                                "return s||'';}catch(e){return '';}})()",
                        new android.webkit.ValueCallback<String>() {
                            public void onReceiveValue(String value) {
                                if (value == null) return;
                                String clean = value.replace("\"", "").trim();
                                if (clean.startsWith("http") && looksLikeMedia(clean)) {
                                    sniffedUrl = clean;
                                    showSniffed();
                                }
                            }
                        });
            }
        });
        browserLayer.addView(browserWeb, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        root.addView(browserLayer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /* ---------------------- silent media capture ---------------------- */

    void sniff(final String link) {
        try {
            String u = link == null ? "" : link.trim();
            if (u.length() < 6) return;
            if (!u.startsWith("http")) u = "https://" + u;
            if (capture == null) capture = new Capture();
            final Capture c = capture;
            if (c.ui == null) c.ui = new android.os.Handler(android.os.Looper.getMainLooper());
            c.link = u;
            c.active = true;
            if (c.web == null) {
                c.web = buildWebView();
                WebSettings ws = c.web.getSettings();
                ws.setUserAgentString(Net.UA_ANDROID);
                c.web.setAlpha(0f);
                c.web.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, String url) {
                        try {
                            view.loadUrl(url);
                        } catch (Throwable ignored) {
                        }
                        return true;
                    }

                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                        try {
                            String url = request.getUrl().toString();
                            if (looksLikeMedia(url)) {
                                final String media = url;
                                runOnUiThread(new Runnable() {
                                    public void run() {
                                        onMediaCaptured(media);
                                    }
                                });
                            }
                        } catch (Throwable ignored) {
                        }
                        return null;
                    }

                    @Override
                    public void onPageFinished(WebView view, String url) {
                        try {
                            view.evaluateJavascript(
                                    "(function(){try{var v=document.querySelector('video');" +
                                            "var s=v?(v.currentSrc||v.src||''):'';" +
                                            "if(!s){var m=document.querySelector('meta[property=og:video]');if(m)s=m.content;}" +
                                            "return s||'';}catch(e){return '';}})()",
                                    new android.webkit.ValueCallback<String>() {
                                        public void onReceiveValue(String value) {
                                            try {
                                                if (value == null) return;
                                                String clean = value.replace("\"", "").trim();
                                                if (clean.startsWith("http") && looksLikeMedia(clean)) onMediaCaptured(clean);
                                            } catch (Throwable ignored) {
                                            }
                                        }
                                    });
                        } catch (Throwable ignored) {
                        }
                    }
                });
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(1, 1);
                lp.leftMargin = -4;
                lp.topMargin = -4;
                root.addView(c.web, lp);
            }
            if (c.timeout != null) c.ui.removeCallbacks(c.timeout);
            c.timeout = new Runnable() {
                public void run() {
                    try {
                        if (!c.active) return;
                        c.active = false;
                        bridge.onSniffFailed(c.link);
                    } catch (Throwable ignored) {
                    }
                }
            };
            c.ui.postDelayed(c.timeout, 15000);
            c.web.loadUrl(u);
        } catch (Throwable t) {
            try {
                if (capture != null) capture.active = false;
                if (bridge != null) bridge.onSniffFailed(link);
            } catch (Throwable ignored) {
            }
        }
    }

    /** The page asked for a media file: download it from the phone's own network. */
    private void onMediaCaptured(String mediaUrl) {
        try {
            Capture c = capture;
            if (c == null || !c.active) return;
            if (mediaUrl == null || mediaUrl.length() < 10) return;
            c.active = false;
            if (c.timeout != null) c.ui.removeCallbacks(c.timeout);
            String page = c.web == null ? "" : c.web.getUrl();
            String cookie = CookieManager.getInstance().getCookie("https://www.tiktok.com");
            if (cookie == null) cookie = "";
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("id", "j" + System.currentTimeMillis());
            o.put("url", mediaUrl);
            o.put("referer", page == null ? "" : page);
            o.put("cookie", cookie);
            o.put("title", "");
            o.put("mime", "video/mp4");
            o.put("ext", "mp4");
            bridge.download(o.toString());
            bridge.onSniffed(mediaUrl, page == null ? "" : page);
        } catch (Throwable ignored) {
        }
    }

    private int dp(int v) {
        return Math.round(getResources().getDisplayMetrics().density * v);
    }

    private static boolean looksLikeMedia(String url) {
        String u = url.toLowerCase(Locale.US);
        if (u.startsWith("data:")) return false;
        if (u.contains(".m3u8")) return false;
        if (u.contains(".mp4") || u.contains(".m4v") || u.contains(".webm") || u.contains(".mov")) return true;
        if (u.contains("/video/tos/") || u.contains("video.twimg.com") || u.contains(".fbcdn.net/o1/v/")) return true;
        return false;
    }

    private static String shortUrl(String url) {
        try {
            String host = url.replaceFirst("^https?://", "");
            int slash = host.indexOf('/');
            return slash > 0 ? host.substring(0, slash) : host;
        } catch (Exception e) {
            return url;
        }
    }

    private void showSniffed() {
        if (browserDownload == null) return;
        if (sniffedUrl == null || sniffedUrl.length() == 0) return;
        browserDownload.setVisibility(View.VISIBLE);
        bridge.deliverSniffed(sniffedUrl, sniffedPage);
    }

    private void onBrowserDownloadClick() {
        if (sniffedUrl == null || sniffedUrl.length() == 0) return;
        String referer = browserWeb.getUrl();
        try {
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("id", "j" + System.currentTimeMillis());
            o.put("url", sniffedUrl);
            o.put("referer", referer == null ? "" : referer);
            o.put("title", "فيديو من المتصفح");
            o.put("mime", "video/mp4");
            o.put("ext", "mp4");
            bridge.download(o.toString());
            bridge.toast("بدأ التنزيل في الخلفية");
            closeBrowser();
        } catch (Exception ignored) {
        }
    }

    /* --------------------------- browser control ----------------------- */

    void openBrowser(String url) {
        try {
            if (browserLayer == null) buildBrowserLayer();
        } catch (Throwable t) {
            return;
        }
        String u = url;
        if (!u.startsWith("http")) u = "https://" + u;
        sniffedUrl = "";
        browserDownload.setVisibility(View.GONE);
        browserLayer.setVisibility(View.VISIBLE);
        browserTitle.setText(shortUrl(u));
        browserWeb.loadUrl(u);
    }

    void closeBrowser() {
        if (browserLayer == null) return;
        browserLayer.setVisibility(View.GONE);
        if (browserWeb != null) browserWeb.loadUrl("about:blank");
        sniffedUrl = "";
        browserDownload.setVisibility(View.GONE);
    }

    void browserBack() {
        if (browserWeb == null) return;
        if (browserWeb.canGoBack()) browserWeb.goBack();
        else closeBrowser();
    }

    /** A copied link should be one tap away when the app comes to the front. */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) return;
        try {
            String text = bridge == null ? "" : bridge.getClipboard();
            if (text.length() == 0) return;
            if (text.equals(lastClipboard)) return;
            lastClipboard = text;
            bridge.deliverClipboard(text);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onBackPressed() {
        if (browserLayer != null && browserLayer.getVisibility() == View.VISIBLE) {
            browserBack();
            return;
        }
        if (mainWeb.canGoBack()) {
            mainWeb.goBack();
            return;
        }
        super.onBackPressed();
    }

    /* ------------------------------ intents ---------------------------- */

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        boolean many = Intent.ACTION_SEND_MULTIPLE.equals(action);
        if (!Intent.ACTION_SEND.equals(action) && !many) return;

        // Several videos shared at once arrive as streams; a single share is text.
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (many) {
            StringBuilder all = new StringBuilder(text == null ? "" : text);
            java.util.ArrayList<android.net.Uri> streams =
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (streams != null) {
                for (int i = 0; i < streams.size(); i++) {
                    android.net.Uri u = streams.get(i);
                    if (u == null) continue;
                    if (all.length() > 0) all.append('\n');
                    all.append(u.toString());
                }
            }
            text = all.toString();
        }
        if (text == null) return;
        String urls = extractUrls(text);
        if (urls.length() == 0) return;
        pendingShared = urls;
        mainWeb.postDelayed(new Runnable() {
            public void run() {
                if (pendingShared != null) bridge.deliverShared(pendingShared);
            }
        }, 900);
    }

    /** Every link in the shared text, one per line; wrapper sentences never reach the page. */
    private static String extractUrls(String text) {
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("https?://[^\\s]+").matcher(text);
        StringBuilder out = new StringBuilder();
        while (m.find()) {
            String url = m.group().replaceAll("[.,;:!?،؛»«)\\]}]+$", "");
            if (url.length() == 0) continue;
            if (out.length() > 0) out.append('\n');
            out.append(url);
        }
        return out.toString();
    }

    /* ---------------------------- permissions -------------------------- */

    private void askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 21);
            }
        }
        if (Build.VERSION.SDK_INT < 29) {
            if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 22);
            }
        }
    }

    @Override
    protected void onDestroy() {
        try {
            DownloadService.setListener(null);
        } catch (Throwable ignored) {
        }
        super.onDestroy();
    }
}
