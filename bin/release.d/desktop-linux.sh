#!/bin/bash
# Release stage: Linux desktop (deb + AppImage + signed updater AppImage).
# Runs in the companion-release-builder container on hexi (in-docker.sh) or on
# CI ubuntu-latest.
#   bash bin/release.d/desktop-linux.sh <out-dir>
# Env: TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD.
# Output: <out>/updater/Companion_<v>_linux-x86_64.AppImage(.sig),
#         <out>/installers/Companion_<v>_amd64.deb, Companion_<v>_amd64.AppImage
set -euo pipefail
STAGE=linux
. "$(dirname "$0")/lib.sh"
OUT=${1:?usage: desktop-linux.sh <out-dir>}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd) # absolute: the stage cd's into web/ or desktop/
need_updater_key
V=$(release_version)
export COMPANION_DESKTOP_VERSION=$V

npm_ci "$ROOT/web"
npm_ci "$ROOT/desktop"
cd "$ROOT/desktop"
B=src-tauri/target/release/bundle
rm -rf "$B/deb" "$B/appimage"
npm run build -- --bundles deb,appimage
take_bundle "$(ls $B/appimage/*.AppImage | head -1)" "$OUT/updater" "Companion_${V}_linux-x86_64.AppImage"
mkdir -p "$OUT/installers"
cp $B/deb/*.deb $B/appimage/*.AppImage "$OUT/installers/"
ls -la "$OUT/updater" "$OUT/installers" >&2
