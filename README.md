# City Drive: Mission X 2

Offline Android app (Capacitor wrapper) for the City Drive: Mission X 2 3D driving
game — Saleem's own V28 code + the V29 graphics stability & rendering repair
(Three.js, all assets local, one self-contained file). The game is bundled inside
the app in `www/` — it never loads from a URL and works with no internet.

- App ID: `com.saleem.citydrive2`
- Version: 1.0.0
- GitHub Actions builds the debug APK on every push to main.
- Artifact name: `city-drive-debug` → `android/app/build/outputs/apk/debug/app-debug.apk`

This is a SEPARATE app from the first game (City Drive: Mission X,
`com.saleem.citydrive`, repo `saleem12399/city-drive-apk`). Do not mix the two.
