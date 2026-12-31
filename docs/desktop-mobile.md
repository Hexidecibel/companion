# Desktop / Mobile (Tauri)

Moved verbatim from `CLAUDE.md` (2026-11-03) to keep the auto-loaded context small.

## Desktop / Mobile (Tauri)

Tauri 2.0 wraps the web client as a native app for desktop (Linux, macOS, Windows) and mobile (Android, iOS).

### Key files
- `desktop/src-tauri/tauri.conf.json` - Tauri configuration
- `desktop/src-tauri/src/lib.rs` - Rust entry point, plugin registration
- `desktop/src-tauri/plugins/tauri-plugin-fcm/` - Push plugin: Kotlin (FCM, Android) + Swift (native APNs, iOS); see docs/NOTIFICATIONS.md
- `desktop/scripts/setup-android.sh` - Android project patches (FCM, cleartext, back nav); writes `gen/android/app/google-services.json` from `GOOGLE_SERVICES_JSON_B64` when set
- `desktop/scripts/setup-ios.sh` - iOS project patches (icons, plist keys, `aps-environment` entitlement via `COMPANION_APS_ENVIRONMENT`)
- `desktop/debug.keystore` - APK signing key (gitignored)

### Commands
```bash
# Desktop
cd desktop && npm run dev       # Dev with hot reload
cd desktop && npm run build     # Release build (.deb, .dmg, etc.)

# Android
cd desktop && cargo tauri android init          # One-time setup
cd desktop && bash scripts/setup-android.sh     # Patch for FCM
cd desktop && npm run android:build              # Build APK (auto-increments versionCode)

# iOS (requires macOS + Xcode)
cd desktop && cargo tauri ios init              # One-time setup
cd desktop && cargo tauri ios build             # Build for device
cd desktop && cargo tauri ios build --export-method app-store-connect  # TestFlight
```

### Native Herald (voice)
- Desktop: `src-tauri/src/herald.rs` registers the Herald global shortcuts (the web layer sends the
  chords via `herald_set_shortcuts`: talk Ctrl+Alt+Space hold, toggle Ctrl+Alt+Shift+H, brief
  Ctrl+Alt+Shift+B, stop Ctrl+Alt+Shift+S; on macOS Ctrl becomes Cmd: ⌘⌥Space, ⌘⌥⇧H, ⌘⌥⇧B,
  ⌘⌥⇧S, never a Control+Option chord (`MAC_NATIVE_CHORDS` in `useNativeHerald.ts`; untouched
  old defaults migrate once, flag `macChords` in `herald_native_prefs`; a failed registration
  shows "could not be registered" with a one-click alternative, `suggestChord`), adds the tray actions (Brief me, Toggle listening,
  Stop speaking, Herald volume submenu, Mute tones), and grants the mic to the app's own origin
  (WebKitGTK / WebView2). It only emits `herald-native` events `{ action, value? }`.
- Passthrough shortcuts (`src-tauri/src/passthrough/`): per shortcut, "Let other apps see this key
  too" (`passthrough: {talk,toggle,brief,stop}`; default ON for hold-to-talk on Windows/macOS so
  Discord Push to Mute on the same chord still works). Such a chord is NOT registered with the
  exclusive plugin; it is observed by a WH_KEYBOARD_LL hook (Windows, own thread + message loop,
  always CallNextHookEx, callback only posts to a channel) or a listen-only CGEventTap (macOS, needs
  Input Monitoring: `herald_request_input_monitoring`). One worker thread runs the pure
  `ChordWatcher` (exact modifiers, release on main key or a modifier, auto-repeat ignored; unit
  tested without the OS). Linux keeps exclusive (X11 XRecord not wired; Wayland unsupported). A
  failed passthrough falls back to exclusive with `passthroughError`. Windows also reports an
  elevated foreground window (`herald-native-status`): an admin game's keys never reach a
  non-elevated hook (run Companion as admin). Cross-check from Linux with check-only shims
  (`llvm-rc` for msvc, fake `cc`/`ar` for aarch64-apple-darwin) + `cargo clippy --target ...`.
- Mobile: `src-tauri/plugins/tauri-plugin-herald-native/` (Kotlin + Swift): earbud play-pause ->
  plugin event `media` `{ action: 'toggle' }`, `set_media_session`, `set_audio_focus` (ducking).
- Web: `web/src/services/nativeBridge.ts` + `web/src/hooks/useNativeHerald.ts` route all of it to
  the existing push-to-talk / remote-trigger handlers; `nativePlatform()` in `utils/platform.ts`
  gates it. Mic permissions: `setup-android.sh` (RECORD_AUDIO), `setup-ios.sh`
  (NSMicrophoneUsageDescription), `src-tauri/Info.plist` + `Entitlements.plist` (macOS).
- CI: pushing a `native/**` branch runs `release.yml` as an artifact-only build (no TestFlight, no
  release, no tag needed).

