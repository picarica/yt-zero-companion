# YT Zero Companion

YT Zero Companion is an unofficial Android app for your self-hosted [YT Zero](https://github.com/Pelski/ytzero) server. Stream videos, watch in picture-in-picture (PiP), or browse your feed and play saved videos offline.

## Install and connect

[Install with Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/picarica/yt-zero-companion) to track updates, or [download the signed APK](https://github.com/picarica/yt-zero-companion/releases/latest). You’ll need Android 9 or newer and an up-to-date Android System WebView. To keep downloads and unsynced progress, install updates without uninstalling the app.

Enter your server’s HTTPS address, such as `https://video.example.org:8443`, without a path or credentials. Tap **Connect** and sign in with your YT Zero account. Android must trust the server’s certificate.

## What Companion adds to stock YT Zero

[Stock YT Zero 2026.12.6](https://github.com/Pelski/ytzero/tree/b185364) already supports server downloads, browser PiP, audio mode and SponsorBlock. Companion adds native Android controls and keeps a separate library **on your phone**, so you can watch without reaching your server.

### Android playback in the built-in player

- **Native PiP:** Tap **PiP** to watch over Companion, the home screen or other apps. Expand to return to Watch without restarting, or close to stop.
- **Fullscreen:** Rotate to landscape by default. Turn off **Force landscape in fullscreen** under **Companion settings → Playback** to follow your phone’s rotation settings.
- **Background playback:** Keep listening in other apps or with the screen locked, even from fullscreen. Pressing Home doesn’t start PiP.
- **Android media controls:** Play, pause, stop, seek or skip 10 seconds. Disconnecting headphones pauses playback.
- **Touch controls:** Tap to toggle controls. Double-tap left or right to seek 10 seconds. Keep tapping to skip farther and see the total.
- **Source selection:** Prefer phone copies even online, or choose **Use server player**.
- **Connection loss:** Switch automatically to an available phone copy at the same position, even when paused or in PiP.

### Phone downloads and background sync

- **Automatic copies:** Enable downloads in your YT Zero profile. By default, Companion copies **all completed downloads**, including your existing library.
- **Manual saves:** Turn off **Companion settings → Downloads → Copy all server downloads** to choose individual videos. **Save to phone** asks the server to prepare missing files.
- **Combined library:** Search Downloads, filter by **On phone** or **On server**, and spot both badges on video cards.
- **Sync schedule:** Refresh subscriptions and copy videos every 15, 30, 60 or 180 minutes as Android allows, or tap **Sync now**.
- **Transfer limits:** The default is every 30 minutes on unmetered Wi-Fi. Optionally require charging. Transfers avoid roaming and check free space.
- **Transfer controls:** Track progress in the app and Android notifications, cancel or retry copies, and resume interrupted transfers when supported.
- **Sync status:** Check storage use, subscription count, last sync, pending progress and background restrictions. The Downloads tab flags errors and conflicts.
- **Independent copies:** Delete either copy without losing the other. Removed phone copies stay excluded from automatic sync until you save them again.

### What works offline

- **Feed:** Keep your layout, sort order, day groups, top channels, tag filters, **Continue watching** and **Scheduled** sections for saved videos.
- **Subscriptions and search:** Browse synced channels, see how many videos you’ve saved per channel, and search by title or channel.
- **Library:** Browse history, liked videos, bookmarks, playlists and related videos from your phone copies.
- **Watch details:** View thumbnails, descriptions, creators, tags, dates and counts for views, likes and subscribers. Sync fills in missing details without recopying videos.
- **Audio mode:** Switch between video and audio on the same file without losing your place. Keep your profile and channel speed preferences.
- **Captions and chapters:** Use up to three saved subtitle tracks. Jump to bookmarks and chapters, including chapters detected from description timestamps.
- **Comments:** When enabled, read and sort the first batch of top comments and replies. Tap timestamps to jump through the video.
- **SponsorBlock:** See timeline markers, skip selected categories, pause skipping or disable individual segments. Offline skips don’t upload statistics.

### Watch progress and cleanup

- **Two-way sync:** Reconnect automatically or tap **Reconnect**. With the app open, sync history, watched status and resume positions, including rewinds. Incognito playback leaves progress unchanged.
- **Conflicts:** If both positions changed, the newer one wins when identifiable. Otherwise, compare playback positions and choose **Phone**, **Server** or **Decide later**.
- **Watched cleanup:** Follow the server’s policy or set a phone delay of 1 hour to 30 days, or **Never**. Cleanup skips pinned and protected videos, active playback and unsynced changes.

### Phone settings and profiles

- **Bottom navigation:** Choose and reorder one to five tabs, toggle labels and hide the bar during playback.
- **Display:** Scale the interface from 100% to 130%, enable larger player controls, or use high-contrast **E-ink light mode** with reduced motion and unchanged video colors.
- **Profiles and servers:** Search Companion settings, change servers and keep preferences and private downloads separate per server and profile. Signing out locks the library without deleting it.

**Limits:** Android playback controls don’t apply to third-party embeds. Only the last signed-in non-child profile can open its library offline. Saved MP4 or WebM files must play on your phone. Live streams, transcoding and server actions need a connection.

## How it works

The APK bundles a React and TypeScript interface built with Vite. WebView loads it locally and uses your session cookies to call the server’s `/api/` endpoints over HTTPS. No server patch or API key is needed.

Native Java code handles private storage, background downloads, media controls, and picture-in-picture. The [companion guide](GUIDE.md) covers settings, sync conflicts, and building from source.