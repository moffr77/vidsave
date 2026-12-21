package com.moffr77.vidsave;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.os.SystemClock;
import android.provider.MediaStore;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Foreground service that streams a resolved media URL straight into the phone's
 * gallery (MediaStore), so the file lands in the gallery/Downloads and opens from there.
 */
public class DownloadService extends Service {

    static final String CHANNEL_ID = "vidsave_downloads";
    static final String FOLDER = "فيديوهاتي";
    static final String FOLDER_KEY = "saveFolder";

    /** The folder choices in Settings: key -> {collection, relative path}. */
    static String relativePath(String key) {
        if ("movies_root".equals(key)) return Environment.DIRECTORY_MOVIES;
        if ("downloads".equals(key)) return Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER;
        return Environment.DIRECTORY_MOVIES + "/" + FOLDER;
    }

    static String folderKey(android.content.Context c) {
        try {
            String k = c.getSharedPreferences("vidsave", android.content.Context.MODE_PRIVATE)
                    .getString(FOLDER_KEY, "movies_folder");
            return k == null ? "movies_folder" : k;
        } catch (Exception e) {
            return "movies_folder";
        }
    }

    /** True while a batch is running: per-video "done" notifications stay quiet. */
    static boolean batchActive(android.content.Context c) {
        try {
            return c.getSharedPreferences("vidsave", android.content.Context.MODE_PRIVATE)
                    .getBoolean("batch", false);
        } catch (Exception e) {
            return false;
        }
    }

    /** One notification for the whole batch. */
    static void postBatchDone(android.content.Context c, int count) {
        try {
            NotificationManager nm =
                    (NotificationManager) c.getSystemService(android.content.Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= 26) ensureChannel(c, nm);
            Intent open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
            PendingIntent pi = PendingIntent.getActivity(c, 77, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            String text = count == 1 ? "فيديو واحد جاهز في الاستوديو"
                    : count + " فيديوهات جاهزة في الاستوديو";
            Notification n = new Notification.Builder(c, Build.VERSION.SDK_INT >= 26 ? CHANNEL_ID : "")
                    .setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setContentTitle("فيديوهاتي")
                    .setContentText(text)
                    .setOngoing(false)
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build();
            nm.notify(78, n);
        } catch (Throwable ignored) {
        }
    }

    private static void ensureChannel(android.content.Context c, NotificationManager nm) {
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "التنزيلات",
                NotificationManager.IMPORTANCE_LOW);
        nm.createNotificationChannel(ch);
    }
    static final int NOTIF_BASE = 4200;

    public interface Listener {
        void onDownloadEvent(String json);
    }

    private static Listener listener;

    static void setListener(Listener l) {
        listener = l;
    }

    private static void emit(String json) {
        Listener l = listener;
        if (l != null) {
            try {
                l.onDownloadEvent(json);
            } catch (Exception ignored) {
            }
        }
    }

    private static final ConcurrentHashMap<String, Job> jobs = new ConcurrentHashMap<String, Job>();

    static class Job {
        String id;
        String url;
        String referer = "";
        String cookie = "";
        String title = "";
        String mime = "video/mp4";
        String ext = "mp4";
        volatile boolean cancelled;
        volatile long done;
        volatile long total;
        String mediaUrl = "";
        String mediaReferer = "";
        Uri uri;
        File file;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "التنزيلات", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(true);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent.getStringExtra("action");
        if ("cancel".equals(action)) {
            String id = intent.getStringExtra("id");
            Job j = id == null ? null : jobs.get(id);
            if (j != null) j.cancelled = true;
            return START_NOT_STICKY;
        }

        final Job job = new Job();
        job.id = intent.getStringExtra("id");
        job.url = intent.getStringExtra("url");
        job.referer = nz(intent.getStringExtra("referer"));
        job.cookie = nz(intent.getStringExtra("cookie"));
        job.title = nz(intent.getStringExtra("title"));
        job.mime = nz(intent.getStringExtra("mime"));
        if (job.mime.length() == 0) job.mime = "video/mp4";
        job.ext = nz(intent.getStringExtra("ext"));
        if (job.ext.length() == 0) job.ext = "mp4";
        if (job.id == null) job.id = String.valueOf(System.currentTimeMillis());
        if (job.url == null || job.url.length() < 8) {
            stopSelf();
            return START_NOT_STICKY;
        }
        jobs.put(job.id, job);

        startForeground(notifId(job.id), buildNotification(job, 0, 0, "بيبدأ التنزيل…", true));

        new Thread(new Runnable() {
            public void run() {
                runDownload(job);
            }
        }, "download-" + job.id).start();

        return START_NOT_STICKY;
    }

