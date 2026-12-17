#!/bin/bash
# Release stage: macOS desktop (Apple Silicon) on the Mac mini via macbox.
#   bash bin/release.d/macos.sh <out-dir>
#
# Strictly headless and keychain-safe (AJ's personal Mac):
#   - Tauri builds the .app with the ad-hoc "-" identity from tauri.conf.json
#     (no APPLE_SIGNING_IDENTITY, no keychain involved) and only the `app` bundle
#     (Tauri's dmg step drives Finder via AppleScript; we never run it).
#   - The Developer ID identity goes into a throwaway keychain (random password,
#     created, unlocked, used and deleted in this run). It is NEVER added to the
#     login/default search list: codesign gets it via --keychain, and the
#     intermediates come from the macbox-ca keychain that is already listed.
#     The partition list (apple-tool:,apple:,codesign:) means no access prompt.
#   - Every password is passed via env/stdin, never argv (the throwaway keychain
#     password is random and dies with the keychain).
#   - No python3 (the CLT shim can pop an install dialog), no open/osascript.
#
# Env: TAURI_SIGNING_PRIVATE_KEY(_PASSWORD) (updater signature),
#      APPLE_DEVID_CERT_P12_B64 + APPLE_DEVID_CERT_PASSWORD (Developer ID),
#      APPLE_API_KEY_B64 + APPLE_API_KEY_ID + APPLE_API_ISSUER (notarization).
#      Without the API key: RELEASE_DRY_RUN=1 builds a signed but NOT notarized
#      app (warning); a real release fails.
#      Without the Developer ID: dry run only, ad-hoc signed.
# Output: <out>/updater/Companion_<v>_darwin-aarch64.app.tar.gz(.sig)
#         <out>/installers/Companion_<v>_aarch64.dmg
#         <out>/macos-verify.txt (codesign / spctl / stapler output)
set -euo pipefail
STAGE=macos
. "$(dirname "$0")/lib.sh"
OUT=${1:?usage: macos.sh <out-dir>}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
[ "$(uname -s)" = Darwin ] || die "macos.sh runs on macOS only"
need_updater_key
V=$(release_version)
export COMPANION_DESKTOP_VERSION=$V
DRY=${RELEASE_DRY_RUN:-}

HAS_DEVID=""; has_env APPLE_DEVID_CERT_P12_B64 APPLE_DEVID_CERT_PASSWORD && HAS_DEVID=1
HAS_NOTARY=""; has_env APPLE_API_KEY_B64 APPLE_API_KEY_ID APPLE_API_ISSUER && HAS_NOTARY=1
if [ -z "$DRY" ]; then
  [ -n "$HAS_DEVID" ] || die "real release needs APPLE_DEVID_CERT_P12_B64 + APPLE_DEVID_CERT_PASSWORD"
  [ -n "$HAS_NOTARY" ] || die "real release needs APPLE_API_KEY_B64 + APPLE_API_KEY_ID + APPLE_API_ISSUER (notarization)"
fi

