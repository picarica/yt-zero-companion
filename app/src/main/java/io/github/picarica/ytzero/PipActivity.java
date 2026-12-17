package io.github.picarica.ytzero;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.os.PowerManager;
import android.util.Rational;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.lang.ref.WeakReference;

/** Only the video surface is pinned. The browser and its one decoder stay in MainActivity. */
public final class PipActivity extends Activity {
    private static WeakReference<Session> pending = new WeakReference<>(null);
    private Session session;
    private boolean pinned;

    static final class Session {
        final String token;
        private final MainActivity host;
        private final WebView browser;
        private final PictureInPictureParams params;
        private final Runnable timeout = () -> close("unavailable");
        private PipActivity activity;
        private WebView surface;
        boolean closed;

        Session(MainActivity host, WebView browser, String token, int aspect, Rect hint) {
            this.host = host;
            this.browser = browser;
            this.token = token;
            var builder = new PictureInPictureParams.Builder().setAspectRatio(new Rational(Math.max(420, Math.min(2380, aspect)), 1000));
            if (hint.intersect(0, 0, browser.getWidth(), browser.getHeight())) {
                hint.offset(browser.getLeft(), browser.getTop());
                builder.setSourceRectHint(hint);
            }
            if (Build.VERSION.SDK_INT >= 31) builder.setAutoEnterEnabled(false);
            params = builder.build();
        }

        void prepare() {
            if (!host.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
                close("unavailable");
                return;
            }
            browser.getSettings().setSupportMultipleWindows(true);
            browser.postDelayed(timeout, 4000);
            host.pictureEvent(this, "ready");
        }

        boolean attach(Message result) {
            if (surface != null) return false;
            // Only a gesture during a main-frame request can create this blank, networkless child.
            surface = new WebView(host);
            surface.setKeepScreenOn(browser.getKeepScreenOn());
            surface.setBackgroundColor(Color.BLACK);
            surface.getSettings().setBlockNetworkLoads(true);
            surface.getSettings().setAllowFileAccess(false);
            surface.getSettings().setAllowContentAccess(false);
            surface.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            });
            ((WebView.WebViewTransport) result.obj).setWebView(surface);
            result.sendToTarget();
            return true;
        }

        void keepScreenOn(boolean playing) {
            if (surface != null && !closed) surface.setKeepScreenOn(playing);
        }

        void show() {
            if (activity != null || pending.get() == this) return;
            browser.getSettings().setSupportMultipleWindows(false);
            if (surface == null || !host.hasWindowFocus()) { close("unavailable"); return; }
            pending = new WeakReference<>(this);
            try {
                // makeLaunchIntoPip discards this activity on expand, indistinguishable from dismissal.
                host.startActivity(new Intent(host, PipActivity.class).putExtra("token", token).addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION));
            } catch (IllegalArgumentException | IllegalStateException | SecurityException ex) { close("unavailable"); }
        }

        void close(String status) {
            if (closed) return;
            closed = true;
            browser.removeCallbacks(timeout);
            browser.getSettings().setSupportMultipleWindows(false);
            if (pending.get() == this) pending.clear();
            if (activity != null) activity.finish();
            if (surface != null) {
                if (surface.getParent() instanceof ViewGroup parent) parent.removeView(surface);
                surface.destroy();
            }
            host.pictureEvent(this, status);
            if (status.equals("unavailable")) Toast.makeText(host, "Android picture-in-picture is unavailable", Toast.LENGTH_SHORT).show();
        }
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        Session request = pending.get();
        if (request == null || !request.token.equals(getIntent().getStringExtra("token"))) { finish(); return; }
        pending.clear();
        session = request;
        session.activity = this;
        setContentView(session.surface);
        if (isInPictureInPictureMode()) entered();
    }

    private void entered() {
        if (pinned || session == null || session.closed) return;
        pinned = true;
        session.browser.removeCallbacks(session.timeout);
        session.host.pictureEvent(session, "pinned");
    }

    @Override public void onPictureInPictureModeChanged(boolean active, Configuration config) {
        super.onPictureInPictureModeChanged(active, config);
        if (active) entered();
        else if (pinned && hasWindowFocus()) session.close("expand");
    }

    @Override protected void onResume() {
        super.onResume();
        if (session == null || session.closed) return;
        if (isInPictureInPictureMode()) { entered(); return; }
        if (pinned) { session.close("expand"); return; }
        try {
            if (enterPictureInPictureMode(session.params)) return;
        } catch (IllegalArgumentException | IllegalStateException | SecurityException ignored) { /* Restricted by Android. */ }
        session.close("unavailable");
    }

    @Override protected void onStop() {
        if (pinned && !session.closed) {
            if (getSystemService(PowerManager.class).isInteractive() && !getSystemService(KeyguardManager.class).isKeyguardLocked()) {
                session.close("dismiss");
            } else session.host.pictureEvent(session, "hidden");
        }
        super.onStop();
    }

    @Override protected void onDestroy() {
        if (session != null) session.close(pinned ? "dismiss" : "unavailable");
        super.onDestroy();
    }
}