    /** Reads the file name the worker served, so the gallery shows a real title. */
    static String parseFileName(String contentDisposition) {
        if (contentDisposition == null) return null;
        int idx = contentDisposition.indexOf("filename*=UTF-8''");
        try {
            if (idx >= 0) {
                String raw = contentDisposition.substring(idx + "filename*=UTF-8''".length()).trim();
                int semi = raw.indexOf(';');
                if (semi > 0) raw = raw.substring(0, semi);
                return java.net.URLDecoder.decode(raw.trim(), "UTF-8");
            }
            int q1 = contentDisposition.indexOf("filename=\"");
            if (q1 >= 0) {
                int q2 = contentDisposition.indexOf('"', q1 + 10);
                if (q2 > q1) return contentDisposition.substring(q1 + 10, q2);
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static String nz(String s) {
        return s == null ? "" : s;
    }

    private static int notifId(String id) {
        return NOTIF_BASE + Math.abs(id.hashCode() % 1000);
    }

    private static final java.util.HashSet<String> GENERIC_NAMES = new java.util.HashSet<>(
            java.util.Arrays.asList("video", "videoplayback", "download", "media", "file",
                    "untitled", "clip", "reel", "out", "stream"));

    /** Drops a media extension and the placeholder names CDNs like to serve. */
    static String cleanTitle(String raw) {
        if (raw == null) return "";
        String base = raw.trim();
        while (true) {
            String stripped = base.replaceAll("(?i)\\.(mp4|m4v|mov|webm|mkv|avi|3gp)$", "").trim();
            if (stripped.equals(base)) break;
            base = stripped;
        }
        if (GENERIC_NAMES.contains(base.toLowerCase(Locale.US))) return "";
        return base;
    }

    private String fileName(Job job) {
        String base = cleanTitle(job.title).replaceAll("[\\\\/:*?\"<>|\\n\\r\\t]", " ").trim();
        if (base.length() > 48) base = base.substring(0, 48).trim();
        if (base.length() == 0) {
            base = "video-" + new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        }
        return base + "." + job.ext;
    }

    private void runDownload(Job job) {
        boolean success = false;
        String error = null;
        try {
            try {
                downloadFrom(job, job.url);
            } catch (Exception direct) {
                // Some CDNs (TikTok) hand out links that only work from the network
                // that resolved them. Retry once through the worker stream.
                if (job.cancelled || job.url.contains("/proxy?")) throw direct;
                String proxied = Resolver.WORKER + "/proxy?u=" + Net.enc(job.url)
                        + "&r=" + Net.enc(job.referer) + "&k=" + Net.enc(job.cookie);
                downloadFrom(job, proxied);
            }
            success = true;
        } catch (Exception e) {
            error = job.cancelled ? "cancelled" : (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            ContentResolver cr = getContentResolver();
            try {
                if (job.uri != null) cr.delete(job.uri, null, null);
            } catch (Exception ignored) {
            }
            if (job.file != null && job.file.exists()) {
                //noinspection ResultOfMethodCallIgnored
                job.file.delete();
            }
        }

        jobs.remove(job.id);
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (success) {
            JSONObject o = new JSONObject();
            try {
                o.put("id", job.id);
                o.put("state", "done");
                o.put("pct", 100);
                o.put("bytes", job.done);
                o.put("total", job.done);
                o.put("name", fileName(job));
                o.put("uri", job.uri != null ? job.uri.toString() : (job.file != null ? Uri.fromFile(job.file).toString() : ""));
                o.put("mime", job.mime);
                if (job.mediaUrl.length() > 0) o.put("mediaUrl", job.mediaUrl);
                if (job.mediaReferer.length() > 0) o.put("mediaReferer", job.mediaReferer);
            } catch (Exception ignored) {
            }
            emit(o.toString());
            if (nm != null) {
                if (batchActive(this)) nm.cancel(notifId(job.id));
                else nm.notify(notifId(job.id), buildNotification(job, 100, job.done, "تم الحفظ في الاستوديو", false));
            }
        } else {
            JSONObject o = new JSONObject();
            try {
                o.put("id", job.id);
                o.put("state", "error");
                o.put("error", error);
                o.put("cancelled", job.cancelled);
            } catch (Exception ignored) {
            }
            emit(o.toString());
            if (nm != null) nm.cancel(notifId(job.id));
        }
        if (jobs.isEmpty()) stopForeground(true);
    }

    /** One attempt: open the URL, create the gallery entry, stream the bytes into it. */
    private void downloadFrom(final Job job, String url) throws Exception {
        final ContentResolver cr = getContentResolver();
        final boolean[] created = new boolean[]{false};
        final long[] lastEmit = new long[]{0};
        final long[] started = new long[]{SystemClock.elapsedRealtime()};

        long written = Fetcher.fetch(url, Net.UA_ANDROID, job.referer, job.cookie,
                new Fetcher.Head() {
                    public void onResponse(int code, String contentType, long length,
                                           java.util.Map<String, String> h) {
                        String servedMedia = h.get("x-media-url");
                        if (servedMedia != null) job.mediaUrl = servedMedia;
                        String servedRef = h.get("x-media-referer");
                        if (servedRef != null) job.mediaReferer = servedRef;
                        job.total = length;
                        String served = parseFileName(h.get("content-disposition"));
                        if (served != null && served.length() > 0) job.title = served;
                        if (contentType != null && contentType.startsWith("video/")) {
                            job.mime = contentType.split(";")[0];
                        }
                    }
                },
                new Fetcher.Output() {
                    public OutputStream open(long offset) throws IOException {
                        if (!created[0]) {
                            createEntry(job);
                            created[0] = true;
                        }
                        return openOutput(job, offset > 0);
                    }
                },
                new Fetcher.Progress() {
                    public boolean onBytes(long done, long total) {
                        job.done = done;
                        long now = SystemClock.elapsedRealtime();
                        // one update a second is plenty on screen and much lighter on the battery
                        if (now - lastEmit[0] > 1000) {
                            lastEmit[0] = now;
                            long elapsed = Math.max(1, now - started[0]);
                            long speed = done * 1000 / elapsed;
                            int pct = total > 0 ? (int) (done * 100 / total) : -1;
                            emitProgress(job, pct, done, total, speed);
                            updateNotification(job, pct, done, total, speed);
                        }
                        return !job.cancelled;
                    }
                });

        job.done = written;
        finishEntry(job);
    }

    /** Creates the gallery row (or the file on old Android) before the first byte. */
    private void createEntry(Job job) throws IOException {
        ContentResolver cr = getContentResolver();
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Video.Media.DISPLAY_NAME, fileName(job));
            cv.put(MediaStore.Video.Media.MIME_TYPE, job.mime);
            cv.put(MediaStore.Video.Media.RELATIVE_PATH, relativePath(folderKey(this)));
            cv.put(MediaStore.Video.Media.IS_PENDING, 1);
            job.uri = cr.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), cv);
            if (job.uri == null) throw new IOException("media_store_insert_failed");
        } else {
            File dir = Environment.getExternalStoragePublicDirectory(relativePath(folderKey(this)));
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("mkdir_failed");
            job.file = new File(dir, fileName(job));
        }
    }

