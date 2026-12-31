#!/bin/bash
# Release stage: Windows desktop (NSIS setup.exe + its updater signature).
#   bash bin/release.d/desktop-windows.sh <out-dir>
# Two modes:
#   - on Windows (CI windows-latest, Git Bash): the native Tauri build.
#   - elsewhere (the companion-release-builder container on hexi): a cross build
#     with cargo-xwin (MSVC CRT/SDK downloaded by xwin, NSIS from apt). This is
#     what bin/release publishes (installed and auto-updated on a real PC, 2026-12).
# Env: TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD.
# Output: <out>/updater/Companion_<v>_windows-x86_64-setup.exe(.sig),
#         <out>/installers/Companion_<v>_x64-setup.exe
set -euo pipefail
STAGE=windows
. "$(dirname "$0")/lib.sh"
OUT=${1:?usage: desktop-windows.sh <out-dir>}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd) # absolute: the stage cd's into web/ or desktop/
need_updater_key
V=$(release_version)
export COMPANION_DESKTOP_VERSION=$V

npm_ci "$ROOT/web"
npm_ci "$ROOT/desktop"
cd "$ROOT/desktop"
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*)
    B=src-tauri/target/release/bundle
    rm -rf "$B/nsis"
    npm run build -- --bundles nsis
    ;;
  *)
    command -v cargo-xwin >/dev/null || die "cargo-xwin not installed (use bin/release.d/in-docker.sh)"
    export XWIN_ACCEPT_LICENSE=1
    B=src-tauri/target/x86_64-pc-windows-msvc/release/bundle
    rm -rf "$B/nsis"
    node scripts/desktop-version.cjs
    # No --bundles: the Linux tauri CLI only accepts deb/rpm/appimage there; for
    # a Windows target it bundles NSIS (the only installer it can cross-build).
    # beforeBundleCommand runs between compiling and packaging: see mark-nsis.sh.
    EXE="$ROOT/desktop/src-tauri/target/x86_64-pc-windows-msvc/release/companion-desktop.exe"
    npx tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc \
      --config src-tauri/desktop-version.conf.json \
      --config "{\"build\":{\"beforeBundleCommand\":\"bash '$RELEASE_D/mark-nsis.sh' '$EXE'\"}}"
    ;;
esac
SETUP=$(ls $B/nsis/*-setup.exe | head -1)
take_bundle "$SETUP" "$OUT/updater" "Companion_${V}_windows-x86_64-setup.exe"
mkdir -p "$OUT/installers"
cp "$SETUP" "$OUT/installers/"
ls -la "$OUT/updater" "$OUT/installers" >&2
