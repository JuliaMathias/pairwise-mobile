package io.github.juliamathias.pairwise;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import android.os.PowerManager;

public final class JoinService extends Service {
    static volatile boolean running;
    private static final String CHANNEL = "image-joins";
    private static final int ID = 42;
    private PowerManager.WakeLock wake;
    private static volatile String progress = "Preparing images…";
    private static volatile String completion;
    private static JoinService active;
    static Runnable releaseEditor;

    static synchronized void prepare() {
        completion = null;
        progress = "Preparing images…";
        running = true;
    }

    static synchronized void update(String text) {
        progress = text;
        if (active != null) active.notifyProgress();
    }

    static synchronized void finish(String text) {
        completion = text;
        if (active != null) active.complete();
    }

    @Override public void onCreate() {
        super.onCreate();
        active = this;
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Image joining", NotificationManager.IMPORTANCE_DEFAULT));
        startForeground(ID, notification(progress, true));
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Pairwise:JoinImages");
        wake.acquire(6 * 60 * 60 * 1000L);
        if (completion != null) complete();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) { return START_NOT_STICKY; }

    private Notification notification(String text, boolean ongoing) {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(ongoing ? "Joining images" : "Pairwise")
            .setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(tap).setOngoing(ongoing).setAutoCancel(!ongoing)
            .setOnlyAlertOnce(ongoing).build();
    }

    private void notifyProgress() {
        getSystemService(NotificationManager.class).notify(ID, notification(progress, true));
    }

    private synchronized void complete() {
        String text = completion;
        completion = null;
        running = false;
        stopForeground(STOP_FOREGROUND_REMOVE);
        try { getSystemService(NotificationManager.class).notify(ID, notification(text, false)); }
        finally { stopSelf(); }
    }

    @Override public void onTimeout(int startId, int type) {
        completeWithTimeout();
    }

    private void completeWithTimeout() {
        completion = "Joining stopped at Android’s background time limit. Completed images are in Downloads.";
        complete();
    }

    @Override public void onDestroy() {
        running = false;
        active = null;
        if (wake != null && wake.isHeld()) wake.release();
        Runnable cleanup = releaseEditor;
        releaseEditor = null;
        if (cleanup != null) cleanup.run();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