    /** Opens the destination for writing; a resumed download appends to what is there. */
    private OutputStream openOutput(Job job, boolean append) throws IOException {
        if (Build.VERSION.SDK_INT >= 29 && job.uri != null) {
            return getContentResolver().openOutputStream(job.uri, append ? "wa" : "w");
        }
        if (job.file != null) return new FileOutputStream(job.file, append);
        throw new IOException("no_output");
    }

    /** Publishes the finished file to the gallery. */
    private void finishEntry(Job job) {
        ContentResolver cr = getContentResolver();
        if (Build.VERSION.SDK_INT >= 29 && job.uri != null) {
            ContentValues done = new ContentValues();
            done.put(MediaStore.Video.Media.IS_PENDING, 0);
            cr.update(job.uri, done, null, null);
        } else if (job.file != null) {
            MediaScannerConnection.scanFile(this, new String[]{job.file.getAbsolutePath()},
                    new String[]{job.mime}, null);
        }
    }

    private void emitProgress(Job job, int pct, long done, long total, long speed) {
        try {
            JSONObject o = new JSONObject();
            o.put("id", job.id);
            o.put("state", "running");
            o.put("pct", pct);
            o.put("bytes", done);
            o.put("total", total);
            o.put("speed", speed);
            emit(o.toString());
        } catch (Exception ignored) {
        }
    }

    private void updateNotification(Job job, int pct, long done, long total, long speed) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        String text;
        if (total > 0) {
            text = pct + "% • " + human(done) + " / " + human(total) + " • " + human(speed) + "/ث";
        } else {
            text = human(done) + " • " + human(speed) + "/ث";
        }
        nm.notify(notifId(job.id), buildNotification(job, pct, done, text, true));
    }

    static String human(long bytes) {
        if (bytes < 1024) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024) return String.format(Locale.US, "%.0f KB", kb);
        double mb = kb / 1024.0;
        if (mb < 1024) return String.format(Locale.US, "%.1f MB", mb);
        return String.format(Locale.US, "%.2f GB", mb / 1024.0);
    }

    private Notification buildNotification(Job job, int pct, long done, String text, boolean ongoing) {
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(this, CHANNEL_ID);
        else b = new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("فيديوهاتي")
                .setContentText(text)
                .setOngoing(ongoing)
                .setOnlyAlertOnce(true);
        if (pct >= 0) b.setProgress(100, pct, false);
        else b.setProgress(0, 0, true);
        if (!ongoing) {
            Uri target = job.uri;
            if (target != null) {
                Intent open = new Intent(Intent.ACTION_VIEW);
                open.setDataAndType(target, job.mime);
                open.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                PendingIntent pi = PendingIntent.getActivity(this, notifId(job.id), open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                b.setContentIntent(pi);
            }
        }
        return b.build();
    }
}
