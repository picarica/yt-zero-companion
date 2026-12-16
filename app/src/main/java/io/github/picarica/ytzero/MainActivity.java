package io.github.picarica.ytzero;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.IOException;
import java.net.URI;
import java.net.URLConnection;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String SETUP = "https://setup.invalid";
    private FrameLayout root;
    private WebView web;
    private View video;
    private WebChromeClient.CustomViewCallback closeVideo;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(15, 15, 15));
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        open(getPreferences(MODE_PRIVATE).getString("origin", SETUP));
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void open(String origin) {
        if (web != null) {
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
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                if (video != null) { callback.onCustomViewHidden(); return; }
                video = view;
                closeVideo = callback;
                root.addView(view);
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

    private void exitVideo() {
        if (video == null) return;
        root.removeView(video);
        video = null;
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
            if (sameOrigin(uri) && !uri.getPath().startsWith("/api/")) return false;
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
            if (path.startsWith("/api/")) return origin.equals(SETUP) || req.isForMainFrame() ? missing() : null;
            if (!"GET".equals(req.getMethod())) return missing();
            String name = req.isForMainFrame() ? "index.html" : path.substring(1);
            String mime = name.endsWith(".js") ? "application/javascript" : name.endsWith(".css") ? "text/css"
                    : name.endsWith(".json") ? "application/json" : URLConnection.guessContentTypeFromName(name);
            try {
                return new WebResourceResponse(mime, "UTF-8", 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), getAssets().open(name));
            } catch (IOException ignored) { return missing(); }
        }

        @Override public void onPageFinished(WebView view, String url) { CookieManager.getInstance().flush(); }
        private WebResourceResponse missing() { return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null); }
    }

    private void back() {
        if (video != null) { exitVideo(); return; }
        web.evaluateJavascript("window.companionBack?.() === true", handled -> {
            if ("true".equals(handled)) return;
            if (web.canGoBack()) web.goBack(); else finish();
        });
    }

    // API 33+ uses the dispatcher registered in onCreate; older devices only have this callback.
    @SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { back(); }
    @Override protected void onPause() {
        web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() {
        root.removeAllViews();
        web.destroy();
        super.onDestroy();
    }
}