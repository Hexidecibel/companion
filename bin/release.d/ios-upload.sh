#!/bin/bash
# Release stage: upload a signed IPA to TestFlight (Mac mini via macbox, or CI).
#   bash bin/release.d/ios-upload.sh <file.ipa>
# Env: APPLE_API_KEY_B64, APPLE_API_KEY_ID, APPLE_API_ISSUER.
# The .p8 goes into a temp dir named by API_PRIVATE_KEYS_DIR (altool looks there
# first), never ~/private_keys, and is removed afterwards.
set -euo pipefail
STAGE=ios-upload
. "$(dirname "$0")/lib.sh"
IPA=${1:?usage: ios-upload.sh <file.ipa>}
[ -s "$IPA" ] || die "no IPA at $IPA"
need_env APPLE_API_KEY_B64 APPLE_API_KEY_ID APPLE_API_ISSUER

WORK=$(mktemp -d "${TMPDIR:-/tmp}/companion-asc.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/keys"
b64_to_file APPLE_API_KEY_B64 "$WORK/keys/AuthKey_${APPLE_API_KEY_ID}.p8"
export API_PRIVATE_KEYS_DIR="$WORK/keys"

set +e
xcrun altool --upload-app --type ios --file "$IPA" \
  --apiKey "$APPLE_API_KEY_ID" --apiIssuer "$APPLE_API_ISSUER" 2>&1 | tee "$WORK/altool.log"
RC=${PIPESTATUS[0]}
set -e
[ "$RC" -eq 0 ] || die "altool exited $RC: TestFlight upload failed"
# altool sometimes exits 0 after a failed upload: look for its error markers.
if grep -Eq 'ERROR ITMS|UNEXPECTED_ERROR|ENTITY_ERROR|Error Domain' "$WORK/altool.log"; then
  die "altool reported an upload error (see above)"
fi
log "uploaded $(basename "$IPA") to App Store Connect (TestFlight processing follows)"
