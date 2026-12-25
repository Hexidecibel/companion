#!/bin/bash
# Release stage: iOS IPA on the Mac mini via macbox.
#   bash bin/release.d/ios.sh <out-dir>
#
# Strictly headless and keychain-safe (AJ's personal Mac):
#   - Xcode is never asked to sign (it only looks for identities in the search
#     list, and we never touch that): the archive is built with
#     CODE_SIGNING_ALLOWED=NO, then the app is signed by hand with codesign
#     --keychain <throwaway keychain>, the profile embedded, and zipped into an IPA.
#   - No provisioning profile is installed into ~/Library; no Apple ID; no python3.
#
# Env: APPLE_TEAM_ID (always; Tauri wants a development team),
#      APPLE_CERTIFICATE_P12_B64 + APPLE_CERTIFICATE_PASSWORD (Apple Distribution),
#      APPLE_PROVISIONING_PROFILE_B64 (App Store profile for com.hexidecibel.companion),
#      IOS_BUILD_NUMBER (CFBundleVersion;
#      default the version's patch = commit count).
#      Push is native APNs (the daemon sends directly; no Firebase on iOS): the
#      app is signed with aps-environment=production from the App Store profile.
#      Without the distribution cert/profile: RELEASE_DRY_RUN=1 stops after the
#      unsigned archive (<out>/unsigned/Companion.app, not uploadable).
# Output: <out>/Companion_<build>.ipa (signed) and <out>/ios-verify.txt
set -euo pipefail
STAGE=ios
. "$(dirname "$0")/lib.sh"
OUT=${1:?usage: ios.sh <out-dir>}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
[ "$(uname -s)" = Darwin ] || die "ios.sh runs on macOS only"
DRY=${RELEASE_DRY_RUN:-}
BUILD=$(ios_build_number)
case "$BUILD" in '' | *[!0-9]*) die "bad iOS build number '$BUILD'" ;; esac
need_env APPLE_TEAM_ID

HAS_SIGN=""; has_env APPLE_CERTIFICATE_P12_B64 APPLE_CERTIFICATE_PASSWORD APPLE_PROVISIONING_PROFILE_B64 && HAS_SIGN=1
if [ -z "$DRY" ]; then
  [ -n "$HAS_SIGN" ] || die "real release needs APPLE_CERTIFICATE_P12_B64, APPLE_CERTIFICATE_PASSWORD, APPLE_PROVISIONING_PROFILE_B64"
fi

