# YT Zero Companion guide

An unofficial Android app for a self-hosted YT Zero server. The APK bundles the React interface and shared modules from [Pelski/ytzero](https://github.com/Pelski/ytzero/tree/b185364) **2026.12.6** (`b185364`). It adds mobile navigation, a phone library, local playback, and progress sync. It does not include a server or require a server patch.

## Install and connect

[Install with Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/picarica/yt-zero-companion) to track updates, or [download the signed APK and SHA-256 checksum from Releases](https://github.com/picarica/yt-zero-companion/releases/latest).

1. Use Android 9 (API 28) or later with an up-to-date Android System WebView. Open the signed APK on the device to install or update the app. Updates must use the same signing key. Uninstalling an older build **erases its downloads and unsynced progress**.
2. Enter your **trusted HTTPS server origin**, for example `https://video.example.org` or `https://video.example.org:8443`. Use a certificate trusted by Android. Paths, plain HTTP, and credentials in the address are not supported. The server must expose YT Zero’s `/api/` at that origin.
3. Sign in with YT Zero. The app uses the server’s own session cookies, not a stored copy of your password. Sign in once online before going offline. Password login was tested; external sign-in redirects, browser-based SSO, and passkeys are not supported workflows in this WebView.
4. Open **Companion settings** from the profile menu, Settings or the offline Feed. Search or choose a category. **App appearance** controls text size and E-ink mode. The server UI controls the video grid, including portrait. **Navigation** lets you show, hide and reorder one to five bottom tabs. **Playback** controls the preferred source, large controls and background playback. **Downloads** manages phone copies and cleanup. **Sync** sets the background interval and network and charging requirements. Changes are saved for this profile on this phone, not to the server.
5. **Change server** is available under **Companion settings → Sync** and on the login screen. Changing servers does not log you out of the old one.

## Save and watch

- **Feed controls:** Tap the logo to return to the Feed. If already there, it scrolls to the top and reloads the feed, tags, Scheduled, Continue watching and subscription status from the server. The refresh arrow on the right asks YT Zero to check channels for new uploads. Offline, the arrow becomes **Reconnect**. For phone transfers and watch progress use **Downloads → Sync now**.
- Enable **Downloads → Configuration** for your profile. **Copy all server downloads** defaults to **on**: the first sync can copy your entire existing completed library, including manual and automatic downloads. The server controls selection and quality. There is no separate phone quota. Android low-storage checks still apply. Disable this option to save only videos you select with **Save to phone**. Only an explicit save can request a new download from the server.
- **Sync in background** uses Android jobs to read followed channels and copy completed files for the active profile, by default on unmetered Wi-Fi about every 30 minutes. Android can delay jobs for battery, network, or background-use restrictions. **Sync now** requests a check subject to those conditions. Sign in again if the session expires. Interrupted transfers resume using byte ranges where possible.
- Allow **Download notifications** to see a progress bar, percentage and bytes while a video copies to the phone. Server preparation is a separate step. You can change notification access in **Companion settings → Downloads**. Denying permission does not stop transfers.
- Turn on **Companion settings → App appearance → E-ink light mode** for a white background, high-contrast controls and reduced motion. The video itself is unchanged.
- Tap the video to show or hide controls. Double-tap right to skip 10 seconds or left to rewind 10 seconds. Each additional quick tap on the same side skips another 10 seconds. Use the play/pause button to pause.
- **Companion settings → Playback → Force landscape in fullscreen** is on by default. Tap fullscreen to rotate to landscape, then tap it again or press **Back** to restore normal rotation. Turn this off to follow your phone’s rotation settings in fullscreen too.
- Manual and automatic transfers save watch details per video. The player can show the title, channel and collaborators, subscriber count, tags, description, views, likes and liked state, date, bookmarks, playlists, chapters, and up to three available WebVTT tracks. The profile's playback speed and channel overrides apply. The headphone button switches to audio on the same saved file. Missing details don't prevent playback. Existing downloads get backfilled in batches of up to 12 per sync, without recopying the media.
- Enable **SponsorBlock** and choose categories in your profile while online. During sync the phone uses the same four-character SHA-256 prefix lookup as yt-dlp, directly against [SponsorBlock](https://sponsor.ajay.app/), without sending your YT Zero cookies. The phone checks the exact video ID and skips only enabled categories. The original video stays intact. The timeline, segment switches, pause skipping, and automatic skips work without network access. No offline skip statistics are uploaded.
- Enable **Comments** in the profile's watch settings. The server provides the first batch of top comments at the profile's limit, including replies, likes and tappable timestamps. Sorting reorders saved threads only; commenter photos and further pages aren't downloaded. Sync can cause server lookups, including yt-dlp for comments and subtitles. Chapters come from the server with a fallback to timestamps in the description. Counts, comments and other details are snapshots, not live updates.
- **Downloads** lists phone and server copies together. **Play on phone** opens a completed phone copy directly. Removing it also removes its saved comments, not the server file. It stays excluded until you explicitly save it again. Server deletion does not delete your phone copy.
- **Companion settings → Playback → Prefer phone copy** is on by default. Check **Phone** or **Server** next to the title to see which copy is in use. If a download finishes while you’re streaming, Companion switches to the phone copy at your current position. If the connection drops, only a completed phone copy can take over.
- **Use server player** appears at the top right while watching a phone copy online. It syncs pending progress before switching to the server for this video without changing your preference. If sync fails, you stay on the phone copy. Resolve any **Choose progress** prompt before switching. Watch Together rooms also use the server while online.
- **Remove watched phone-local copies** covers manual and automatic saves, whether you finish playback or choose **Mark as watched** on any device. Like the web player, playing 90% of a video longer than 30 seconds also counts. The grace period starts at the latest server history entry, or the download finish time for a bulk mark with no history. Marking a video unwatched cancels removal.
- New profiles use the server’s **Downloads → Configuration → Storage and cleanup** settings. **Keep downloads** or disabling **Remove after watching** prevents cleanup. Pins, protected playlists and protected likes are respected. In **Companion settings → Downloads → Storage and cleanup**, turn off **Use server settings** to set **Custom phone delay** with the slider or type the exact hours (up to 30 days; 0 = **Never**). Switching back to the server delay preserves the custom value. Cleanup checks during online progress refreshes with the app open, not while closed. Active playback, pending changes and conflicts wait until a later sync. Phone cleanup never requests server deletion.
- Tap the video player’s **PiP** button once to open Android picture-in-picture. Browse Companion, go Home, or switch apps with the same floating video. Tap the window for Android’s controls, expand to return to Watch, or close with **×**. Opening another video replaces it.
- **Home**, switching apps and locking the screen never start PiP. With **Background playback** on, the same player keeps playing with Android media controls, even from fullscreen. A paused video stays paused. Leaving Watch or dismissing Android PiP stops playback. This works with Companion’s own video/audio elements, not third-party embeds. Removing the task or force-stopping the app ends playback.
- **Continue watching** shows the three most recent in-progress videos in the Feed. Tap **Show more** to see the rest (up to 20). Even with **Keep watched videos in feed** on, these videos stay in Continue watching instead of appearing again in the chronological grid.
- Offline, **Feed** uses the same Continue watching, Scheduled and day sections as the online Feed, limited to playable phone copies. Open the Feed online once to save your profile's layout and sort order. With **Day dividers in feed** enabled, the past week is grouped by publication or first-seen date in the server's time zone. Older videos appear under **Earlier**. **Downloads** still lists all phone copies.
- Search, channel pages, tag filters and the configured bottom tabs work offline. **Subscriptions** shows the last synced channel list. Tap the refresh icon to reconnect. Offline playback requires a device-compatible MP4 or WebM. Live streams, server actions and transcoding require a connection.
- New files and channel snapshots live in private Android storage. Existing 0.1.0 IndexedDB copies remain playable without redownloading. Library metadata and checkpoints remain in WebView local storage. Storage is scoped to the server origin and profile UUID. Only the last signed-in non-child profile with a stable UUID can open its library offline. Logging out locks access without deleting files. A remote session revocation cannot be detected until the app reconnects. Use a device lock; this is not a separately encrypted vault. Clearing app data or uninstalling removes all local copies.

## How progress is reconciled

The phone records local playback positions and times. On reconnect it verifies the active profile and reads the current server position. An unchanged server accepts a pending phone position, including a rewind. Matching positions need no repeat write. With no pending change, a refresh imports server progress.

When both positions changed, the app compares the phone sample time with a fresh matching YT Zero history visit. A clearly newer event wins, **not the larger position**. YT Zero’s `watched_at` dates a visit, not each seek. The server does not offer a conditional progress write, so this is a best-effort comparison, not a guarantee against simultaneous edits. Keep clocks synchronized and avoid playing the same video on two devices at once.

Missing, old, too-close, or untrusted timestamps trigger **Choose progress** instead of a silent overwrite. Choose **Phone** or **Server**, or **Decide later** to preserve both positions. The app checks the server again before applying a choice. Use **Sync now** in **Downloads** for a manual refresh. Progress reconciliation needs the app open and is independent of the read-only background job.

## Build from source

Tested with JDK 21, Bun 1.4.5, Android SDK Platform 36 and Build Tools 36.0.0. Set `JAVA_HOME` and `ANDROID_HOME` and put Bun on `PATH`. From the repository root:

```sh
(cd ui && bun install --frozen-lockfile && bun run typecheck && bun run check:css && bun test)
./gradlew :app:lint :app:assembleDebug :app:assembleRelease
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Gradle builds the UI with `bun run build:android` and bundles `ui/dist`. The release output at `app/build/outputs/apk/release/app-release-unsigned.apk` needs signing. To sign your own release with an existing private keystore outside this checkout:

```sh
tools="$ANDROID_HOME/build-tools/36.0.0"
"$tools/apksigner" sign --ks "$KEYSTORE" --out yt-zero-companion.apk \
  app/build/outputs/apk/release/app-release-unsigned.apk
"$tools/apksigner" verify --verbose --print-certs yt-zero-companion.apk
```

Keep the signing key and password private and backed up. Debug and release signatures are different. No server address, fixture certificates, or signing secrets are needed to build the app.

## License

The bundled frontend, shared modules, and companion code use the [Unlicense](LICENSE). Third-party dependencies retain their respective licenses.