WORK=$(mktemp -d "${TMPDIR:-/tmp}/companion-macos.XXXXXX")
KC="$WORK/devid.keychain-db"
cleanup() {
  [ -f "$KC" ] && security delete-keychain "$KC" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

# --- build (ad-hoc signed app + updater tarball) ---------------------------------
npm_ci "$ROOT/web"
npm_ci "$ROOT/desktop"
cd "$ROOT/desktop"
unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_API_KEY APPLE_API_KEY_PATH
B=src-tauri/target/release/bundle
rm -rf "$B/macos" "$B/dmg"
# Tauri's own updater artifacts are not used (re-made below after signing), but
# createUpdaterArtifacts needs the key anyway, which is set.
APPLE_API_ISSUER='' npm run build -- --bundles app
APP=$(ls -d $B/macos/*.app | head -1)
[ -n "$APP" ] && [ -d "$APP" ] || die "no .app produced"
APPNAME=$(basename "$APP")

# --- Developer ID signature -------------------------------------------------------
if [ -n "$HAS_DEVID" ]; then
  OPENSSL=/opt/homebrew/bin/openssl
  [ -x "$OPENSSL" ] || OPENSSL=openssl
  KCPASS=$(openssl rand -hex 24)
  export RELEASE_KCPASS=$KCPASS
  (umask 077
   b64_to_file APPLE_DEVID_CERT_P12_B64 "$WORK/in.p12"
   # Re-wrap the p12 under the throwaway password so `security import` never sees
   # the real one on argv (and never prompts for it). 3DES/SHA1 = what
   # `security import` reads on every macOS.
   PEMF="$WORK/id.pem"
   "$OPENSSL" pkcs12 -in "$WORK/in.p12" -passin env:APPLE_DEVID_CERT_PASSWORD -nodes -out "$PEMF" 2>/dev/null \
     || "$OPENSSL" pkcs12 -legacy -in "$WORK/in.p12" -passin env:APPLE_DEVID_CERT_PASSWORD -nodes -out "$PEMF" \
     || die "cannot open the Developer ID p12 (wrong APPLE_DEVID_CERT_PASSWORD?)"
   "$OPENSSL" pkcs12 -export -in "$PEMF" -out "$WORK/kc.p12" -passout env:RELEASE_KCPASS \
     -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 \
     || die "cannot re-wrap the Developer ID p12"
   rm -f "$PEMF" "$WORK/in.p12")
  security create-keychain -p "$KCPASS" "$KC"
  security set-keychain-settings -lut 21600 "$KC"
  security unlock-keychain -p "$KCPASS" "$KC"
  security import "$WORK/kc.p12" -k "$KC" -f pkcs12 -P "$KCPASS" -A >/dev/null
  rm -f "$WORK/kc.p12"
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KCPASS" "$KC" >/dev/null
  IDENTITY=$(security find-identity -v -p codesigning "$KC" | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1)
  [ -n "$IDENTITY" ] || { security find-identity -p codesigning "$KC" >&2; die "no valid 'Developer ID Application' identity in the p12 (chain via macbox-ca?)"; }
  log "signing with: $IDENTITY (keychain not in the search list)"
  codesign --force --options runtime --timestamp \
    --entitlements src-tauri/Entitlements.plist \
    --keychain "$KC" --sign "$IDENTITY" "$APP"
  codesign --verify --deep --strict --verbose=2 "$APP"
else
  warn "no Developer ID secrets: the app stays ad-hoc signed (dry run only)"
fi

# --- notarize + staple the app ----------------------------------------------------
NOTARIZED=""
if [ -n "$HAS_DEVID" ] && [ -n "$HAS_NOTARY" ]; then
  export APPLE_API_KEY=$APPLE_API_KEY_ID APPLE_API_KEY_PATH="$WORK/AuthKey_${APPLE_API_KEY_ID}.p8"
  b64_to_file APPLE_API_KEY_B64 "$APPLE_API_KEY_PATH"
  TMPDIR=$WORK bash scripts/macos-notarize.sh "$APP"
  NOTARIZED=1
else
  warn "NOT NOTARIZED: APPLE_API_KEY_B64/ID/ISSUER missing (dry run; Gatekeeper will reject this build)"
fi

# --- updater tarball (signed with the minisign key) -------------------------------
TGZ="$WORK/Companion.app.tar.gz"
COPYFILE_DISABLE=1 tar -C "$(dirname "$APP")" -czf "$TGZ" "$APPNAME"
npx tauri signer sign "$TGZ" >/dev/null
take_bundle "$TGZ" "$OUT/updater" "Companion_${V}_darwin-aarch64.app.tar.gz"

# --- dmg (made headless with hdiutil; Tauri's dmg step drives Finder) ------------
DMG="$OUT/installers/Companion_${V}_aarch64.dmg"
mkdir -p "$OUT/installers" "$WORK/dmg"
rm -f "$DMG"
ditto "$APP" "$WORK/dmg/$APPNAME"
ln -s /Applications "$WORK/dmg/Applications"
hdiutil create -quiet -volname "${APPNAME%.app}" -srcfolder "$WORK/dmg" -ov -format UDZO "$DMG"
if [ -n "$HAS_DEVID" ]; then
  codesign --force --timestamp --keychain "$KC" --sign "$IDENTITY" "$DMG"
  [ -z "$NOTARIZED" ] || bash scripts/macos-notarize.sh "$DMG"
fi

# --- verification report ------------------------------------------------------------
T="$WORK/verify-tgz"; mkdir -p "$T"; tar -xzf "$OUT/updater/Companion_${V}_darwin-aarch64.app.tar.gz" -C "$T"
{
  echo "# macOS $V ($( [ -n "$NOTARIZED" ] && echo notarized || echo NOT notarized ))"
  echo "\$ codesign --verify --deep --strict --verbose=2 app"; codesign --verify --deep --strict --verbose=2 "$APP" 2>&1 || true
  echo "\$ codesign -dv app"; codesign -dv --verbose=2 "$APP" 2>&1 | grep -E 'Identifier|Authority|TeamIdentifier|Runtime|flags|Timestamp|Signature=' || true
  echo "\$ codesign -d --entitlements - app"; codesign -d --entitlements - "$APP" 2>&1 | grep -v '^Executable' || true
  echo "\$ xcrun stapler validate app"; xcrun stapler validate "$APP" 2>&1 || true
  echo "\$ spctl -a -vvv -t exec app"; spctl -a -vvv -t exec "$APP" 2>&1 || true
  echo "\$ xcrun stapler validate app (from the updater tarball)"; xcrun stapler validate "$T/$APPNAME" 2>&1 || true
  echo "\$ codesign -dv dmg"; codesign -dv --verbose=2 "$DMG" 2>&1 | grep -E 'Authority|TeamIdentifier|Signature=' || true
  echo "\$ xcrun stapler validate dmg"; xcrun stapler validate "$DMG" 2>&1 || true
  echo "\$ spctl -a -vvv -t install dmg"; spctl -a -vvv -t install "$DMG" 2>&1 || true
} > "$OUT/macos-verify.txt"
cat "$OUT/macos-verify.txt" >&2

if [ -n "$NOTARIZED" ]; then
  spctl -a -t install "$DMG" || die "Gatekeeper rejects the dmg"
  grep -q 'Notarized Developer ID' <<< "$(spctl -a -vvv -t install "$DMG" 2>&1)" || die "dmg is not notarized"
  xcrun stapler validate "$T/$APPNAME" >/dev/null || die "updater tarball app has no stapled ticket"
fi
ls -la "$OUT/updater" "$OUT/installers" >&2
