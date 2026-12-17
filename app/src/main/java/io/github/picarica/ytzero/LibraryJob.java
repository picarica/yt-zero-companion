package io.github.picarica.ytzero;

import android.app.ActivityManager;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.CookieManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Only reads the server. Profile cookies stay in WebView's cookie jar, never in job extras. */
public final class LibraryJob extends JobService {
    private static final int PERIODIC = 210, NOW = 211;
    private static final ExecutorService queue = Executors.newSingleThreadExecutor();
    private static final Handler main = new Handler(Looper.getMainLooper());
    interface Listener { void changed(String uuid, String id, String status); }
    static Listener listener;
    private final android.util.SparseArray<Run> running = new android.util.SparseArray<>();

    private static SharedPreferences settings(Context c) {
        return c.getSharedPreferences("mirror", MODE_PRIVATE);
    }

    static void cancel(Context c) {
        settings(c).edit().clear().apply();
        JobScheduler scheduler = c.getSystemService(JobScheduler.class);
        scheduler.cancel(PERIODIC);
        scheduler.cancel(NOW);
        DownloadProgress.clear(c);
    }

    static void schedule(Context c, PhoneStore store, JSONObject options, boolean now) throws JSONException {
        SharedPreferences prefs = settings(c);
        boolean online = options.optBoolean("online");
        // Offline edits may restrict an existing job, never enroll a new account.
        if (!online && (!store.origin.equals(prefs.getString("origin", null)) || !store.uuid.equals(prefs.getString("uuid", null))
                || store.user != prefs.getInt("user", -1))) return;
        String identity = store.origin + "\n" + store.uuid + "\n" + store.user;
        boolean wifi = options.optBoolean("wifi", true), charging = options.optBoolean("charging");
        boolean auto = options.optBoolean("auto", true), background = options.optBoolean("background", true);
        int minutes = Math.max(15, Math.min(1440, options.optInt("minutes", 30)));
        String config = identity + ":" + wifi + ":" + charging + ":" + auto + ":" + background + ":" + minutes;
        boolean reset = !config.equals(prefs.getString("config", ""));
        if (reset) cancel(c);
        prefs.edit().putString("config", config).putString("origin", store.origin).putString("uuid", store.uuid)
            .putInt("user", store.user).putBoolean("auto", auto).putBoolean("wifi", wifi).putBoolean("background", background)
            .putStringSet("legacy", videoIds(options.getJSONArray("legacy")))
            .putStringSet("legacySaved", videoIds(options.optJSONArray("legacySaved"))).apply();
        JobScheduler scheduler = c.getSystemService(JobScheduler.class);
        if (background && scheduler.getPendingJob(PERIODIC) == null) {
            scheduler.schedule(job(c, PERIODIC, wifi, charging).setPeriodic(minutes * 60_000L).setPersisted(true).build());
        }
        if (online && (now || reset) && scheduler.getPendingJob(NOW) == null) {
            scheduler.schedule(job(c, NOW, wifi, charging).setMinimumLatency(0).build());
        }
    }

    private static Set<String> videoIds(JSONArray values) throws JSONException {
        Set<String> ids = new HashSet<>();
        if (values != null) for (int i = 0; i < values.length(); i++) {
            String id = values.getString(i);
            if (PhoneStore.ID.matcher(id).matches()) ids.add(id);
        }
        return ids;
    }

