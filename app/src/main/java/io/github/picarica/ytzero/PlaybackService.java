package io.github.picarica.ytzero;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** A transport for the one visible WebView player, never a second decoder. */
public final class PlaybackService extends Service {
    interface Controls { void command(String token, String action, long value); }
    static Controls controls;
    private static final String CHANNEL = "playback";
    private MediaSession session;
    private PowerManager.WakeLock wake;
    private PendingIntent show;
    private String token = "";
    private final BroadcastReceiver unplugged = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { command("pause", 0); }
    };

    private void command(String action, long value) {
        if (controls != null) controls.command(token, action, value);
        if (action.equals("stop") || controls == null) stopSelf();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW));
        show = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        session = new MediaSession(this, "YT Zero");
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ytzero:playback");
        wake.setReferenceCounted(false);
        session.setSessionActivity(show);
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { command("play", 0); }
            @Override public void onPause() { command("pause", 0); }
            @Override public void onStop() { command("stop", 0); }
            @Override public void onSeekTo(long ms) { command("seek", ms); }
            @Override public void onRewind() { command("skip", -10000); }
            @Override public void onFastForward() { command("skip", 10000); }
        });
        session.setActive(true);
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(unplugged, filter, RECEIVER_NOT_EXPORTED);
        else registerReceiver(unplugged, filter);
    }

    private Notification.Action button(String action, int icon) {
        Intent intent = new Intent(this, PlaybackService.class).setAction(action).putExtra("token", token);
        return new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, icon), action,
            PendingIntent.getService(this, token.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || controls == null) { stopSelf(); return START_NOT_STICKY; }
        if (intent.getAction() != null) {
            if (token.equals(intent.getStringExtra("token"))) command(intent.getAction(), 0);
            return START_NOT_STICKY;
        }
        token = intent.getStringExtra("token");
        boolean playing = intent.getBooleanExtra("playing", false);
        String title = intent.getStringExtra("title"), artist = intent.getStringExtra("artist");
        long length = intent.getLongExtra("duration", 0);
        session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist).putLong(MediaMetadata.METADATA_KEY_DURATION, length).build());
        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP;
        if (length > 0) actions |= PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_REWIND | PlaybackState.ACTION_FAST_FORWARD;
        session.setPlaybackState(new PlaybackState.Builder().setActions(actions)
            .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, intent.getLongExtra("position", 0),
                playing ? intent.getFloatExtra("speed", 1f) : 0f).build());
        Notification notification = new Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_launcher)
            .setContentIntent(show).setContentTitle(title).setContentText(artist).setOnlyAlertOnce(true).setOngoing(playing)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_TRANSPORT)
            .addAction(playing ? button("pause", android.R.drawable.ic_media_pause) : button("play", android.R.drawable.ic_media_play))
            .addAction(button("stop", android.R.drawable.ic_menu_close_clear_cancel))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1)).build();
        startForeground(23, notification);
        if (playing) wake.acquire(4 * 60 * 60 * 1000L);
        else if (wake.isHeld()) wake.release();
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        unregisterReceiver(unplugged);
        if (wake.isHeld()) wake.release();
        session.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}