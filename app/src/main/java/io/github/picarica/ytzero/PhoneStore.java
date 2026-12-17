package io.github.picarica.ytzero;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.AtomicFile;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Private mirror. The document only gets an unguessable, revocable URL for the active account. */
final class PhoneStore {
    static final Pattern ID = Pattern.compile("[a-zA-Z0-9_-]{1,128}");
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d+)-(\\d*)");
    final File dir;
    final SharedPreferences state;
    final String origin, uuid;
    final int user;
    final String prefix = "/.phone/" + UUID.randomUUID() + "/";

    PhoneStore(Context context, String origin, String uuid, int user) {
        this.origin = origin;
        this.uuid = uuid;
        this.user = user;
        String scope = UUID.nameUUIDFromBytes((origin + "\n" + uuid).getBytes(StandardCharsets.UTF_8)).toString();
        dir = new File(context.getFilesDir(), scope);
        state = context.getSharedPreferences(scope, Context.MODE_PRIVATE);
    }

    File file(String id, String suffix) {
        if (!ID.matcher(id).matches()) throw new IllegalArgumentException("Invalid video ID");
        return new File(dir, id + suffix);
    }

    static void save(File file, String json) throws IOException {
        saveBytes(file, json.getBytes(StandardCharsets.UTF_8));
    }

    static void saveBytes(File file, byte[] bytes) throws IOException {
        AtomicFile atomic = new AtomicFile(file);
        FileOutputStream out = atomic.startWrite();
        try {
            out.write(bytes);
            atomic.finishWrite(out);
        } catch (IOException e) {
            atomic.failWrite(out);
            throw e;
        }
    }

    static JSONObject read(File file) throws IOException, JSONException {
        return new JSONObject(new String(new AtomicFile(file).readFully(), StandardCharsets.UTF_8));
    }

    boolean saved(String id) {
        try {
            long size = file(id, ".media").length();
            return size > 0 && read(file(id, ".meta")).getLong("bytes") == size;
        } catch (IOException | JSONException e) { return false; }
    }

    void remove(String id) throws IOException {
        synchronized (PhoneStore.class) {
            state.edit().putBoolean("skip:" + id, true).apply();
            state.edit().remove("retry:" + id).remove("detailsAt:" + id).remove("detailsKey:" + id).remove("limit:" + id).apply();
            for (String ext : new String[]{".media", ".meta", ".part", ".image", ".resume", ".details", ".comments", ".avatar", ".captions"}) {
                File f = file(id, ext);
                if (f.exists() && !f.delete()) throw new IOException("Could not remove phone file");
            }
        }
    }

    Set<String> savedIds() {
        Set<String> ids = new LinkedHashSet<>();
        File[] list = dir.listFiles((d, name) -> name.endsWith(".meta"));
        if (list != null) for (File f : list) {
            String id = f.getName().substring(0, f.getName().length() - 5);
            if (ID.matcher(id).matches() && saved(id)) ids.add(id);
        }
        return ids;
    }

    JSONObject optional(String id, String suffix) {
        File f = file(id, suffix);
        if (f.exists()) try { return read(f); }
        catch (IOException | JSONException ignored) { /* A bad sidecar must not hide the rest. */ }
        return new JSONObject();
    }

    private JSONObject details(String id) throws IOException, JSONException {
        synchronized (PhoneStore.class) {
            if (state.getBoolean("skip:" + id, false)) throw new IOException("Removed");
            JSONObject data = new JSONObject().put("speed", state.getString("speed", "1"))
                .put("speeds", state.getString("speeds", "[]"));
            JSONObject video = optional(id, ".details");
            data.put("video", video).put("settings", new JSONObject(state.getString("watchSettings", "{}")))
                .put("avatar", file(id, ".avatar").exists());
            boolean external = video.optInt("is_private") != 1 && video.optInt("local_source") != 1;
            Set<String> selected = state.getStringSet("sponsorCategories", java.util.Collections.emptySet());
            JSONArray segments = video.optJSONArray("sponsorSegments");
            video.remove("sponsorSegments");
            if (external && segments != null && !selected.isEmpty()) {
                JSONArray enabled = new JSONArray();
                for (int i = 0; i < segments.length(); i++) {
                    JSONObject row = segments.optJSONObject(i);
                    if (row != null && selected.contains(row.optString("category"))) enabled.put(row);
                }
                data.put("segments", enabled);
            }
            if (external && state.getBoolean("comments", false)) {
                data.put("commentsEnabled", true);
                data.put("comments", optional(id, ".comments").optJSONArray("comments"));
            }
            if (external) data.put("subtitles", video.optJSONArray("subtitles"));
            return data;
        }
    }

    // Keep the feed separate from playback checkpoints and large comment threads.
    private JSONObject catalog() throws JSONException {
        JSONObject result = new JSONObject();
        synchronized (PhoneStore.class) {
            File[] files = dir.listFiles((d, name) -> name.endsWith(".details"));
            if (files != null) for (File f : files) {
                String id = f.getName().substring(0, f.getName().length() - 8);
                if (!ID.matcher(id).matches() || state.getBoolean("skip:" + id, false)) continue;
                JSONObject summary = new JSONObject(optional(id, ".details"), new String[]{"published_at", "found_at", "show_from",
                    "duration", "views", "is_short", "tags", "channel_subscriber_count",
                    "liked", "status", "bucket", "in_history", "bookmarks", "playlists", "channel_id", "channel_title", "title"});
                result.put(id, summary.put("avatar", file(id, ".avatar").exists()));
            }
        }
        return result;
    }

    private JSONObject index() throws JSONException {
        JSONArray files = new JSONArray();
        synchronized (PhoneStore.class) {
            File[] list = dir.listFiles((d, name) -> name.endsWith(".meta"));
            if (list != null) for (File f : list) {
                try {
                    JSONObject item = read(f);
                    if (file(item.getString("id"), ".media").length() == item.getLong("bytes")) files.put(item);
                } catch (IOException | JSONException ignored) { /* Repaired next sync. */ }
            }
        }
        return new JSONObject().put("files", files).put("lastSync", state.getLong("lastSync", 0))
            .put("error", state.getString("error", "")).put("count", state.getInt("count", 0));
    }

    WebResourceResponse serve(String path, String range) {
        if (!path.startsWith(prefix)) return null;
        String name = path.substring(prefix.length());
        Map<String,String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("Cross-Origin-Resource-Policy", "same-origin");
        headers.put("X-Content-Type-Options", "nosniff");
        try {
            if (name.startsWith("watch/") && ID.matcher(name.substring(6)).matches()) {
                byte[] json = details(name.substring(6)).toString().getBytes(StandardCharsets.UTF_8);
                return new WebResourceResponse("application/json", "UTF-8", 200, "OK", headers, new ByteArrayInputStream(json));
            }
            if (name.equals("catalog")) {
                byte[] json = catalog().toString().getBytes(StandardCharsets.UTF_8);
                return new WebResourceResponse("application/json", "UTF-8", 200, "OK", headers, new ByteArrayInputStream(json));
            }
            if (name.startsWith("avatar/")) {
                String id = name.substring(7);
                if (!ID.matcher(id).matches() || state.getBoolean("skip:" + id, false)) return null;
                return new WebResourceResponse("image/jpeg", null, 200, "OK", headers, new FileInputStream(file(id, ".avatar")));
            }
            if (name.startsWith("captions/")) {
                String[] parts = name.split("/");
                if (parts.length != 3 || !ID.matcher(parts[1]).matches() || !ID.matcher(parts[2]).matches()) return null;
                synchronized (PhoneStore.class) {
                    if (state.getBoolean("skip:" + parts[1], false)) return null;
                    byte[] vtt = read(file(parts[1], ".captions")).getString(parts[2]).getBytes(StandardCharsets.UTF_8);
                    return new WebResourceResponse("text/vtt", "UTF-8", 200, "OK", headers, new ByteArrayInputStream(vtt));
                }
            }
            if (name.equals("index") || name.equals("channels")) {
                byte[] json = name.equals("index") ? index().toString().getBytes(StandardCharsets.UTF_8)
                    : new AtomicFile(new File(dir, "channels.json")).readFully();
                return new WebResourceResponse("application/json", "UTF-8", 200, "OK", headers, new ByteArrayInputStream(json));
            }
            boolean art = name.startsWith("image/");
            String id = art ? name.substring(6) : name;
            if (!ID.matcher(id).matches() || !saved(id)) return null;
            if (art) return new WebResourceResponse("image/jpeg", null, 200, "OK", headers, new FileInputStream(file(id, ".image")));
            String mime = read(file(id, ".meta")).getString("type");
            File movie = file(id, ".media");
            long size = movie.length(), start = 0, end = size - 1;
            headers.put("Accept-Ranges", "bytes");
            if (range != null) {
                Matcher m = RANGE.matcher(range);
                if (!m.matches()) return null;
                start = Long.parseLong(m.group(1));
                if (!m.group(2).isEmpty()) end = Math.min(end, Long.parseLong(m.group(2)));
                if (start > end) return null;
                headers.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
            }
            long length = end - start + 1;
            headers.put("Content-Length", Long.toString(length));
            FileInputStream stream = new FileInputStream(movie);
            // WebView validates ranges against available() and seeks before reading a 206.
            long offset = start;
            return new WebResourceResponse(mime, null, range == null ? 200 : 206, range == null ? "OK" : "Partial Content", headers,
                new FilterInputStream(stream) {
                    long left = length;
                    boolean positioned;
                    private void position() throws IOException {
                        if (!positioned) {
                            stream.getChannel().position(offset);
                            positioned = true;
                        }
                    }
                    @Override public int read(byte[] b, int off, int len) throws IOException {
                        position();
                        if (len == 0) return 0;
                        if (left <= 0) return -1;
                        int n = super.read(b, off, (int) Math.min(len, left));
                        if (n > 0) left -= n;
                        return n;
                    }
                    @Override public int read() throws IOException { position(); return left-- > 0 ? super.read() : -1; }
                });
        } catch (IOException | JSONException | NumberFormatException unavailable) { return null; }
    }
}