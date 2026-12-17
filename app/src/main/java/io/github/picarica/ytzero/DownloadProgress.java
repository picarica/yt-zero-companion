package io.github.picarica.ytzero;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.text.format.Formatter;

/** LibraryJob transfers one file at a time, independently of the playback notification. */
final class DownloadProgress {
    static final String CHANNEL = "phone-downloads";
    private static final int ID = 24;
    private final Context context;
    private final NotificationManager manager;
    private final Notification.Builder builder;

    DownloadProgress(Context context, String title) {
        this.context = context;
        manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Offline downloads", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        builder = new Notification.Builder(context, CHANNEL).setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentIntent(open).setContentTitle(title).setSubText("Saving to phone")
            .setCategory(Notification.CATEGORY_PROGRESS).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).setTimeoutAfter(60_000);
    }

    void update(long bytes, long total) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        int percent = (int) (bytes * 100.0 / total);
        String text = percent + "% · " + Formatter.formatShortFileSize(context, bytes) + " of " + Formatter.formatShortFileSize(context, total);
        try { manager.notify(ID, builder.setProgress(100, percent, false).setContentText(text).build()); }
        catch (SecurityException ignored) { /* Notification access can change during a transfer. */ }
    }

    static void clear(Context context) {
        context.getSystemService(NotificationManager.class).cancel(ID);
    }
}