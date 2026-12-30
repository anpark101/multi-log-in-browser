# MultiProfile Browser — Android Anti-Detect Browser

A native-installable **Android multi-profile browser** (Capacitor 6 + React 18/TypeScript + Kotlin)
in the spirit of GoLogin/Multilogin, with a **Firefox-style UI** — dark Photon theme (`#1C1B22`
canopy, `#FF7139` orange), address-bar search pill, tab-tray profile cards with tab-count
buttons, a Firefox-like bottom toolbar, and a matching native browser toolbar + overflow menu. Every profile gets:

- **Isolated WebView storage** — its own cookies, cache, IndexedDB and local storage via
  `WebView.setDataDirectorySuffix(profileId)` in a dedicated browser process.
- **Per-profile proxy routing** — HTTP/HTTPS/SOCKS via `androidx.webkit.ProxyController`,
  with proxy credentials for auth challenges and a native proxy tester (TCP + handshake).
- **A stable fingerprint** — matching User-Agent, platform, CPU/memory, screen, WebGL
  vendor/renderer, timezone and languages for Android Mobile, Windows or macOS identities,
  plus a document-start spoof script that overrides `navigator`, `screen`, canvas
  (`toDataURL`/`getImageData`), WebGL `getParameter`, audio buffers and filters WebRTC
  host/mDNS candidates. Canvas/audio noise is seeded deterministically per profile.
- **AES-256 encrypted cloud sync** — profile bundles (metadata, fingerprint, proxy and live
  session cookies) are encrypted on-device with AES-GCM + PBKDF2 and pushed to the
  `sync-data` branch of your own GitHub repository as `profiles/{profileId}.enc`.
  GitHub only ever stores ciphertext.

## Get the APK

Every push to `main` triggers **[`.github/workflows/build-apk.yml`](.github/workflows/build-apk.yml)**,
which installs Node 20 + Java 17 + the Android SDK, runs
`npm ci && npm run build && npx cap sync android`, builds with
`./gradlew assembleDebug`, and uploads **`app-debug.apk`** as the
`antidetect-browser-android` workflow artifact. Download it from the run's
*Artifacts* section and sideload it (allow installs from your browser/files app).

## Build locally

Prerequisites: Node 20, Java 17, Android SDK 34.

```bash
npm install
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Web-only development (dashboard preview; profile launches open a normal tab):

```bash
npm run dev   # http://localhost:5173
```

## How it works

```
React dashboard (Capacitor WebView, main process)
  └─ AntiDetectBrowserPlugin.kt ── writes pending launch + session files
        └─ BrowserActivity (:profilebrowser process)
             ├─ WebView.setDataDirectorySuffix(profileId)   ← before any WebView exists
             ├─ ProxyController.setProxyOverride(...)       ← per-profile proxy
             ├─ WebViewCompat.addDocumentStartJavaScript    ← fingerprint spoof
             ├─ CookieManager restore/export                ← session files in filesDir
             └─ Close → export cookies → process exits
```

Android only permits choosing a WebView data directory **before the first WebView in a
process is created**, and the dashboard already owns one in the main process — so the
profile browser deliberately runs in its own `:profilebrowser` process, selects its
profile's directory there, and exits when closed so the next launch can select another.
Session cookies cross processes through private files the plugin reads/writes.

### Encrypted sync setup

1. Create a GitHub token with **Contents: read/write** (and Git refs) access to this repo.
2. In the app's **Cloud Sync** tab, enter the token, `owner/repo`, branch `sync-data`
   (auto-created from `main` on first push), and a master encryption password.
3. **Push All** / **Pull All** — or enable *Auto-sync on save*.

Encryption: PBKDF2-SHA256 (310k iterations, random 16-byte salt) → AES-256-GCM
(random 12-byte IV). The password never leaves the device; losing it makes the
remote bundles unrecoverable.

## Project layout

| Path | What |
| --- | --- |
| `src/App.tsx` | Dashboard: Profiles / Proxies / Cloud Sync tabs, bottom nav |
| `src/components/ProfileSheet.tsx` | Create/edit sheet (General · Proxy · Fingerprint) |
| `src/services/fingerprintGenerator.ts` | Deterministic fingerprint factory |
| `src/services/spoofScriptBuilder.ts` | Document-start fingerprint spoof script |
| `src/services/githubSync.ts` | `sync-data` branch + Contents API sync |
| `src/services/crypto.ts` | AES-GCM / PBKDF2 envelope |
| `src/services/store.ts` | localStorage profiles/proxies/settings |
| `src/native/AntiDetectBrowser.ts` | Typed Capacitor bridge (+ web fallbacks) |
| `android/.../AntiDetectBrowserPlugin.kt` | Plugin: launch, cookie extract/restore/delete, proxy test |
| `android/.../BrowserActivity.kt` | Isolated browser UI: URL bar, back/forward/reload, desktop mode, close |
| `.github/workflows/build-apk.yml` | APK builder (pushes to `main` only) |

## Notes & limits

- The CI artifact is a **debug** build (sideloadable, not Play-Store signed). For releases,
  add a signing keystore to the workflow and run `assembleRelease`/`bundleRelease`.
- Proxy *authentication* for HTTP(S) proxies is answered via WebView's HTTP-auth callback;
  SOCKS credentials are used by the native handshake tester. Some free proxies still leak
  via DNS/WebRTC depending on the proxy type — prefer a `relay`-friendly paid proxy.
- Fingerprinting is spoofing at the JavaScript layer, like other anti-detect browsers; it
  cannot change TLS/JA3 fingerprints of the underlying Android WebView.
