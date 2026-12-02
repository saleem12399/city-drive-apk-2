# City Drive: Mission X 2 — APK build notes (2026-12-02)

## What this is
A Capacitor wrapper around the City Drive: Mission X 2 game
(Three.js, fully offline). The APK opens the game full-screen in a WebView.
Game files are bundled locally in `www/` — no URL, no internet needed.

- App display name: **City Drive: Mission X 2**
- Package ID: **com.saleem.citydrive2**
- Version: **1.0.0** (versionCode 1)
- Game source: V29, multi-file since the 2026-12-02 ~16:40 rebuild (see
  REBUILD section below). Originally the single-file V29 export
  `~/workspace/your_files/city-drive-mission-x-2/city-drive-mission-x-2.html`
  (4,608,176 bytes, sha256
  `f6d307c46a901795e9bb3b9b42ce6c0ae872e4fe1e9bc2fb42f16cfcc4728ca8`),
  copied verbatim into `www/index.html`.
- Offline proof (verified 2026-12-02): the game.js contains ZERO occurrences
  of the string `http`, zero `XMLHttpRequest`, zero `WebSocket`, zero `fetch(`.
  No remote loads of any kind.
- V29 fixes in this build (from the game builder): 2800ms startWorld texture
  race fixed (TEX_STATE tracking + onTexReady patching), anisotropy from the
  real device cap, WebGL context-restore texture refresh, shadow-acne fix
  (normalBias 0.02→0.05), unified fog control. Missions, cars, motorcycles,
  traffic, pedestrians, steering ON/OFF option all preserved.

## Project layout
- `capacitor.config.json` — appId com.saleem.citydrive2, appName
  "City Drive: Mission X 2", webDir www. NO `server` key (local www only).
- `www/index.html` — 42,221-byte staged-loader shell (see REBUILD section);
  loads `assets/three.min.js` then `assets/game.js`. `www/assets/` holds the
  game code + all 11 JPG textures. Do NOT edit the game files.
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
- Repo LIVE 2026-12-02 ~16:24 PKT: https://github.com/saleem12399/city-drive-apk-2
  (public, id 1480632578). Seed commit 43d24f36 (README), push commit
  d1fa18ef8bfc92524fcb50cceb282a19851c2531 — 57 files (www/index.html,
  android/, package.json, package-lock.json, README, BUILD_NOTES). Verified
  in repo: default_branch main, pushed_at 2026-12-02T11:24:10Z.
- BLOCKER — workflow file NOT in the repo yet (same as the first game): the
  classic PAT has only `repo` scope (no `workflow` scope), so the GitHub API
  returns 404 for `.github/workflows/` paths. The file is ready locally at
  `.github/workflows/android.yml` (Node 22, artifact `city-drive-debug`).
- NEXT STEP (needs a browser-capable agent): repo → Add file → Create new
  file → path `.github/workflows/android.yml` → paste the local file's
  contents → Commit directly to main. That push triggers the Actions run
  (Node 22 → npm ci → cap sync → JDK 21 → SDK 36 → assembleDebug → upload
  `city-drive-debug`). Then poll the run, download the artifact with
  `~/workspace/tools/gh-artifact-download.py`, and verify with
  `~/Android/build-tools/36.0.0/aapt dump badging` (expect package
  com.saleem.citydrive2, versionCode 1, versionName 1.0.0, label
  "City Drive: Mission X 2", ~5–6 MB).
- Do NOT retry the API push for the workflow file — it will keep 404ing
  until the token gains `workflow` scope.

