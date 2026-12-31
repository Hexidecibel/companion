#!/bin/bash
# Mark a cross-built Windows exe as an NSIS install, before it is packaged.
#   bash bin/release.d/mark-nsis.sh <exe>
# Tauri's CLI does this itself only on a Windows host; on Linux it warns "Failed
# to add bundler type to the binary" and leaves the placeholder. The app's updater
# reads the marker (tauri-utils platform.rs, __TAURI_BUNDLE_TYPE). Same length, so
# the file layout does not change. Idempotent: cargo may reuse a marked exe.
set -euo pipefail
EXE=${1:?usage: mark-nsis.sh <exe>}
count() { { LC_ALL=C grep -aoF "__TAURI_BUNDLE_TYPE_VAR_$1" "$EXE" || true; } | wc -l; }
[ "$(($(count UNK) + $(count NSS)))" -eq 1 ] \
  || { echo "mark-nsis: expected one bundle marker in $EXE (UNK $(count UNK), NSS $(count NSS))" >&2; exit 1; }
LC_ALL=C sed -i 's/__TAURI_BUNDLE_TYPE_VAR_UNK/__TAURI_BUNDLE_TYPE_VAR_NSS/' "$EXE"
[ "$(count NSS)" -eq 1 ] || { echo "mark-nsis: marking $EXE failed" >&2; exit 1; }
echo "mark-nsis: $EXE is marked NSIS"
