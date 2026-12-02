# City Drive: Mission X 2 — APK build notes (2026-12-02)

## What this is
A Capacitor wrapper around the City Drive: Mission X 2 game
(Three.js, fully offline). The APK opens the game full-screen in a WebView.
Game files are bundled locally in `www/` — no URL, no internet needed.

- App display name: **City Drive: Mission X 2**
- Package ID: **com.saleem.citydrive2**
- Version: **1.0.0** (versionCode 1)
- Game source: the single-file V29 export
  `~/workspace/your_files/city-drive-mission-x-2/city-drive-mission-x-2.html`
  (4,608,176 bytes, sha256
  `f6d307c46a901795e9bb3b9b42ce6c0ae872e4fe1e9bc2fb42f16cfcc4728ca8`),
  copied verbatim into `www/index.html`. The export is self-contained:
  HTML + inlined game.js + inlined three.min.js + inlined images, 0 unresolved
  assets. There is NO `assets/` directory and NO `manifest.json` in `www/`
  — everything is inside the one file. Do NOT edit it.
- Offline proof (verified 2026-12-02): the file contains ZERO occurrences of
  the string `http`, zero `XMLHttpRequest`, zero `WebSocket`; the single
  `fetch` is the word in a comment, the single `assets/` is a word in a
  comment. No remote loads of any kind.
- V29 fixes in this build (from the game builder): 2800ms startWorld texture
  race fixed (TEX_STATE tracking + onTexReady patching), anisotropy from the
  real device cap, WebGL context-restore texture refresh, shadow-acne fix
  (normalBias 0.02→0.05), unified fog control. Missions, cars, motorcycles,
  traffic, pedestrians, steering ON/OFF option all preserved.

## Project layout
- `capacitor.config.json` — appId com.saleem.citydrive2, appName
  "City Drive: Mission X 2", webDir www. NO `server` key (local www only).
- `www/index.html` — the whole V29 game in one file, copied verbatim.
  Do NOT edit.
- `android/` — the Capacitor Android project (minSdk 24, compileSdk 36,
  targetSdk 36, AGP 8.13.0, Gradle wrapper 8.14.3, JDK 21 in CI).
  Copied from the proven first-game project (`~/workspace/city-drive-apk/`)
  with ONLY the identity values changed (appId, appName, package path,
  strings.xml, README/notes). No FB files, no first-game game files.
- No `keystore/` — debug builds need no signing. If a release build is ever
  wanted, generate a NEW keystore for com.saleem.citydrive2; never reuse
  another app's keystore.

## Toolchain (mirrors the proven first-game build)
- GitHub Actions: Node **22** (`npm ci`, `npx cap sync android`), JDK 21 (Temurin),
  Android SDK 36 + build-tools 36.0.0, `./gradlew assembleDebug`.
- Node 22 from the start: the first game's run #1 FAILED on Node 20 because
  the Capacitor CLI needs Node >= 22. Do NOT drop this back to 20.
- Artifact: `city-drive-debug` → `android/app/build/outputs/apk/debug/app-debug.apk`.

## Build results
- (fill in: run number, date, artifact size, `aapt dump badging` output)

## Do NOT
- Edit the game file in `www/`.
- Copy anything from `~/workspace/fb-agent-apk/` or from
  `~/workspace/city-drive-apk/` except the structural files listed in the
  build spec — in particular never the FB `www/index.html` redirect shell,
  the FB keystore, the first game's package id `com.saleem.citydrive`, or the
  first game's `www/` files.
- Publish to the Play Store (no account/review — direct .apk install).
- Push `.github/workflows/android.yml` via the GitHub API — the classic PAT
  lacks `workflow` scope (404, proven twice). Add it via the GitHub web UI.