### Desktop signing + auto-update
- **Version:** `1.0.<git commit count>` from `desktop/scripts/desktop-version.cjs` (overlay `src-tauri/desktop-version.conf.json`, used by `npm run build`; CI needs `fetch-depth: 0`). No tags.
- **Updater:** `src-tauri/src/updater.rs` (startup + every 6h, background download, tray "Restart to update", install on quit). Feed: `https://dev.cush.rocks/updates/stable/latest.json`, served by the daemon from `~/.companion/updates` (`daemon/src/update-feed.ts`; `COMPANION_UPDATES_DIR` overrides). Linux updates only the AppImage; deb installs and dev builds never self-update.
- **Publish:** `bin/companion publish-update --run <id|latest>` (CI `updater-*` artifacts) or `--from <dir>`; verifies every signature against `plugins.updater.pubkey` first.
- **Keys:** `bin/desktop-signing` (`csr`, `import-devid <.cer>`, `updater-keygen`, `status`). Private material lives in `~/.companion/signing` + GH secrets + `inf://prod/companion/*`. Rotating the updater key strands installed apps.
- **macOS:** with `APPLE_DEVID_CERT_P12_B64`/`APPLE_DEVID_CERT_PASSWORD` set, CI signs with Developer ID (hardened runtime; Tauri signs only), then `desktop/scripts/macos-notarize.sh` notarizes + staples the app (retried submit, polling in rounds that survive network blips and a slow Apple queue, up to 3 h), re-packs + re-signs the updater `.app.tar.gz`, rebuilds the dmg from the stapled app, notarizes + staples the dmg, and logs `codesign`/`spctl`; otherwise ad-hoc.

