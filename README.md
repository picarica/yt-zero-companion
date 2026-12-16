# YT Zero Companion for Android

An unofficial Android app for a self-hosted YT Zero server. The APK bundles the React interface and shared modules from [Pelski/ytzero](https://github.com/Pelski/ytzero/tree/b185364) **2026.12.6** (`b185364`). It adds mobile navigation, a phone library, local playback, and progress sync. It does not include a server or require a server patch.

## Install and connect

[Download the signed APK (0.1.0)](https://github.com/picarica/yt-zero-companion/raw/refs/heads/downloads/yt-zero-companion-0.1.0.apk) · [SHA-256 checksum](https://github.com/picarica/yt-zero-companion/blob/downloads/yt-zero-companion-0.1.0.apk.sha256)

1. Use Android 9 (API 28) or later with an up-to-date Android System WebView. Install the signed APK on the device, or run `adb install -r yt-zero-companion-0.1.0.apk` from the directory containing it. Updates must use the same signing key. Uninstalling an older build **erases its downloads and unsynced progress**.
2. Enter your **trusted HTTPS server origin**, for example `https://video.example.org` or `https://video.example.org:8443`. Use a certificate trusted by Android. Paths, plain HTTP, and credentials in the address are not supported. The server must expose YT Zero’s `/api/` at that origin.
3. Sign in with YT Zero. The app uses the server’s own session cookies, not a stored copy of your password. Sign in once online before going offline. Password login was tested; external sign-in redirects, browser-based SSO, and passkeys are not supported workflows in this WebView.
4. Use **Feed**, **Subscriptions**, **Scheduled**, **History**, and **On device** at the bottom. The original menu remains available for the other pages. Choose **Change server** on the login or device page to connect elsewhere. Changing servers does not log you out of the old one.

## Save and watch

- Enable **Downloads → Configuration** for your profile on the server. Server downloads and phone copies are separate. **Save to phone** on a card, the Watch page, or a completed item in Downloads copies the server file to this device. If needed, the app first asks YT Zero to prepare the file. The server must be able to download it. Transfers use the current connection, including mobile data.
- Keep the app open during transfers. The queue is persisted, runs one transfer at a time, and can restart interrupted copies from the beginning. **Retry** retries a failure. Canceling a phone transfer or removing a phone copy does not cancel a server job or delete the server file. Removing a phone copy also discards its pending progress.
- When the server is unreachable, the app opens **On device** and shows completed copies only. Search by title or channel, tap to play, or tap the refresh icon to reconnect. The app also checks when it returns to the foreground and periodically while open. Offline playback needs a device-compatible MP4 or WebM file; server transcoding, online captions, and live streams are not available offline.
- The WebView stores video and artwork blobs in IndexedDB and library metadata and checkpoints in local storage. Storage is scoped to the server origin and profile UUID. Only the last signed-in non-child profile with a stable UUID can open its library offline. Logging out locks access without deleting files. A remote session revocation cannot be detected until the app reconnects. Use a device lock; this is not a separately encrypted vault. Clearing app data or uninstalling removes all local copies.

## How progress is reconciled

The phone records local playback positions and times. On reconnect it verifies the active profile and reads the current server position. An unchanged server accepts a pending phone position, including a rewind. Matching positions need no repeat write. With no pending change, a refresh imports server progress.

When both positions changed, the app compares the phone sample time with a fresh matching YT Zero history visit. A clearly newer event wins, **not the larger position**. YT Zero’s `watched_at` dates a visit, not each seek. The server does not offer a conditional progress write, so this is a best-effort comparison, not a guarantee against simultaneous edits. Keep clocks synchronized and avoid playing the same video on two devices at once.

Missing, old, too-close, or untrusted timestamps trigger **Choose progress** instead of a silent overwrite. Choose **Phone** or **Server**, or **Decide later** to preserve both positions. The app checks the server again before applying a choice. Use **Sync progress** in **On device** for a manual refresh.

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
"$tools/apksigner" sign --ks "$KEYSTORE" --out yt-zero-companion-0.1.0.apk \
  app/build/outputs/apk/release/app-release-unsigned.apk
"$tools/apksigner" verify --verbose --print-certs yt-zero-companion-0.1.0.apk
```

Keep the signing key and password private and backed up. Debug and release signatures are different. No server address, fixture certificates, or signing secrets are needed to build the app.

## License

The bundled frontend, shared modules, and companion code use the [Unlicense](LICENSE). Third-party dependencies retain their respective licenses.