# YT Zero Companion

YT Zero Companion is an unofficial Android app for your self-hosted [YT Zero](https://github.com/Pelski/ytzero) server. Browse subscriptions, stream videos, or save them for offline viewing. Tap **PiP** to keep watching while browsing Companion or using another app.

## Install and connect

[Install with Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/picarica/yt-zero-companion) to track updates, or [download the signed APK](https://github.com/picarica/yt-zero-companion/releases/latest). You’ll need Android 9 or newer and an up-to-date Android System WebView. To keep downloads and unsynced progress, install updates without uninstalling the app.

Enter your server’s HTTPS address, such as `https://video.example.org:8443`, without a path or credentials. Tap **Connect** and sign in with your YT Zero account. Android must trust the server’s certificate.

## Offline playback and sync

Enable downloads in your YT Zero profile. By default, Companion copies all completed downloads over unmetered Wi-Fi. To choose individual videos, turn off **Companion settings → Downloads → Copy all server downloads** and use **Save to phone**.

Search and play saved videos offline. When you open Companion online, it syncs your progress and asks which position to keep if it can’t tell whether the phone or server has the newer one.

## How it works

The APK bundles a React and TypeScript interface built with Vite. WebView loads it locally and uses your session cookies to call the server’s `/api/` endpoints over HTTPS. No server patch or API key is needed.

Native Java code handles private storage, background downloads, media controls, and picture-in-picture. The [companion guide](GUIDE.md) covers settings, sync conflicts, and building from source.