    private static JobInfo.Builder job(Context c, int id, boolean wifi, boolean charging) {
        NetworkRequest.Builder request = new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING);
        if (wifi) request.addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED).addTransportType(NetworkCapabilities.TRANSPORT_WIFI);
        return new JobInfo.Builder(id, new ComponentName(c, LibraryJob.class))
            .setRequiredNetwork(request.build())
            .setRequiresCharging(charging).setRequiresStorageNotLow(true);
    }

    @Override public boolean onStartJob(JobParameters params) {
        SharedPreferences p = settings(this);
        if (!p.contains("config") || (!MainActivity.visible && (!p.getBoolean("background", true)
                || getSystemService(ActivityManager.class).isBackgroundRestricted()))) return false;
        Network network = params.getNetwork();
        if (network == null) return false;
        NetworkCapabilities caps = getSystemService(ConnectivityManager.class).getNetworkCapabilities(network);
        if (caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING)
                || (p.getBoolean("wifi", true) && (!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)))) return false;
        CookieManager cookies = CookieManager.getInstance();
        Run run = new Run(network, cookies, p);
        int id = params.getJobId();
        running.put(id, run);
        queue.execute(() -> {
            boolean retry = run.sync();
            main.post(() -> {
                if (running.get(id) != run) return;
                running.remove(id);
                jobFinished(params, retry);
            });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        Run run = running.get(params.getJobId());
        running.remove(params.getJobId());
        if (run != null) {
            run.stopped = true;
            if (run.transferring) DownloadProgress.clear(this);
        }
        return true;
    }

    static byte[] readResponse(HttpURLConnection conn, int max) throws IOException {
        if (conn.getResponseCode() != 200) throw new IOException("Unavailable");
        try (InputStream input = conn.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            for (int n; (n = input.read(buf)) != -1;) {
                if (bytes.size() + n > max) throw new IOException("Response too large");
                bytes.write(buf, 0, n);
            }
            return bytes.toByteArray();
        }
    }

    private final class Run {
        final Network network;
        final CookieManager cookies;
        final SharedPreferences prefs;
        final PhoneStore store;
        final String config;
        volatile boolean stopped;
        volatile boolean transferring;

        Run(Network network, CookieManager cookies, SharedPreferences prefs) {
            this.network = network;
            this.cookies = cookies;
            this.prefs = prefs;
            config = prefs.getString("config", "");
            store = new PhoneStore(LibraryJob.this, prefs.getString("origin", ""), prefs.getString("uuid", ""), prefs.getInt("user", -1));
        }

        void notifyUi(String id, String status) {
            main.post(() -> { if (listener != null && config.equals(prefs.getString("config", null))) listener.changed(store.uuid, id, status); });
        }

        void check() throws InterruptedIOException {
            if (stopped || !config.equals(prefs.getString("config", null)) ||
                    (!prefs.getBoolean("background", true) && !MainActivity.visible)) throw new InterruptedIOException();
        }

        HttpURLConnection open(String path, long offset) throws IOException {
            check();
            String url = store.origin + "/api/" + path;
            HttpURLConnection conn = (HttpURLConnection) network.openConnection(new URL(url));
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Cache-Control", "no-cache, no-store");
            String cookie = cookies.getCookie(url);
            if (cookie != null) conn.setRequestProperty("Cookie", cookie);
            if (offset >= 0) {
                conn.setRequestProperty("Accept-Encoding", "identity");
                if (offset > 0) conn.setRequestProperty("Range", "bytes=" + offset + "-");
            }
            return conn;
        }

        byte[] get(String path, int max) throws IOException {
            HttpURLConnection conn = open(path, -1);
            try { return readResponse(conn, max); }
            finally { conn.disconnect(); }
        }

        JSONObject json(String path) throws IOException, JSONException {
            return new JSONObject(new String(get(path, 32 * 1024 * 1024), StandardCharsets.UTF_8));
        }

        void verify() throws IOException, JSONException {
            JSONObject response = json("profiles");
            JSONArray profiles = response.getJSONArray("profiles");
            for (int i = 0; i < profiles.length(); i++) {
                JSONObject profile = profiles.getJSONObject(i);
                if (response.getInt("active_id") == store.user && profile.getInt("id") == store.user
                        && store.uuid.equals(profile.optString("uuid")) && Boolean.FALSE.equals(profile.opt("is_child"))) return;
            }
            throw new InterruptedIOException("Profile changed");
        }

        boolean skip(String id) {
            return store.state.getBoolean("skip:" + id, false) || prefs.getStringSet("legacy", java.util.Collections.emptySet()).contains(id);
        }

        JSONObject watchSettings;
        Set<String> categories;
        final Set<String> languages = new LinkedHashSet<>();
        boolean comments;
        int limit;
        String metadataKey;

        void loadWatchPreferences() throws IOException, JSONException {
            if (watchSettings != null) return;
            JSONObject settings = json("settings").getJSONObject("settings");
            String profile = settings.optString("language", "en");
            String preferred = settings.optString("player_cc_lang", "profile");
            languages.add(preferred.equals("profile") ? profile : preferred);
            try {
                String subs = json("downloads/config").getJSONObject("settings").optString("sub_langs");
                for (String code : subs.split(",")) if (!code.trim().isEmpty()) languages.add(code.trim());
            } catch (IOException | JSONException unavailable) { check(); }
            languages.add(profile);
            verify();
            check();
            String mode = settings.optString("watch_show_comments");
            comments = mode.equals("auto") || mode.equals("scroll") || mode.equals("1");
            limit = settings.optInt("watch_comments_limit", 100);
            categories = SponsorBlock.categories(settings);
            metadataKey = "3:" + categories + ":" + (comments ? limit : 0) + ":" + languages;
            watchSettings = new JSONObject(settings, new String[]{"player_cc", "player_cc_lang", "language", "player_sub_size",
                "player_sub_color", "player_sub_bg", "keyboard_seek_seconds", "watch_show_related"});
            store.state.edit().putBoolean("comments", comments).putString("speed", settings.optString("player_speed", "1"))
                .putString("watchSettings", watchSettings.toString()).putStringSet("sponsorCategories", categories)
                .putString("speeds", settings.optString("player_speed_options", "[]")).apply();
            notifyUi("", "preferences");
        }

        void syncWatchData() throws IOException, JSONException {
            Set<String> ids = store.savedIds();
            ids.addAll(prefs.getStringSet("legacySaved", java.util.Collections.emptySet()));
            if (ids.isEmpty()) return;
            loadWatchPreferences();
            // Oldest attempts first so unavailable videos don't starve the rest of the library.
            ArrayList<String> pending = new ArrayList<>(ids);
            pending.sort(Comparator.comparingLong(id -> store.state.getLong("detailsAt:" + id, 0)));
            int budget = 12;
            for (String id : pending) {
                check();
                if (store.state.getBoolean("skip:" + id, false)) continue;
                long now = System.currentTimeMillis();
                if (metadataKey.equals(store.state.getString("detailsKey:" + id, null)) && store.state.getLong("retry:" + id, 0) > now) continue;
                if (budget-- == 0) break;
                syncDetails(id, null);
            }
        }

        static final long HOUR = 3600000L, DAY = 24 * HOUR;

        JSONObject snapshot(String id, JSONObject response) throws JSONException {
            JSONObject video = response.getJSONObject("video");
            JSONObject data = store.optional(id, ".details");
            for (String field : new String[]{"title", "description", "published_at", "views", "likes", "duration",
                    "channel_id", "channel_title", "channel_subscriber_count", "channel_playback_speed",
                    "channel_caption_mode", "channel_caption_language", "is_private", "local_source", "liked",
                    "tags", "status", "bucket", "in_history", "found_at", "show_from", "is_short"}) {
                if (video.has(field)) data.put(field, video.get(field));
            }
            JSONArray related = response.optJSONArray("related"), ids = new JSONArray();
            if (related != null) for (int i = 0; i < related.length(); i++) {
                JSONObject row = related.optJSONObject(i);
                if (row != null && row.optInt("is_short") != 1) ids.put(row.optString("video_id"));
            }
            return data.put("related", ids);
        }

        // A missing optional endpoint must not block other metadata, playback or the next transfer.
        void syncDetails(String id, JSONObject response) throws InterruptedIOException {
            long now = System.currentTimeMillis();
            boolean incomplete = false;
            String path = "videos/" + id;
            try {
                loadWatchPreferences();
                verify();
                if (response == null) response = json(path);
                JSONObject video = response.getJSONObject("video");
                if (!id.equals(video.getString("video_id"))) throw new IOException("Wrong video");
                JSONObject data = snapshot(id, response);
                boolean external = video.optInt("is_private") != 1 && video.optInt("local_source") != 1;
                try { data.put("bookmarks", json(path + "/bookmark").getJSONArray("bookmarks")); }
                catch (IOException | JSONException unavailable) { check(); }
                if (external) {
                    try {
                        JSONArray chapters = json(path + "/chapters").getJSONArray("chapters");
                        // The server also returns [] on extraction errors.
                        if (chapters.length() > 0 || !data.has("chapters")) data.put("chapters", chapters);
                    } catch (IOException | JSONException unavailable) { check(); incomplete = true; }
                    if (id.length() == 11 && !categories.isEmpty()) {
                        try {
                            check();
                            data.put("sponsorSegments", SponsorBlock.fetch(network, id, categories));
                        } catch (IOException | JSONException unavailable) { check(); incomplete = true; }
                    } else data.remove("sponsorSegments");
                } else {
                    data.remove("chapters");
                    data.remove("sponsorSegments");
                    data.remove("creators");
                    data.remove("subtitles");
                }
                saveWatchData(id, ".details", data);
                notifyUi(id, "details");
                if (external && comments && (store.state.getInt("limit:" + id, 0) != limit ||
                        store.file(id, ".comments").lastModified() < now - 7 * DAY)) {
                    try {
                        JSONObject result = new JSONObject(new String(get(path + "/comments?sort=top", 4 * 1024 * 1024), StandardCharsets.UTF_8));
                        result.getJSONArray("comments");
                        saveWatchData(id, ".comments", result);
                        store.state.edit().putInt("limit:" + id, limit).apply();
                    } catch (IOException | JSONException unavailable) { check(); incomplete = true; }
                }
                if (external) {
                    for (String field : new String[]{"creators", "playlists"}) {
                        try { data.put(field, json(path + "/" + field).getJSONArray(field)); }
                        catch (IOException | JSONException unavailable) { check(); }
                    }
                    try { cacheCaptions(id, path, data); }
                    catch (IOException | JSONException unavailable) { check(); }
                }
                String avatar = video.optString("channel_thumbnail", "");
                if (avatar.startsWith("https://")) avatar = "/api/img?u=" + Uri.encode(avatar);
                if (avatar.startsWith("/api/img?") && !store.file(id, ".avatar").exists()) {
                    try {
                        byte[] image = get(avatar.substring(5), 1024 * 1024);
                        verify();
                        synchronized (PhoneStore.class) {
                            check();
                            if (!store.state.getBoolean("skip:" + id, false)) PhoneStore.saveBytes(store.file(id, ".avatar"), image);
                        }
                    } catch (IOException | JSONException unavailable) { check(); }
                }
                saveWatchData(id, ".details", data);
            } catch (IOException | JSONException unavailable) { check(); incomplete = true; }
            synchronized (PhoneStore.class) {
                check();
                if (store.state.getBoolean("skip:" + id, false)) return;
                store.state.edit().putString("detailsKey:" + id, metadataKey).putLong("detailsAt:" + id, now)
                    .putLong("retry:" + id, now + (incomplete ? HOUR : DAY)).apply();
            }
            notifyUi(id, "details");
        }

        void cacheCaptions(String id, String path, JSONObject data) throws IOException, JSONException {
            JSONArray tracks = json(path + "/subtitles").getJSONArray("subtitles");
            if (tracks.length() == 0) return;
            LinkedHashSet<String> preferred = new LinkedHashSet<>();
            if ("language".equals(data.optString("channel_caption_mode"))) preferred.add(data.optString("channel_caption_language"));
            preferred.addAll(languages);
            JSONObject existing = store.optional(id, ".captions"), text = new JSONObject();
            JSONArray saved = new JSONArray();
            // shortcut: cache up to three preferred tracks, expand if profiles need more languages.
            int budget = 3;
            boolean changed = false;
            for (String code : preferred) {
                if (!code.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,79}")) continue;
                JSONObject match = null;
                for (int i = 0; i < tracks.length(); i++) {
                    JSONObject track = tracks.optJSONObject(i);
                    if (track == null) continue;
                    String lang = track.optString("lang");
                    if (!lang.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,79}")) continue;
                    if (code.equalsIgnoreCase(lang)) { match = track; break; }
                    if (match == null && code.split("-")[0].equalsIgnoreCase(lang.split("-")[0])) match = track;
                }
                if (match == null) continue;
                String lang = match.getString("lang");
                if (text.has(lang)) continue;
                if (budget-- == 0) break;
                String vtt = existing.optString(lang, "");
                if (vtt.isEmpty()) {
                    try { vtt = new String(get(path + "/subtitles/" + lang, 1024 * 1024), StandardCharsets.UTF_8); }
                    catch (IOException unavailable) { check(); continue; }
                    changed = true;
                }
                if (!vtt.startsWith("WEBVTT") && !vtt.startsWith("\ufeffWEBVTT")) continue;
                text.put(lang, vtt);
                saved.put(new JSONObject(match, new String[]{"lang", "label"}));
            }
            if (saved.length() > 0 && (changed || text.length() != existing.length())) {
                saveWatchData(id, ".captions", text);
            }
            if (saved.length() > 0) data.put("subtitles", saved);
        }

        void saveWatchData(String id, String suffix, JSONObject data) throws IOException, JSONException {
            verify();
            synchronized (PhoneStore.class) {
                check();
                if (store.state.getBoolean("skip:" + id, false)) throw new IOException("Removed");
                PhoneStore.save(store.file(id, suffix), data.toString());
            }
        }

        boolean sync() {
            boolean failed = false;
            try {
                if (!json("auth/status").getBoolean("authenticated")) throw new InterruptedIOException();
                verify();
                try {
                    JSONObject channels = json("channels");
                    int count = channels.getJSONArray("channels").length();
                    verify();
                    check();
                    synchronized (PhoneStore.class) { PhoneStore.save(new File(store.dir, "channels.json"), channels.toString()); }
                    store.state.edit().putInt("count", count).apply();
                    notifyUi("", "channels");
                } catch (InterruptedIOException e) { throw e; }
                catch (IOException | JSONException e) { failed = true; }
                JSONObject response = json("downloads");
                if (!"mine".equals(response.getString("scope"))) throw new IOException("Wrong scope");
                JSONArray rows = response.getJSONArray("downloads");
                for (int i = 0; response.getBoolean("enabled") && i < rows.length(); i++) {
                    check();
                    JSONObject row = rows.getJSONObject(i);
                    String id = row.getString("video_id");
                    if (row.getInt("user_id") != store.user || !PhoneStore.ID.matcher(id).matches() || !"done".equals(row.getString("status"))
                            || skip(id) || store.saved(id) || (!prefs.getBoolean("auto", true) && !store.state.getBoolean("manual:" + id, false))) continue;
                    try {
                        verify();
                        JSONObject details = copy(id, row);
                        if (details == null) continue;
                        notifyUi(id, "ready");
                        DownloadProgress.clear(LibraryJob.this);
                        transferring = false;
                        syncDetails(id, details);
                    } catch (InterruptedIOException e) { throw e; }
                    catch (IOException | JSONException e) {
                        failed = true;
                        notifyUi(id, "failed");
                        if (new android.os.StatFs(store.dir.getPath()).getAvailableBytes() < 64L * 1024 * 1024) break;
                    } finally {
                        if (transferring) DownloadProgress.clear(LibraryJob.this);
                        transferring = false;
                    }
                }
                try { syncWatchData(); }
                catch (IOException | JSONException unavailable) { check(); }
                check();
                store.state.edit().putLong("lastSync", System.currentTimeMillis()).apply();
            } catch (InterruptedIOException e) {
                failed = e instanceof java.net.SocketTimeoutException;
                return !stopped && failed;
            }
            catch (IOException | JSONException | RuntimeException e) { failed = true; }
            finally {
                if (!stopped && config.equals(prefs.getString("config", null))) {
                    store.state.edit().putString("error", failed ? "Some items could not sync. Check connection and phone storage, then retry." : "").apply();
                    notifyUi("", "done");
                }
            }
            return failed;
        }

        JSONObject copy(String id, JSONObject row) throws IOException, JSONException {
            long expected = row.optLong("size_bytes", 0);
            File part = store.file(id, ".part"), resume = store.file(id, ".resume");
            String version = row.optString("finished_at", "") + ":" + expected;
            long offset = 0;
            if (part.length() > 0 && part.length() < expected && resume.exists()) {
                try { if (version.equals(PhoneStore.read(resume).getString("version"))) offset = part.length(); }
                catch (IOException | JSONException ignored) { /* Restart incomplete transfer. */ }
            }
            if (!store.dir.isDirectory() && !store.dir.mkdirs()) throw new IOException("Storage unavailable");
            // Do not reclaim other apps' caches or consume Android's low-storage reserve.
            if (expected - offset > new android.os.StatFs(store.dir.getPath()).getAvailableBytes() - 64L * 1024 * 1024) throw new IOException("Storage full");
            String path = "videos/" + id;
            HttpURLConnection conn = open(path + "/stream", offset);
            String type;
            long bytes;
            try {
                int code = conn.getResponseCode();
                if (code == 200) offset = 0;
                else if (code != 206 || offset == 0 || !("bytes " + offset + "-" + (expected - 1) + "/" + expected).equals(conn.getHeaderField("Content-Range"))) {
                    throw new IOException("Unexpected range");
                }
                type = String.valueOf(conn.getContentType()).split(";")[0];
                if (!type.equals("video/mp4") && !type.equals("video/webm")) throw new IOException("Unexpected format");
                long length = conn.getContentLengthLong();
                if (expected <= 0) expected = length;
                if (expected <= 0 || (length >= 0 && length != expected - offset)) throw new IOException("Invalid size");
                bytes = offset;
                check();
                transferring = true;
                DownloadProgress progress = new DownloadProgress(LibraryJob.this, row.getString("title"));
                progress.update(bytes, expected);
                notifyUi(id, "Saving to phone · " + (int) (bytes * 100.0 / expected) + "%");
                long last = SystemClock.elapsedRealtime();
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part, offset > 0)) {
                    PhoneStore.save(resume, new JSONObject().put("version", version).toString());
                    byte[] buffer = new byte[128 * 1024];
                    for (int n; (n = in.read(buffer)) != -1;) {
                        check();
                        if (skip(id)) return null;
                        bytes += n;
                        if (bytes > expected) throw new IOException("Oversize");
                        out.write(buffer, 0, n);
                        long now = SystemClock.elapsedRealtime();
                        if (now - last >= 750 || bytes == expected) {
                            progress.update(bytes, expected);
                            notifyUi(id, "Saving to phone · " + (int) (bytes * 100.0 / expected) + "%");
                            last = now;
                        }
                    }
                }
                if (bytes != expected || part.length() != expected) throw new IOException("Incomplete file");
            } finally { conn.disconnect(); }
            JSONObject response = json(path);
            JSONObject video = response.getJSONObject("video");
            if (!id.equals(video.getString("video_id"))) throw new IOException("Wrong video");
            long observed = System.currentTimeMillis();
            String thumb = row.optString("thumbnail", "");
            if (thumb.startsWith("https://")) thumb = "/api/img?u=" + Uri.encode(thumb);
            if (thumb.startsWith("/api/img?")) {
                try {
                    byte[] art = get(thumb.substring(5), 3 * 1024 * 1024);
                    try (FileOutputStream stream = new FileOutputStream(store.file(id, ".image"))) { stream.write(art); }
                } catch (IOException ignored) { /* Optional artwork. */ }
            }
            verify();
            synchronized (PhoneStore.class) {
                check();
                if (skip(id)) return null;
                JSONObject base = new JSONObject().put("observedAt", observed).put("position", video.opt("watch_position"))
                    .put("duration", video.opt("watch_duration")).put("watched", video.optInt("watched") == 1);
                JSONObject item = new JSONObject().put("id", id).put("title", row.getString("title")).put("channel", row.optString("channel_title"))
                    .put("channelId", row.optString("channel_id")).put("thumbnail", thumb).put("type", type).put("bytes", bytes)
                    .put("finishedAt", row.opt("finished_at")).put("manual", store.state.getBoolean("manual:" + id, false)).put("base", base);
                if (!part.renameTo(store.file(id, ".media"))) throw new IOException("Could not finish copy");
                PhoneStore.save(store.file(id, ".meta"), item.toString());
                new android.util.AtomicFile(resume).delete();
                try { PhoneStore.save(store.file(id, ".details"), snapshot(id, response).toString()); }
                catch (IOException | JSONException ignored) { /* Backfill after the media is safe. */ }
                return response;
            }
        }
    }
}