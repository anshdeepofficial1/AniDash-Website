# AniDash Go TV (experimental)

Native Android WebView shell of https://anidashgo.vercel.app/ with a TV-only CSS and D-pad adapter. The production website, API, and mobile AniDash are not modified. Internet is required. Website changes are delivered automatically. Uses the original icon from the website.

Build with Java 17, Android SDK 35, Gradle 8.9:
```sh
cd tv
gradle :app:assembleDebug
```
Output: app/build/outputs/apk/debug/app-debug.apk. This is a test-signed APK, not a production release. For repeatable updates configure a persistent private signing key before publishing.

Real-device gates: install permission on target Jio STB; Android System WebView compatibility; launch and remote arrows/OK/Back; episode selection; search keyboard; account pairing; full-screen HTML video; subtitles; 60-minute authorized playback; iframe focus (cross-origin iframe controls cannot be controlled by parent JavaScript); resume; source and language selection; network recovery. Browser compatibility is not proof of WebView compatibility. Do not claim Jio certification or working playback until tested.

No new relay, provider, bypass, or video backend is included.

## Jio set-top box installation
Jio's normal retail installation channel is JioStore. Standard APK file installation may be disabled. The APK is a standard universal Android package with minimum API 23 and no bundled CPU-specific native code or Google Play Services dependency. This is not Jio certification or a way to unlock a retail device.

Only if the owner has authorized developer ADB enabled, connect using official Android Platform Tools. On Windows, extract the GitHub Actions artifact ZIP and run:
```powershell
.\install-jio.ps1 -Device "192.168.1.20:5555" -Apk "C:\path\AniDash-Go-TV-0.1.1-test.apk"
```
Use the actual authorized endpoint, not the example. Script checks the connection, model, software version, architecture and WebView before confirming installation. If access is unavailable or installation fails, stop. No root, firmware, device policy, system package or update modifications are performed. If a locked retail device cannot use developer installation, continue with the browser or seek official JioStore approval (including content rights, privacy, and TV validation).

Debug signing is only for testing. A production release requires a stable private signing key; CI debug keys may differ across runs.
