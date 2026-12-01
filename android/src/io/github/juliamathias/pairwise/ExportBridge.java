package io.github.juliamathias.pairwise;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class ExportBridge {
    private static final String TEMP_PREFIX = "pairwise-export-";
    private static final int MAX_ENCODED_CHUNK = 262_144;
    private final MainActivity activity;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private Pending pending;

    ExportBridge(MainActivity activity) {
        this.activity = activity;
        File[] abandoned = activity.getCacheDir().listFiles((directory, name) -> name.startsWith(TEMP_PREFIX));
        if (abandoned != null) {
            long cutoff = System.currentTimeMillis() - 86_400_000L;
            for (File file : abandoned) if (file.lastModified() < cutoff) file.delete();
        }
    }

    @JavascriptInterface
    public void beginJoin() {
        JoinService.prepare();
        activity.runOnUiThread(() -> {
            if (android.os.Build.VERSION.SDK_INT >= 33 &&
                activity.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                activity.requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, 52);
            }
            try { activity.startForegroundService(new android.content.Intent(activity, JoinService.class)); }
            catch (RuntimeException error) {
                JoinService.running = false;
                activity.runScript("window.pairwiseJoinBackgroundFailed?.()");
            }
        });
    }

    @JavascriptInterface
    public void joinProgress(String text) {
        if (text != null && text.length() < 300) JoinService.update(text);
    }

    @JavascriptInterface
    public void finishJoin(String text) {
        if (text != null && text.length() < 300) JoinService.finish(text);
    }

    @JavascriptInterface
    public void joinYield(String key) {
        if (key != null && key.matches("[0-9]+")) {
            activity.runOnUiThread(() -> activity.runScript("window.pairwiseJoinTick?.(" + org.json.JSONObject.quote(key) + ")"));
        }
    }

    @JavascriptInterface
    public void setPhotoLimit(int count) {
        activity.setPhotoLimit(count);
    }

    @JavascriptInterface
    public synchronized String beginSave(String filename) {
        if (pending != null || filename == null || filename.trim().isEmpty() || filename.length() > 200
            || filename.contains("/") || filename.contains("\\")) return "";
        String suffix = filename.toLowerCase(Locale.ROOT);
        String mime = suffix.endsWith(".jpg") || suffix.endsWith(".jpeg") ? "image/jpeg" : suffix.endsWith(".png") ? "image/png" : suffix.endsWith(".zip") ? "application/zip" : "";
        if (mime.isEmpty()) return "";

        File file = null;
        try {
            file = File.createTempFile(TEMP_PREFIX, ".tmp", activity.getCacheDir());
            pending = new Pending(filename, mime, file, new FileOutputStream(file));
            return pending.id;
        } catch (IOException error) {
            if (file != null) file.delete();
            return "";
        }
    }

    @JavascriptInterface
    public synchronized boolean appendSave(String id, String data) {
        if (!matches(id) || pending.stream == null || data == null || data.length() > MAX_ENCODED_CHUNK) return false;
        try {
            pending.stream.write(Base64.decode(data, Base64.DEFAULT));
            return true;
        } catch (IOException | IllegalArgumentException error) {
            clear();
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean finishSave(String id) {
        if (!matches(id) || pending.stream == null) return false;
        try {
            pending.stream.close();
            pending.stream = null;
        } catch (IOException error) {
            clear();
            return false;
        }

        Pending export = pending;
        export.copying = true;
        writer.execute(() -> saveToDownloads(export));
        return true;
    }

    @JavascriptInterface
    public synchronized boolean finishTwitter(String id, String link) {
        if (!matches(id) || pending.stream == null || !"image/png".equals(pending.mime) ||
            link == null || !link.matches("https://(?:open\\.spotify\\.com/(?:intl-[a-z]{2}/)?(?:track|playlist)/[A-Za-z0-9]{22}|spotify\\.link/[A-Za-z0-9_-]+)")) return false;
        Pending export = pending;
        try { export.stream.close(); export.stream = null; }
        catch (IOException error) { clear(); return false; }
        export.copying = true;
        writer.execute(() -> {
            File folder = new File(activity.getCacheDir(), "shared-cards");
            File image = new File(folder, export.id + ".png");
            try {
                if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("No share directory");
                File[] old = folder.listFiles();
                if (old != null) for (File file : old) {
                    if (file.lastModified() < System.currentTimeMillis() - 86_400_000L) file.delete();
                }
                if (!export.file.renameTo(image)) throw new IOException("Could not stage image");
                synchronized (this) { if (pending == export) clear(); }
                Uri uri = Uri.parse("content://" + activity.getPackageName() + ".share/" + image.getName());
                activity.runOnUiThread(() -> {
                    android.content.Intent share = new android.content.Intent(android.content.Intent.ACTION_SEND)
                        .setType("image/png")
                        .putExtra(android.content.Intent.EXTRA_STREAM, uri)
                        .putExtra(android.content.Intent.EXTRA_TEXT, "\n\n" + link)
                        .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    share.setClipData(android.content.ClipData.newUri(activity.getContentResolver(), "Spotify card", uri));
                    try {
                        try { activity.startActivity(new android.content.Intent(share).setPackage("com.twitter.android")); }
                        catch (android.content.ActivityNotFoundException missing) {
                            activity.startActivity(android.content.Intent.createChooser(share, "Share Spotify card"));
                        }
                        activity.exportFinished(export.id, "shared");
                    } catch (RuntimeException error) {
                        activity.exportFinished(export.id, "Couldn’t open Twitter/X. Save the image and share it manually.");
                    }
                });
            } catch (IOException | RuntimeException error) {
                synchronized (this) { if (pending == export) clear(); }
                image.delete();
                activity.runOnUiThread(() -> activity.exportFinished(export.id, "Couldn’t prepare the image for sharing."));
            }
        });
        return true;
    }

    @JavascriptInterface
    public synchronized void cancelSave(String id) {
        if (matches(id) && !pending.copying) clear();
    }

    private void saveToDownloads(Pending export) {
        ContentResolver resolver = activity.getContentResolver();
        Uri uri = null;
        String result = "saved";
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, export.name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, export.mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/");
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            uri = resolver.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values);
            if (uri == null) throw new IOException("Could not create download");
            try (FileInputStream source = new FileInputStream(export.file);
                 OutputStream destination = resolver.openOutputStream(uri, "w")) {
                if (destination == null) throw new IOException("Could not open download");
                byte[] buffer = new byte[65_536];
                int count;
                while ((count = source.read(buffer)) != -1) destination.write(buffer, 0, count);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            if (resolver.update(uri, values, null, null) != 1) throw new IOException("Could not publish download");
        } catch (IOException | RuntimeException error) {
            result = "Couldn’t save the file to Downloads.";
            if (uri != null) {
                try {
                    resolver.delete(uri, null, null);
                } catch (RuntimeException ignored) {
                    // A failed export must not prevent the next save.
                }
            }
        } finally {
            synchronized (this) {
                if (pending == export) clear();
            }
        }
        String status = result;
        activity.runOnUiThread(() -> activity.exportFinished(export.id, status));
    }

    synchronized void close() {
        if (pending != null && !pending.copying) clear();
        writer.shutdown();
    }

    private boolean matches(String id) {
        return pending != null && pending.id.equals(id);
    }

    private void clear() {
        if (pending.stream != null) {
            try {
                pending.stream.close();
            } catch (IOException ignored) {
                // The staging file is disposable.
            }
        }
        pending.file.delete();
        pending = null;
    }

    private static final class Pending {
        final String id = UUID.randomUUID().toString();
        final String name;
        final String mime;
        final File file;
        FileOutputStream stream;
        boolean copying;

        Pending(String name, String mime, File file, FileOutputStream stream) {
            this.name = name;
            this.mime = mime;
            this.file = file;
            this.stream = stream;
        }
    }
}
