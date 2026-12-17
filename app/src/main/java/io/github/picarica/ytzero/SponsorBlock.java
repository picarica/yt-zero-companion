package io.github.picarica.ytzero;

import android.net.Network;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

final class SponsorBlock {
    static Set<String> categories(JSONObject settings) {
        Set<String> selected = new LinkedHashSet<>();
        if ("1".equals(settings.optString("sponsorblock_enabled"))) {
            try {
                JSONArray values = new JSONArray(settings.optString("sponsorblock_categories", "[\"sponsor\"]"));
                for (int i = 0; i < values.length(); i++) {
                    String category = values.optString(i);
                    if (category.matches("sponsor|selfpromo|interaction|intro|outro|preview|music_offtopic|filler")) selected.add(category);
                }
            } catch (JSONException ignored) { /* Invalid settings must not opt in. */ }
        }
        return selected;
    }

    // Same four-character SHA-256 lookup as yt-dlp. Never use the server's cookie-bearing connection.
    static JSONArray fetch(Network network, String id, Set<String> categories) throws IOException, JSONException {
        byte[] hash;
        try { hash = MessageDigest.getInstance("SHA-256").digest(id.getBytes(StandardCharsets.US_ASCII)); }
        catch (NoSuchAlgorithmException e) { throw new IOException(e); }
        String prefix = String.format(Locale.ROOT, "%02x%02x", hash[0], hash[1]);
        URL url = new URL("https://sponsor.ajay.app/api/skipSegments/" + prefix + "?service=YouTube&categories="
            + Uri.encode(new JSONArray(categories).toString()) + "&actionTypes=" + Uri.encode("[\"skip\"]"));
        HttpURLConnection conn = (HttpURLConnection) network.openConnection(url);
        conn.setInstanceFollowRedirects(false);
        conn.setUseCaches(false);
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(10000);
        try {
            if (conn.getResponseCode() == 404) return new JSONArray();
            JSONArray matches = new JSONArray(new String(LibraryJob.readResponse(conn, 2 * 1024 * 1024), StandardCharsets.UTF_8));
            for (int i = 0; i < matches.length(); i++) {
                JSONObject match = matches.getJSONObject(i);
                if (!id.equals(match.optString("videoID"))) continue;
                JSONArray rows = match.getJSONArray("segments"), result = new JSONArray();
                for (int j = 0; j < rows.length(); j++) {
                    JSONObject row = rows.optJSONObject(j);
                    if (row == null || !categories.contains(row.optString("category")) || !"skip".equals(row.optString("actionType"))) continue;
                    JSONArray times = row.optJSONArray("segment");
                    if (times == null || times.length() != 2 || !(times.opt(0) instanceof Number) || !(times.opt(1) instanceof Number)
                        || times.getDouble(0) < 0 || times.getDouble(1) <= times.getDouble(0)) continue;
                    result.put(new JSONObject(row, new String[]{"segment", "actionType", "category", "UUID", "videoDuration"}));
                }
                return result;
            }
            return new JSONArray();
        } finally { conn.disconnect(); }
    }
}