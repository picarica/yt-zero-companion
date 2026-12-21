package io.github.picarica.ytzero;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URI;
import java.net.URLConnection;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String SETUP = "https://setup.invalid";
    private PlayerLayout root;
    private WebView web;
    private View video;
    private WebChromeClient.CustomViewCallback closeVideo;
    private boolean forceLandscape = true;
    private int previousOrientation;
    static volatile boolean visible;
    private volatile PhoneStore store;
    private WebMessagePort port;
    private String token = "";
    private boolean serviceStarted;
    private boolean handingOff;
    private PipActivity.Session picture;
    private final Runnable expirePause = this::stopSession;

    private final class PlayerLayout extends FrameLayout {
        PlayerLayout() { super(MainActivity.this); }

        @Override public void dispatchWindowVisibilityChanged(int visibility) {
            // Chromium moves playback from the WebView to a sibling custom view in fullscreen.
            super.dispatchWindowVisibilityChanged(serviceStarted || picture != null ? VISIBLE : visibility);
        }

        void syncVisibility() { dispatchWindowVisibilityChanged(getWindowVisibility()); }
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new PlayerLayout();
        setContentView(root);
        appearance(getPreferences(MODE_PRIVATE).getBoolean("eink", false));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        LibraryJob.listener = (uuid, id, status) -> {
            if (store == null || !store.uuid.equals(uuid)) return;
            if (status.startsWith("Saving") && visible && hasWindowFocus()) requestNotifications();
            send("sync", "uuid", uuid, "id", id, "status", status);
        };
        PlaybackService.controls = (key, action, value) -> {
            if (token.equals(key)) send(action, "token", token, "value", value);
        };
        open(getPreferences(MODE_PRIVATE).getString("origin", SETUP));
    }

    private void appearance(boolean eink) {
        root.setBackgroundColor(eink ? Color.WHITE : Color.rgb(15, 15, 15));
        if (Build.VERSION.SDK_INT >= 30) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            var bars = getWindow().getInsetsController();
            if (bars != null) bars.setSystemBarsAppearance(eink ? light : 0, light);
        }
    }

    private boolean requestNotifications() {
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
                || getPreferences(MODE_PRIVATE).getBoolean("notificationsAsked", false)) return false;
        getPreferences(MODE_PRIVATE).edit().putBoolean("notificationsAsked", true).apply();
        requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 24);
        return true;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void open(String origin) {
        if (web != null) {
            disconnect();
            store = null;
            LibraryJob.cancel(this);
            root.removeView(web);
            web.destroy();
        }
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new Client(origin));
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture, Message result) {
                return view == web && gesture && picture != null && picture.attach(result);
            }
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                if (video != null) { callback.onCustomViewHidden(); return; }
                video = view;
                closeVideo = callback;
                previousOrientation = getRequestedOrientation();
                root.addView(view);
                if (forceLandscape) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                if (Build.VERSION.SDK_INT >= 30) {
                    var bars = getWindow().getInsetsController();
                    bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    bars.hide(WindowInsets.Type.systemBars());
                }
            }
            @Override public void onHideCustomView() { exitVideo(); }
        });
        root.addView(web);
        web.loadUrl(origin + "/");
    }

    private void send(String type, Object... fields) {
        if (port == null) return;
        try {
            JSONObject message = new JSONObject().put("type", type);
            for (int i = 0; i < fields.length; i += 2) message.put((String) fields[i], fields[i+1]);
            port.postMessage(new WebMessage(message.toString()));
        } catch (JSONException | IllegalStateException ignored) { /* Document navigated away. */ }
    }

    private void disconnect() {
        exitVideo();
        if (picture != null) picture.close("cancel");
        stopSession();
        if (port != null) port.close();
        port = null;
    }

    private void stopBackground() {
        web.removeCallbacks(expirePause);
        handingOff = false;
        if (!serviceStarted) return;
        stopService(new Intent(this, PlaybackService.class));
        serviceStarted = false;
        root.syncVisibility();
    }

    private void stopSession() {
        stopBackground();
        token = "";
        web.setKeepScreenOn(false);
        if (picture != null) picture.keepScreenOn(false);
    }

    private void playback(JSONObject message) throws JSONException {
        String next = message.getString("token");
        if (!next.equals(token) && !handingOff) stopSession();
        handingOff = false;
        token = next;
        boolean playing = message.getBoolean("playing");
        web.setKeepScreenOn(playing);
        if (picture != null) picture.keepScreenOn(playing);
        web.removeCallbacks(expirePause);
        if (!message.optBoolean("background")) { stopBackground(); return; }
        if (!playing && !serviceStarted) return;
        Intent intent = new Intent(this, PlaybackService.class).putExtra("token", token).putExtra("playing", playing)
            .putExtra("title", message.optString("title", "YT Zero")).putExtra("artist", message.optString("artist"))
            .putExtra("duration", message.optLong("duration")).putExtra("position", message.optLong("position"))
            .putExtra("speed", (float) message.optDouble("speed", 1));
        try {
            if (serviceStarted) startService(intent);
            else {
                startForegroundService(intent);
                serviceStarted = true;
                root.syncVisibility();
            }
            if (!playing) web.postDelayed(expirePause, 300000);
        } catch (IllegalStateException | SecurityException restricted) {
            stopBackground();
            if (visible) Toast.makeText(this, "Android restricted background playback", Toast.LENGTH_SHORT).show();
        }
    }

    private void message(String origin, String raw) throws JSONException, IOException {
        if (raw == null || raw.length() > 1024 * 1024) return;
        JSONObject data = new JSONObject(raw);
        String type = data.getString("type");
        switch (type) {
            case "appearance":
                boolean eink = data.getBoolean("eink");
                forceLandscape = data.optBoolean("forceLandscape", true);
                getPreferences(MODE_PRIVATE).edit().putBoolean("eink", eink).apply();
                appearance(eink);
                return;
            case "notifications":
                if (visible && !requestNotifications()) {
                    try {
                        startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                    } catch (ActivityNotFoundException ignored) {
                        Toast.makeText(this, "Open App info → Notifications to allow download progress.", Toast.LENGTH_LONG).show();
                    }
                }
                return;
            case "handoff":
                // Dropping visibility between decoders can pause the replacement WebView player.
                if (serviceStarted) {
                    handingOff = true;
                    web.removeCallbacks(expirePause);
                    web.postDelayed(expirePause, 10000);
                }
                return;
            case "media": playback(data); return;
            case "pip":
                if (picture == null && visible && hasWindowFocus()) {
                    Rect hint = new Rect(data.optInt("left"), data.optInt("top"), data.optInt("right"), data.optInt("bottom"));
                    picture = new PipActivity.Session(this, web, data.getString("token"), data.optInt("aspect", 1778), hint);
                    picture.prepare();
                } else send("picture", "token", data.getString("token"), "status", "cancel");
                return;
            case "pip-show":
                if (picture != null && picture.token.equals(data.getString("token"))) picture.show();
                return;
            case "pip-failed":
            case "pip-close":
                if (picture != null && picture.token.equals(data.getString("token"))) picture.close(type.equals("pip-failed") ? "unavailable" : "cancel");
                return;
            case "close": if (!handingOff && token.equals(data.getString("token"))) stopSession(); return;
            case "logout":
                if (picture != null) picture.close("dismiss");
                store = null;
                LibraryJob.cancel(this);
                stopSession();
                return;
            case "account":
                String uuid = data.getString("uuid");
                int user = data.getInt("user");
                if (!PhoneStore.ID.matcher(uuid).matches() || user < 1) return;
                if (store == null || !store.uuid.equals(uuid) || store.user != user) {
                    store = new PhoneStore(this, origin, uuid, user);
                }
                LibraryJob.schedule(this, store, data, data.optBoolean("now"));
                send("store", "uuid", uuid, "prefix", store.prefix, "restricted", getSystemService(ActivityManager.class).isBackgroundRestricted());
                return;
        }
        if (store == null || !store.uuid.equals(data.optString("uuid"))) return;
        String id = data.getString("id");
        if (!PhoneStore.ID.matcher(id).matches()) return;
        if (type.equals("remove")) {
            store.remove(id);
            send("removed", "uuid", store.uuid, "id", id);
        } else if (type.equals("save")) {
            store.state.edit().remove("skip:" + id).putBoolean("manual:" + id, true).apply();
            LibraryJob.schedule(this, store, data, true);
        }
    }

    void pictureEvent(PipActivity.Session session, String status) {
        if (session != picture) return;
        if (status.equals("hidden")) { send("activity", "value", 0); return; }
        if (session.closed) picture = null;
        root.syncVisibility();
        send("picture", "token", session.token, "status", status);
    }

    private void exitVideo() {
        if (video == null) return;
        root.removeView(video);
        video = null;
        if (getRequestedOrientation() != previousOrientation) setRequestedOrientation(previousOrientation);
        closeVideo.onCustomViewHidden();
        closeVideo = null;
        if (Build.VERSION.SDK_INT >= 30) getWindow().getInsetsController().show(WindowInsets.Type.systemBars());
    }

    private final class Client extends WebViewClient {
        private final String origin;
        Client(String origin) { this.origin = origin; }

        private boolean sameOrigin(Uri uri) {
            return "https".equals(uri.getScheme()) && origin.equals("https://" + uri.getEncodedAuthority());
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!request.isForMainFrame()) return !"https".equals(uri.getScheme()) && !"about".equals(uri.getScheme());
            if ("ytzero-app".equals(uri.getScheme()) && request.hasGesture() && view == web) {
                if ("setup".equals(uri.getHost())) view.post(() -> open(SETUP));
                else if (origin.equals(SETUP) && "connect".equals(uri.getHost())) {
                    try {
                        String target = uri.getQueryParameter("origin");
                        URI parsed = URI.create(target == null ? "" : target);
                        if (!"https".equals(parsed.getScheme()) || parsed.getHost() == null || parsed.getUserInfo() != null
                                || parsed.getPort() > 65535 || parsed.getPort() == 0 || target.equals(SETUP)
                                || !target.equals("https://" + parsed.getRawAuthority())) throw new IllegalArgumentException();
                        getPreferences(MODE_PRIVATE).edit().putString("origin", target).apply();
                        view.post(() -> open(target));
                    } catch (IllegalArgumentException ex) {
                        Toast.makeText(MainActivity.this, "Enter an HTTPS server address", Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }
            if (sameOrigin(uri) && !uri.getPath().startsWith("/api/") && !uri.getPath().startsWith("/.phone/")) return false;
            if (request.hasGesture() && "https".equals(uri.getScheme())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                catch (ActivityNotFoundException ex) { Toast.makeText(MainActivity.this, "No browser available", Toast.LENGTH_SHORT).show(); }
            }
            return true;
        }

        // The APK owns the document and its hashed bundles; only the API goes to the home server.
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri uri = req.getUrl();
            if (!sameOrigin(uri)) return req.isForMainFrame() ? missing() : null;
            String path = uri.getPath();
            if (path == null || path.contains("..") || path.contains("\\")) return missing();
            if (path.startsWith("/.phone/")) {
                PhoneStore account = store;
                if (req.isForMainFrame() || account == null || !"GET".equals(req.getMethod())) return missing();
                String range = null;
                for (var entry : req.getRequestHeaders().entrySet()) if ("Range".equalsIgnoreCase(entry.getKey())) range = entry.getValue();
                WebResourceResponse response = account.serve(path, range);
                return response == null || store != account ? missing() : response;
            }
            if (path.startsWith("/api/")) return origin.equals(SETUP) || req.isForMainFrame() ? missing() : null;
            if (!"GET".equals(req.getMethod())) return missing();
            String name = req.isForMainFrame() ? "index.html" : path.substring(1);
            String mime = name.endsWith(".js") ? "application/javascript" : name.endsWith(".css") ? "text/css"
                    : name.endsWith(".json") ? "application/json" : URLConnection.guessContentTypeFromName(name);
            try {
                return new WebResourceResponse(mime, "UTF-8", 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), getAssets().open(name));
            } catch (IOException ignored) { return missing(); }
        }

        @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
            if (view == web) disconnect();
        }

        @Override public void onPageFinished(WebView view, String url) {
            CookieManager.getInstance().flush();
            Uri uri = Uri.parse(url);
            if (view != web || port != null || origin.equals(SETUP) || !sameOrigin(uri) || uri.getPath().startsWith("/api/")) return;
            WebMessagePort[] pair = web.createWebMessageChannel();
            port = pair[0];
            port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort sender, WebMessage msg) {
                    if (port != sender || view != web) return;
                    try { message(origin, msg.getData()); }
                    catch (JSONException | IOException | IllegalArgumentException e) { send("error"); }
                }
            });
            web.postWebMessage(new WebMessage("ytzero:android", new WebMessagePort[]{pair[1]}), Uri.parse(origin));
        }
        private WebResourceResponse missing() { return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null); }
    }

    private void back() {
        if (video != null) { exitVideo(); return; }
        web.evaluateJavascript("window.companionBack?.() === true", handled -> {
            if ("true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else if (picture != null) moveTaskToBack(true);
            else finish();
        });
    }

    // API 33+ uses the dispatcher registered in onCreate; older devices only have this callback.
    @SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { back(); }
    @Override protected void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }
    @Override protected void onStart() { super.onStart(); visible = true; }
    @Override protected void onStop() {
        visible = false;
        if (isFinishing()) {
            send("stop", "token", token);
            stopSession();
        }
        if (picture == null) send("activity", "value", 0);
        if (!serviceStarted && picture == null) web.onPause();
        super.onStop();
    }
    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        send("activity", "value", 1);
    }
    @Override protected void onDestroy() {
        LibraryJob.listener = null;
        PlaybackService.controls = null;
        disconnect();
        root.removeAllViews();
        web.destroy();
        super.onDestroy();
    }
}