## REBUILD — multi-file www/ (white-graphics fix, 2026-12-02 ~16:40 PKT)
- FAULT (Saleem's phone, first APK): the whole world rendered WHITE — flat
  colours, no textures, car "not driving properly". Root cause, proven by
  audit: the first APK's `www/` held ONLY the single-file export as
  `index.html`. The decoded V29 game.js requests textures by relative path
  (`assets/asphalt.jpg`, `facade-a/b/brick/glass/office`, `grass`, `sand`,
  `sidewalk`, `sky`, `water`) — none existed in `www/`, so every texture
  failed and materials fell back to flat colours. The browser version looks
  beautiful because the artifact runtime serves the real `assets/` folder.
- FIX: `www/` is now separate files, same as the proven v27 APK layout:
  - `www/index.html` — 42,221-byte staged-loader shell (extracted from the
    V29 export by reversing its data-URI inlining; diff vs the v27 shell
    shows ONLY the V29 changelog comment + the steering seg row + the
    `arrowsCtl` id). Loads `assets/three.min.js` then `assets/game.js`.
    sha256 `41db326e76c47ca0f6ff59a61ec9dabec32aecf94885f48834045e157bd3c9cf`.
  - `www/assets/three.min.js` — 670,016 bytes, sha256
    `2e0c9f1afb5afaf99c41cd272a6cf9f4e81e930cef6d771dc6bd448bd69073ea`.
  - `www/assets/game.js` — the decoded V29 game.js, 186,017 bytes, sha256
    `9ab7e5aa1d1a783e5dcddaf275681c22914973be5284f467bc3776c4b76c9030`
    (texture-race fix, steering ON/OFF, all V29 work). Zero `http` strings.
  - `www/assets/*.jpg` — all 11 JPGs, hashes verified identical to the v27
    APK's `www/assets/` copies (asphalt, facade-a, facade-b, facade-brick,
    facade-glass, facade-office, grass, sand, sidewalk, sky, water).
  - `www/manifest.json` — asset_count 13, built_at 2026-12-02T11:40:38Z.
- The workflow file IS in the repo now (added via GitHub web UI 2026-12-02
  ~16:25 PKT, commit dfaaf15). The rebuild push auto-triggers the run.
- The first (broken) APK: app-debug.apk 5,836,429 bytes, sha256
  `38c8a3eae31e919c45b1da9e33af37832aaaac89f6b04f9bc6af753750fc1bbb`
  — replaced by the rebuilt APK.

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

## REBUILD — V30 audit fixes (2026-12-02 ~17:20 PKT)
- SOURCE: the V30 export `~/workspace/your_files/city-drive-mission-x-2/city-drive-mission-x-2.html`
  (4,629,864 bytes, sha256 `0006def6d7dd4d09dcfada2857121eea9a944b6c85331b070e907e07f4dc7232`),
  decoded from its base64 data URIs (same method as the V29 rebuild).
- V30 fixes (verified in the decoded game.js before staging):
  - F2 white-out defence: texture waiters resolve on failure too
    (flushTexWaiters with null) + stepWeather tints map-less materials
    from the baked texMat fallback colour (asphalt 0x2e3238, etc.),
    never pure white ROAD_BASE.
  - F3 slow-motion driving fixed: animate() simulates the frame's real
    elapsed time (cap 0.25 s) in <=0.05 s substeps — wall-clock rate at
    any FPS (builder-verified: old 13 KM/H vs fixed 62 KM/H after 8 s
    GAS at ~1 FPS).
  - F4 landscape HUD separated (speedo top-left under cash, minimap
    84px top-right, HORN/HANDBRAKE row above left arrows, wheel pinned
    bottom-right, never centre) — 0 overlaps at 844x390, verified in
    the browser by the artifact builder.
  - F5 headrest hidden in cockpit view only.
  - Missions, cars, motorcycles, traffic, pedestrians, controls,
    steering ON/OFF option untouched.
- PACKAGED (verified by sha256 before push):
  - `www/index.html` — 43,956-byte V30 shell (reversed from the V30
    export; diff vs the V29 shell is ONLY the F4 landscape @media
    block, 21 added lines), sha256
    `186bfae8d6ab86a050f6097bd6f8c16c7f89dba13a2dd8ceede94d946888dcfb`.
    Contains the F4 landscape rules + steerSeg/arrowsCtl ids.
  - `www/assets/game.js` — decoded V30 game.js, 189,813 bytes, sha256
    `bfcf3eafb453c35a6648ac2ffd84ab4487ce4169610a4d4c0a34bcf317ab4e69`
    (node --check OK, zero `http` strings).
  - `www/assets/three.min.js` — 670,016 bytes, sha256
    `2e0c9f1afb5afaf99c41cd272a6cf9f4e81e930cef6d771dc6bd448bd69073ea`
    (unchanged from V29).
  - `www/assets/*.jpg` — all 11 JPGs, hashes verified identical to the
    previously packaged copies (which match the v27 APK's).
  - `www/manifest.json` — built_at updated to the V30 build time.
- The old V29-fixed APK is kept as `app-debug-v29-fixed.apk` in the
  download dir (sha256 `332aa8b2...`); the broken first APK as
  `app-debug-v29-broken.apk` (sha256 `38c8a3ea...`).
