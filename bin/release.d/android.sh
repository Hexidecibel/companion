#!/bin/bash
# Release stage: signed Android APK (hexi natively, or CI ubuntu).
#   bash bin/release.d/android.sh <out-dir>
# Env (secrets): ANDROID_KEYSTORE_B64 (the release keystore; today the same
#   androiddebugkey keystore the feed's certSha256 pins), ANDROID_KEYSTORE_PASSWORD
#   (default "android", as CI always used), GOOGLE_SERVICES_JSON_B64 (FCM).
# Needs ANDROID_HOME (default ~/Android/Sdk) with NDK 27 and build-tools, Java 17+,
# rust target aarch64-linux-android.
# Output: <out>/companion-<version>-android.apk (+ versionCode in android-version.txt).
set -euo pipefail
STAGE=android
. "$(dirname "$0")/lib.sh"
OUT=${1:?usage: android.sh <out-dir>}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd) # absolute: the stage cd's into web/ or desktop/
need_env ANDROID_KEYSTORE_B64 GOOGLE_SERVICES_JSON_B64

export ANDROID_HOME=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}
if [ -z "${NDK_HOME:-}" ]; then
  for n in "$ANDROID_HOME/ndk/27.0.12077973" "$(ls -d "$ANDROID_HOME"/ndk/* 2>/dev/null | sort -V | tail -1)"; do
    [ -n "$n" ] && [ -d "$n" ] && { export NDK_HOME=$n; break; }
  done
fi
[ -n "${NDK_HOME:-}" ] || die "no Android NDK under $ANDROID_HOME/ndk"

V=$(release_version)
npm_ci "$ROOT/web"
npm_ci "$ROOT/desktop"
cd "$ROOT/desktop"
GEN=src-tauri/gen/android
if [ ! -f "$GEN/app/build.gradle.kts" ]; then
  log "tauri android init"
  npx tauri android init --ci
fi
b64_to_file GOOGLE_SERVICES_JSON_B64 "$GEN/app/google-services.json"
PKG=$(sed -n 's/.*"identifier": *"\([^"]*\)".*/\1/p' src-tauri/tauri.conf.json | head -1)
grep -q "\"package_name\": *\"$PKG\"" "$GEN/app/google-services.json" \
  || die "GOOGLE_SERVICES_JSON_B64 has no Firebase client for $PKG (stale google-services.json?)"
bash scripts/setup-android.sh
npm run android:build
VC=$(node scripts/android-version.cjs --print)

APK=$(find "$GEN/app/build/outputs/apk" -name '*-unsigned.apk' -newer src-tauri/android-version.conf.json | head -1)
[ -n "$APK" ] || APK=$(find "$GEN/app/build/outputs/apk" -name '*.apk' | head -1)
[ -n "$APK" ] || die "no APK produced"

KS=$(mktemp -d)/release.keystore
trap 'rm -rf "$(dirname "$KS")"' EXIT
b64_to_file ANDROID_KEYSTORE_B64 "$KS"
export RELEASE_KS_PASS=${ANDROID_KEYSTORE_PASSWORD:-android}
DEST="$OUT/companion-$V-android.apk"
rm -f "$DEST"
# Passwords via env: (never argv).
"$(android_tool apksigner)" sign --ks "$KS" \
  --ks-pass env:RELEASE_KS_PASS --key-pass env:RELEASE_KS_PASS \
  --out "$DEST" "$APK"
"$(android_tool apksigner)" verify --print-certs "$DEST" | grep -E 'SHA-256' | head -1 >&2
echo "$VC" > "$OUT/android-version.txt"
log "apk: $DEST (versionCode $VC)"