### Local release pipeline (`bin/release`)
Releases build on our own machines; `.github/workflows/release.yml` is the manual fallback (workflow_dispatch) and calls the same stage scripts.
- **Entry:** `bin/release [--dry-run] [--only web,daemon,android,linux,windows,macos,ios] [--ref <ref>] [--skip-tests] [--windows-run <gh-run-id>]` (job-slot wrapped). `bin/release --secrets` shows where every secret comes from and prints the `secure-entry` commands for the missing ones. `--help` has the full contract.
- **Where:** hexi runs web, daemon (`npm pack` + jest) and Android (signed APK) natively. Linux desktop (deb, AppImage, updater) and the Windows cross build (cargo-xwin, NSIS) run in Docker (`bin/release.d/docker/`, `in-docker.sh`); AppImageLauncher on hexi breaks native AppImage builds. The Mac mini (AJ's, via `~/.claude/bin/macbox`, one exclusive slot) builds macOS (Developer ID, notarized, stapled, updater tarball) and iOS (IPA). The three groups run in parallel.
- **Docker without the docker group:** after cush-tools `bin/harden-sudo`, hexi is not in the docker group and `~/.local/bin/docker` refuses non-interactive use. `in-docker.sh` then goes through the narrow root helper `sudo -n /usr/local/sbin/hexi-release-build` (source: cush-tools `config/harden/helpers/hexi-release-build`, installed by `sudo bin/harden-sudo --apply`): `ensure-image` builds `companion-release-builder:<tag>` only from the release source copy or the main checkout's `bin/release.d/docker` (tag = their content hash), and `run linux|windows <version> <tag>` runs the fixed stage command as your uid with `--cap-drop ALL`, no-new-privileges and only the three fixed mounts under `~/.local/state/companion-release` (`build-<stage>`, `<version>/<stage>`, `docker-cache`). The Tauri signing secrets reach it by name through a sudoers `env_keep` for that one command. Helper mode is picked when the helper exists and the docker socket is not writable (`RELEASE_DOCKER=direct|helper` forces it); CI and docker-group users keep calling docker directly. `hexi-release-build --dry-run ...` validates and prints the docker command as any user.
- **Source + output:** a detached worktree of `<ref>` at `~/.local/state/companion-release/src`. The pipeline tooling (`bin/release.d/`, `desktop/scripts/macos-notarize.sh`) is taken from the main checkout. Artifacts go to `~/.local/state/companion-release/<version>/`, with `logs/`, `status/`, `summary.txt` and `publish/` (the hardlinked feed set).
- **Version:** `1.0.<commit count>` everywhere. The iOS CFBundleVersion is now the commit count too, for both local and CI builds, instead of the CI run number. `publish-update --ios-build` and the `ios.json` writer follow the version patch.
- **Dry run:** builds, then verifies with `publish-update --from <publish dir> --dry-run` (updater signatures checked against the tauri.conf.json pubkey) and `--apk --dry-run`. It publishes nothing. Missing secrets degrade instead of failing:
  - no App Store Connect API key: the macOS build is Developer ID signed but not notarized;
  - no distribution cert and profile: iOS gives an unsigned `.app` only.
- **Real run:**
  - Every selected target's secrets must be present.
  - The desktop set is all or nothing: linux, macos AND windows. Windows is the cross build from the Docker stage (an installer from it was installed and auto-updated on a real PC, 2026-12); `mark-nsis.sh` marks the exe as an NSIS install before packaging, which Tauri's CLI cannot do on Linux. If the cross build breaks, `--windows-run <id>` publishes Windows from a GitHub run instead (`gh workflow run release.yml --ref main -f windows_only=true -f skip_testflight=true`, checked to be at the same commit).
  - Publish order: TestFlight (`ios-upload.sh`, altool + API key), then stage `testflight-check` waits for Apple's verdict (a successful upload can still be rejected minutes later; `ios.json` is only written after acceptance; look any time with `bin/testflight-status`), then the desktop feed, then the APK, then `ios.json`.
- **Secrets:** precedence is env, then local file (`~/.companion/signing`, gitignored keystore), then Infisical (`bin/release.d/release.cush-secrets`, `inf://prod/companion/*`). Values never go on argv. On the Mac they travel through `macbox run --secret VAR` (stdin). `google-services.json` comes from Infisical only; iOS has no Firebase config (push is native APNs) and is signed with `aps-environment=production` (the stage fails otherwise).
- **Mac signing hygiene:** each build creates its own keychain in `$TMPDIR` with a random password. The p12 is re-wrapped with OpenSSL `-passin env:` and imported with `-A`, then the partition list is set. `codesign --keychain` uses it. The keychain is deleted in the EXIT trap. It is never added to the search list, the login keychain is never touched, nothing prompts. On the Mac: no python3 (`macos-notarize.sh` parses JSON with sed), no GUI.

### Android back button
- `web/src/services/backStack.ts` keeps an in-memory stack of open layers; one back press closes exactly the top one. At the root list the first press shows "Press back again to exit", a second within 2 s runs `move_to_background` (herald-native plugin, `moveTaskToBack(true)`, like Home). Presses within 500 ms of a closed layer, or of another ignored press, are a burst and never count.
- **Every new modal, sheet, menu or full-screen view** calls `useBackLayer(isOpen, close)` (`web/src/hooks/useBackLayer.ts`), once, in the component that draws it. `BackLevelContext` / `BACK_LEVEL` keep the dialogs of a covered page below the page on top.
- Only the Android app uses it. Browsers, PWA, iOS and desktop keep the `popstate` code in `App.tsx` / `Dashboard.tsx`, which is also Android's fallback until the first press arrives through the listener. New overlays still set `dataset.overlay` / handle `close-overlay` for those.
- Why not history: Chromium's Back (and WebView `canGoBack()`) skips entries a page pushed without a user gesture, so an entry re-pushed in `popstate` is gone for the next back unless the page was touched in between. This still affects mobile browsers.
- Native side: Tauri's `AppPlugin` sends `back-button` to the page only when wry's own handler is off (`handleBackNavigation = false` in MainActivity: wry's is added later and would win). `setup-android.sh` sets it, also in an existing `gen/`: re-run it before building.

### Android in-app updates (sideload)
`bin/companion publish-update --apk <signed.apk>` writes `<feed>/stable/android.json` (`versionCode`, `versionName`, `url`, `sha256`, `size`, `certSha256`) + `Companion_<versionName>_android-<versionCode>.apk` (helpers + tests: `daemon/scripts/android-feed.js`, `daemon/__tests__/android-feed.test.ts`); it refuses an older-or-equal versionCode and a different signing certificate. The app (`web/src/hooks/useAndroidUpdater.ts`, `components/AndroidUpdateBanner.tsx`) checks on launch + every 6 h and shows "Update available (1.0.N)"; one tap runs `tauri-plugin-herald-native` `app_update_install` (`ApkUpdater.kt`: download to cache/updates, sha256, PackageManager check of package + versionCode + SAME signing certs (`UpdateChecks.kt`, JVM tests: `./gradlew :tauri-plugin-herald-native:testReleaseUnitTest` in `src-tauri/gen/android`), then the system installer via the app FileProvider; the user always confirms). Without "Install unknown apps" it deep-links to that setting. Manifest bits (REQUEST_INSTALL_PACKAGES, FileProvider `cache/updates`) come from `setup-android.sh`. versionName = `1.0.<commit count>` (`android-version.cjs`), like desktop.

### iOS TestFlight banner
iOS cannot self-update. `bin/companion publish-update --run <id>` also writes `<feed>/stable/ios.json` (`build` = run number = CFBundleVersion, `versionName` = the run's desktop version, `publishedAt`, `testflightUrl`, `runId`) when the run has the `ios-ipa` artifact AND build-ios's "Upload IPA to TestFlight" step concluded `success` (skipped = ios.json untouched; never an older build; helpers + tests `daemon/scripts/ios-feed.js`, `daemon/__tests__/ios-feed.test.ts`). The iOS app (`web/src/hooks/useIosTestflight.ts`, `components/IosTestflightBanner.tsx`) reads its CFBundleVersion and fetches the feed natively (`app_update_info` / `app_update_fetch_feed` in `HeraldNativePlugin.swift`, no WebView CORS), shows "Build N is on TestFlight" + Open TestFlight (`itms-beta://`, allowed in `capabilities/default.json`; `--ios-app-id` / `COMPANION_IOS_APP_ID` for the app's own page), dismissible per build. The feed dir is served generically, so no daemon restart is needed for a new manifest.

### APK Signing
```bash
apksigner sign --ks desktop/debug.keystore --ks-pass pass:android --key-pass pass:android \
  --out /tmp/companion-tauri.apk \
  desktop/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk
```