WORK=$(mktemp -d "${TMPDIR:-/tmp}/companion-ios.XXXXXX")
KC="$WORK/dist.keychain-db"
cleanup() {
  [ -f "$KC" ] && security delete-keychain "$KC" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT
PB=/usr/libexec/PlistBuddy

grep -qx aarch64-apple-ios <<< "$(rustup target list --installed 2>/dev/null)" || {
  log "rustup target add aarch64-apple-ios"
  rustup target add aarch64-apple-ios
}

npm_ci "$ROOT/web"
npm_ci "$ROOT/desktop"
cd "$ROOT/desktop"
GEN=src-tauri/gen/apple
# gen/ is not synced (macbox sync deletes it): always a fresh project.
rm -rf "$GEN"
export APPLE_DEVELOPMENT_TEAM=$APPLE_TEAM_ID
npx tauri ios init --ci
COMPANION_APS_ENVIRONMENT=production bash scripts/setup-ios.sh

IOS_DIR=$(ls -d $GEN/*_iOS | head -1)
INFO="$IOS_DIR/Info.plist"
# plutil, not PlistBuddy: PlistBuddy parses the apostrophe as an open quote and
# leaves the name "Companion", which Apple rejects after the upload (ITMS-90129).
APP_NAME="Hexi's Companion"
plutil -replace CFBundleDisplayName -string "$APP_NAME" "$INFO"
plutil -replace CFBundleName -string "$APP_NAME" "$INFO"
$PB -c "Add :ITSAppUsesNonExemptEncryption bool false" "$INFO" 2>/dev/null || $PB -c "Set :ITSAppUsesNonExemptEncryption false" "$INFO"

# Xcode must not sign (see header). DEVELOPMENT_TEAM stays for the bundle seed.
PBX=$(ls $GEN/*.xcodeproj/project.pbxproj | head -1)
sed -i '' \
  -e 's/IPHONEOS_DEPLOYMENT_TARGET = [0-9.]*;/IPHONEOS_DEPLOYMENT_TARGET = 17.0; CODE_SIGNING_ALLOWED = NO; CODE_SIGNING_REQUIRED = NO;/g' \
  -e "s/DEVELOPMENT_TEAM = .*;/DEVELOPMENT_TEAM = $APPLE_TEAM_ID;/" \
  "$PBX"
grep -q 'CODE_SIGNING_ALLOWED = NO' "$PBX" || die "could not turn off Xcode signing in $PBX"

# Tauri does build -> archive -> export; the export (Tauri always passes
# -allowProvisioningUpdates) fails without an Apple ID, which is expected: the
# archive is all we need.
set +e
npx tauri ios build --export-method app-store-connect 2>&1 | tee "$WORK/tauri-ios.log"
RC=${PIPESTATUS[0]}
set -e
# The (expected) failed export leaves distribution logs in TMPDIR: don't litter AJ's Mac.
rm -rf "${TMPDIR:-/tmp}"/companion-desktop_iOS_*.xcdistributionlogs
ARCHIVE=$(find $GEN/build -maxdepth 3 -name '*.xcarchive' -type d | head -1)
[ -n "$ARCHIVE" ] || die "no .xcarchive (tauri ios build exit $RC)"
if [ "$RC" -ne 0 ] && ! grep -qiE 'failed to export|exportArchive' "$WORK/tauri-ios.log"; then
  die "tauri ios build failed before the export step (exit $RC)"
fi
APP=$(ls -d "$ARCHIVE"/Products/Applications/*.app | head -1)
[ -d "$APP" ] || die "no .app in $ARCHIVE"
$PB -c "Set :ApplicationProperties:CFBundleVersion $BUILD" "$ARCHIVE/Info.plist" 2>/dev/null || true
$PB -c "Set :CFBundleVersion $BUILD" "$APP/Info.plist" 2>/dev/null || $PB -c "Add :CFBundleVersion string $BUILD" "$APP/Info.plist"
SHORT=$($PB -c "Print :CFBundleShortVersionString" "$APP/Info.plist")
for k in CFBundleDisplayName CFBundleName; do
  v=$($PB -c "Print :$k" "$APP/Info.plist" 2>/dev/null || true)
  [ "$v" = "$APP_NAME" ] || die "$k is '$v', not '$APP_NAME': Apple would reject the build (ITMS-90129)"
done
log "archive ok: $(basename "$APP") $SHORT ($BUILD)"

if [ -z "$HAS_SIGN" ]; then
  rm -rf "$OUT/unsigned"; mkdir -p "$OUT/unsigned"
  ditto "$APP" "$OUT/unsigned/$(basename "$APP")"
  {
    echo "# iOS $SHORT ($BUILD): UNSIGNED archive only (no distribution cert/profile)"
    $PB -c "Print" "$APP/Info.plist" | grep -E 'CFBundle(Version|ShortVersionString|Identifier|DisplayName)|ITSApp|MinimumOSVersion'
    lipo -info "$APP/$($PB -c 'Print :CFBundleExecutable' "$APP/Info.plist")"
  } > "$OUT/ios-verify.txt"
  cat "$OUT/ios-verify.txt" >&2
  warn "iOS: unsigned archive only (dry run); no IPA"
  exit 0
fi

# --- manual signing with a throwaway keychain --------------------------------------
OPENSSL=/opt/homebrew/bin/openssl
[ -x "$OPENSSL" ] || OPENSSL=openssl
KCPASS=$(openssl rand -hex 24)
export RELEASE_KCPASS=$KCPASS
(umask 077
 b64_to_file APPLE_CERTIFICATE_P12_B64 "$WORK/in.p12"
 "$OPENSSL" pkcs12 -in "$WORK/in.p12" -passin env:APPLE_CERTIFICATE_PASSWORD -nodes -out "$WORK/id.pem" 2>/dev/null \
   || "$OPENSSL" pkcs12 -legacy -in "$WORK/in.p12" -passin env:APPLE_CERTIFICATE_PASSWORD -nodes -out "$WORK/id.pem" \
   || die "cannot open the distribution p12 (wrong APPLE_CERTIFICATE_PASSWORD?)"
 "$OPENSSL" pkcs12 -export -in "$WORK/id.pem" -out "$WORK/kc.p12" -passout env:RELEASE_KCPASS \
   -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 || die "cannot re-wrap the distribution p12"
 rm -f "$WORK/id.pem" "$WORK/in.p12")
security create-keychain -p "$KCPASS" "$KC"
security set-keychain-settings -lut 21600 "$KC"
security unlock-keychain -p "$KCPASS" "$KC"
security import "$WORK/kc.p12" -k "$KC" -f pkcs12 -P "$KCPASS" -A >/dev/null
rm -f "$WORK/kc.p12"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KCPASS" "$KC" >/dev/null
IDENTITY=$(security find-identity -v -p codesigning "$KC" | sed -n 's/.*"\(Apple Distribution: .*\)"/\1/p' | head -1)
[ -n "$IDENTITY" ] || IDENTITY=$(security find-identity -v -p codesigning "$KC" | sed -n 's/.*"\(iPhone Distribution: .*\)"/\1/p' | head -1)
[ -n "$IDENTITY" ] || { security find-identity -p codesigning "$KC" >&2; die "no valid Apple Distribution identity in the p12"; }

PROFILE="$WORK/profile.mobileprovision"
b64_to_file APPLE_PROVISIONING_PROFILE_B64 "$PROFILE"
security cms -D -i "$PROFILE" > "$WORK/profile.plist"
BUNDLE_ID=$($PB -c "Print :CFBundleIdentifier" "$APP/Info.plist")
APPID=$($PB -c "Print :Entitlements:application-identifier" "$WORK/profile.plist")
[ "$APPID" = "$APPLE_TEAM_ID.$BUNDLE_ID" ] || die "profile is for $APPID, app is $APPLE_TEAM_ID.$BUNDLE_ID"
$PB -c "Print :ProvisionsAllDevices" "$WORK/profile.plist" >/dev/null 2>&1 && die "profile is an enterprise profile"
$PB -c "Print :ProvisionedDevices" "$WORK/profile.plist" >/dev/null 2>&1 && die "profile is ad-hoc/development, not App Store"
[ "$($PB -c "Print :Entitlements:aps-environment" "$WORK/profile.plist" 2>/dev/null)" = production ] \
  || die "profile has no aps-environment=production: enable Push Notifications on the App ID and regenerate the App Store profile"

# Entitlements as Xcode's archive + app-store export make them: the project's
# entitlements file, plus identity keys from the profile.
ENT="$WORK/app.entitlements"
PROJ_ENT=$(ls "$IOS_DIR"/*.entitlements 2>/dev/null | head -1 || true)
if [ -n "$PROJ_ENT" ]; then cp "$PROJ_ENT" "$ENT"; else
  printf '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict/></plist>\n' > "$ENT"
fi
for k in application-identifier com.apple.developer.team-identifier get-task-allow beta-reports-active aps-environment; do
  v=$($PB -c "Print :Entitlements:$k" "$WORK/profile.plist" 2>/dev/null) || continue
  case "$k" in
    aps-environment) $PB -c "Print :$k" "$ENT" >/dev/null 2>&1 || continue ;; # only if the app asks for push
  esac
  $PB -c "Delete :$k" "$ENT" 2>/dev/null || true
  case "$v" in true | false) $PB -c "Add :$k bool $v" "$ENT" ;; *) $PB -c "Add :$k string $v" "$ENT" ;; esac
done

cp "$PROFILE" "$APP/embedded.mobileprovision"
rm -rf "$APP/_CodeSignature"
codesign --force --timestamp=none --generate-entitlement-der \
  --entitlements "$ENT" --keychain "$KC" --sign "$IDENTITY" "$APP"
codesign --verify --strict --verbose=2 "$APP"
codesign -d --entitlements - --xml "$APP" 2>/dev/null > "$WORK/signed-ents.plist" || true
[ "$($PB -c "Print :aps-environment" "$WORK/signed-ents.plist" 2>/dev/null)" = production ] \
  || die "signed app lacks aps-environment=production (push would not work)"

IPA="$OUT/Companion_${BUILD}.ipa"
rm -rf "$WORK/ipa" "$IPA"; mkdir -p "$WORK/ipa/Payload"
ditto "$APP" "$WORK/ipa/Payload/$(basename "$APP")"
(cd "$WORK/ipa" && zip -qry "$IPA" Payload)
{
  echo "# iOS $SHORT ($BUILD) signed: $IDENTITY"
  $PB -c "Print" "$APP/Info.plist" | grep -E 'CFBundle(Version|ShortVersionString|Identifier|DisplayName|Name)|ITSApp|MinimumOSVersion'
  echo "aps-environment: $($PB -c "Print :aps-environment" "$WORK/signed-ents.plist" 2>/dev/null || echo MISSING)"
  codesign -dv --verbose=2 "$APP" 2>&1 | grep -E 'Identifier|Authority|TeamIdentifier' || true
  codesign -d --entitlements - "$APP" 2>&1 | grep -v '^Executable' || true
} > "$OUT/ios-verify.txt"
cat "$OUT/ios-verify.txt" >&2
log "ipa: $IPA"
