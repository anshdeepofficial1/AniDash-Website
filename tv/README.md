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
