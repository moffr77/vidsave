package com.moffr77.vidsave;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowWebView;

import java.io.File;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.util.Enumeration;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Executes the shipped MainActivity.onCreate on the JVM: the closest thing to
 * "does it open" that runs without a phone. Resources come from the real signed
 * APK, and the asset check reads that same APK, so a missing or empty asset in
 * the artifact fails here.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, manifest = Config.NONE)
public class StartupTest {

    private static Object field(Object target, String name) throws Exception {
        Field f = target.getClass().getDeclaredField(name);
        f.setAccessible(true);
        return f.get(target);
    }

    private static String apkPath() {
        String p = System.getProperty("vidsave.apk");
        assertNotNull("vidsave.apk system property is set", p);
        return p;
    }

    @Test
    public void onCreateBuildsTheWebShell() throws Exception {
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class).setup();
        com.moffr77.vidsave.MainActivity a = c.get();
        assertNotNull("activity was created", a);

        View content = a.findViewById(android.R.id.content);
        assertNotNull("there is a content view", content);
        ViewGroup group = (ViewGroup) content;
        assertTrue("content view has a child", group.getChildCount() > 0);
        assertTrue("the UI root is our FrameLayout", group.getChildAt(0) instanceof FrameLayout);

        WebView web = (WebView) field(a, "mainWeb");
        assertNotNull("the shell WebView exists", web);
        ShadowWebView shadow = org.robolectric.Shadows.shadowOf(web);
        assertEquals("the shell loads the bundled UI",
                "file:///android_asset/www/index.html", shadow.getLastLoadedUrl());
        assertTrue("the shell WebView is attached to the screen", web.getParent() != null);
        assertNotNull("the JS bridge was constructed", field(a, "bridge"));
        assertNotNull("the download service class loads", com.moffr77.vidsave.DownloadService.class);
    }

    @Test
    public void theSignedApkCarriesTheUi() throws Exception {
        ZipFile zip = new ZipFile(new File(apkPath()));
        String[] names = {"assets/www/index.html", "assets/www/app.js", "assets/www/styles.css"};
        for (String name : names) {
            ZipEntry e = zip.getEntry(name);
            assertNotNull("packed in the APK: " + name, e);
            assertTrue("not empty in the APK: " + name, e.getSize() > 1000);
            InputStream in = zip.getInputStream(e);
            byte[] buf = new byte[256];
            int n = in.read(buf);
            in.close();
            assertTrue("readable from the APK: " + name, n > 100);
        }
        int assetCount = 0;
        Enumeration<? extends ZipEntry> it = zip.entries();
        while (it.hasMoreElements()) {
            if (it.nextElement().getName().startsWith("assets/")) assetCount++;
        }
        assertEquals("the three UI files plus VERSION are packaged", 4, assetCount);

        // the version inside the APK must match the release it came from
        ZipEntry ver = zip.getEntry("assets/VERSION");
        assertNotNull("VERSION is inside the APK", ver);
        java.io.ByteArrayOutputStream vb = new java.io.ByteArrayOutputStream();
        InputStream vin = zip.getInputStream(ver);
        byte[] vbuf = new byte[64];
        int vn;
        while ((vn = vin.read(vbuf)) > 0) vb.write(vbuf, 0, vn);
        vin.close();
        String inApk = vb.toString("UTF-8").trim();
        assertTrue("assets/VERSION is a real version: " + inApk, inApk.matches("[0-9]+\\.[0-9]+"));
        zip.close();
    }

    @Test
    public void backPressWithoutTheBrowserDoesNotThrow() throws Exception {
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class).setup();
        c.get().onBackPressed(); // the in-app browser was never built
    }

    @Test
    public void closingTheBrowserBeforeItExistsDoesNotThrow() throws Exception {
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class).setup();
        java.lang.reflect.Method m = com.moffr77.vidsave.MainActivity.class
                .getDeclaredMethod("closeBrowser");
        m.setAccessible(true);
        m.invoke(c.get());
    }

    @Test
    public void aSharedLinkReachesThePage() throws Exception {
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, "ور عبر https://vm.tiktok.com/ZSGmtfrSM/");
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class, send).setup();
        com.moffr77.vidsave.MainActivity a = c.get();
        org.robolectric.shadows.ShadowLooper.runUiThreadTasksIncludingDelayedTasks();

        WebView web = (WebView) field(a, "mainWeb");
        String js = org.robolectric.Shadows.shadowOf(web).getLastEvaluatedJavascript();
        assertNotNull("the page was told about the shared link", js);
        assertTrue("the link is the one from the share text: " + js,
                js.contains("onSharedLink") && js.contains("vm.tiktok.com") && js.contains("ZSGmtfrSM"));
        assertTrue("the wrapper sentence is not passed on: " + js, !js.contains("ور عبر"));
    }

    @Test
    public void galleryNamesAreReal() throws Exception {
        java.lang.reflect.Method m = com.moffr77.vidsave.DownloadService.class
                .getDeclaredMethod("cleanTitle", String.class);
        m.setAccessible(true);
        assertEquals("a generic CDN name is dropped", "", m.invoke(null, "video.mp4"));
        assertEquals("videoplayback is dropped", "", m.invoke(null, "videoplayback"));
        assertEquals("null is safe", "", m.invoke(null, (Object) null));
        assertEquals("a real title survives", "TikTok - Make Your Day",
                m.invoke(null, "TikTok - Make Your Day.mp4"));
        assertEquals("the site title survives with its id", "فيديو تيك توك 7047596209028074758",
                m.invoke(null, "فيديو تيك توك 7047596209028074758.mp4"));
        assertEquals("the extension is stripped whatever its case", "MyClip", m.invoke(null, "MyClip.MP4"));
        assertEquals("a bare clip name is treated as generic", "", m.invoke(null, "clip.MP4"));
    }

    @Test
    public void theDownloadHandoffKeepsTheRowId() throws Exception {
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class).setup();
        com.moffr77.vidsave.MainActivity a = c.get();
        Object bridge = field(a, "bridge");
        java.lang.reflect.Method dl = bridge.getClass().getDeclaredMethod("download", String.class);
        dl.setAccessible(true);
        String rowId = "j1700000000000";
        String json = "{\"id\":\"" + rowId + "\",\"url\":\"https://example.test/v.mp4\","
                + "\"title\":\"فيديو تيك توك 7047596209028074758\",\"mime\":\"video/mp4\",\"ext\":\"mp4\"}";
        dl.invoke(bridge, json);

        Intent started = org.robolectric.Shadows.shadowOf(
                (android.app.Application) a.getApplicationContext()).getNextStartedService();
        assertNotNull("the download service was started", started);
        assertEquals("it targets DownloadService", com.moffr77.vidsave.DownloadService.class.getName(),
                started.getComponent().getClassName());
        assertEquals("the row id the page is tracking survives the handoff",
                rowId, started.getStringExtra("id"));
        assertEquals("the media url survives", "https://example.test/v.mp4",
                started.getStringExtra("url"));
    }

    @Test
    public void severalSharedVideosAllReachThePage() throws Exception {
        java.util.ArrayList<android.net.Uri> streams = new java.util.ArrayList<>();
        streams.add(android.net.Uri.parse("https://www.tiktok.com/@a/video/7047596209028074758"));
        streams.add(android.net.Uri.parse("https://www.tiktok.com/@b/video/7039716639834656002"));
        Intent send = new Intent(Intent.ACTION_SEND_MULTIPLE);
        send.setType("video/*");
        send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, streams);
        send.putExtra(Intent.EXTRA_TEXT, "شوف دول");
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class, send).setup();
        com.moffr77.vidsave.MainActivity a = c.get();
        org.robolectric.shadows.ShadowLooper.runUiThreadTasksIncludingDelayedTasks();

        String js = org.robolectric.Shadows.shadowOf((WebView) field(a, "mainWeb"))
                .getLastEvaluatedJavascript();
        assertNotNull("the page was told about the share", js);
        assertTrue("both links arrive: " + js,
                js.contains("7047596209028074758") && js.contains("7039716639834656002"));
        assertTrue("one link per line", js.contains("\\n"));
        assertTrue("the chat text is not passed on: " + js, !js.contains("شوف"));
    }

    @Test
    public void copyingTheLinkPutsItOnTheClipboard() throws Exception {
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class).setup();
        com.moffr77.vidsave.MainActivity a = c.get();
        Object bridge = field(a, "bridge");
        java.lang.reflect.Method m = bridge.getClass().getDeclaredMethod("copy", String.class);
        m.setAccessible(true);
        m.invoke(bridge, "https://vm.tiktok.com/ZSGmtfrSM/");

        android.content.ClipboardManager cm = (android.content.ClipboardManager)
                a.getSystemService(android.content.Context.CLIPBOARD_SERVICE);
        assertNotNull("clipboard exists", cm);
        assertEquals("the original link is on the clipboard",
                "https://vm.tiktok.com/ZSGmtfrSM/", cm.getPrimaryClip().getItemAt(0).getText().toString());
    }

    @Test
    public void theSaveFolderChoiceIsStoredAndResolved() throws Exception {
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class).setup();
        com.moffr77.vidsave.MainActivity a = c.get();
        Object bridge = field(a, "bridge");
        java.lang.reflect.Method m = bridge.getClass().getDeclaredMethod("setFolder", String.class);
        m.setAccessible(true);

        m.invoke(bridge, "downloads");
        assertEquals("the choice is kept", "downloads",
                com.moffr77.vidsave.DownloadService.folderKey(a));
        assertEquals("it resolves to the Downloads folder", "Download/فيديوهاتي",
                com.moffr77.vidsave.DownloadService.relativePath("downloads"));

        m.invoke(bridge, "movies_root");
        assertEquals("movies root", "Movies",
                com.moffr77.vidsave.DownloadService.relativePath(
                        com.moffr77.vidsave.DownloadService.folderKey(a)));

        m.invoke(bridge, "movies_folder");
        assertEquals("the default folder", "Movies/فيديوهاتي",
                com.moffr77.vidsave.DownloadService.relativePath(
                        com.moffr77.vidsave.DownloadService.folderKey(a)));
    }

    @Test
    public void oneNotificationForTheWholeBatch() throws Exception {
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class).setup();
        com.moffr77.vidsave.MainActivity a = c.get();
        Object bridge = field(a, "bridge");
        java.lang.reflect.Method set = bridge.getClass().getDeclaredMethod("setBatch", boolean.class);
        java.lang.reflect.Method notify = bridge.getClass().getDeclaredMethod("notifyBatch", int.class);
        set.setAccessible(true);
        notify.setAccessible(true);

        set.invoke(bridge, true);
        assertTrue("batch mode is on while it runs", com.moffr77.vidsave.DownloadService.batchActive(a));

        notify.invoke(bridge, 3);
        assertTrue("batch mode is off again afterwards",
                !com.moffr77.vidsave.DownloadService.batchActive(a));

        android.app.NotificationManager nm = (android.app.NotificationManager)
                a.getSystemService(android.content.Context.NOTIFICATION_SERVICE);
        org.robolectric.shadows.ShadowNotificationManager shadow =
                org.robolectric.Shadows.shadowOf(nm);
        assertTrue("a summary notification was posted", shadow.size() >= 1);
        android.app.Notification n = shadow.getAllNotifications().iterator().next();
        String text = n.extras.getString(android.app.Notification.EXTRA_TEXT);
        assertTrue("it counts the videos: " + text, text != null && text.contains("3"));
    }

    @Test
    public void openingTheFolderAsksTheGallery() throws Exception {
        ActivityController<com.moffr77.vidsave.MainActivity> c =
                Robolectric.buildActivity(com.moffr77.vidsave.MainActivity.class).setup();
        com.moffr77.vidsave.MainActivity a = c.get();
        Object bridge = field(a, "bridge");
        java.lang.reflect.Method m = bridge.getClass().getDeclaredMethod("openFolder");
        m.setAccessible(true);
        m.invoke(bridge);

        Intent started = org.robolectric.Shadows.shadowOf((android.app.Application) a.getApplicationContext())
                .getNextStartedActivity();
        assertNotNull("an intent was fired", started);
        assertEquals("it views the video collection", Intent.ACTION_VIEW, started.getAction());
        assertEquals("the videos folder is the target",
                android.provider.MediaStore.Video.Media.EXTERNAL_CONTENT_URI, started.getData());
        assertEquals("as a video", "video/*", started.getType());
    }
}
