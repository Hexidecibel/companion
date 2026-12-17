# shellcheck shell=bash
# Release secrets loader, sourced by bin/release on hexi (never on the Mac or CI).
#
# Each secret uses the same name as the GitHub Actions secret. Order of
# precedence, first hit wins:
#   1. already in the environment
#   2. a local file on hexi (below)
#   3. Infisical, via the refs in bin/release.d/release.cush-secrets
#      (inject --check --json finds what resolves, then only those are loaded,
#      because `inject --env --no-prompt` prints nothing if any ref is missing)
#   4. derived (APPLE_TEAM_ID from the Developer ID certificate's OU)
# Values are only ever exported; nothing is printed, written to the repo or put
# on a command line. RELEASE_SECRET_SRC_<NAME> records where each came from.

RELEASE_SECRETS="TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
APPLE_DEVID_CERT_P12_B64 APPLE_DEVID_CERT_PASSWORD
APPLE_API_KEY_B64 APPLE_API_KEY_ID APPLE_API_ISSUER
APPLE_CERTIFICATE_P12_B64 APPLE_CERTIFICATE_PASSWORD APPLE_PROVISIONING_PROFILE_B64 APPLE_TEAM_ID
ANDROID_KEYSTORE_B64 ANDROID_KEYSTORE_PASSWORD GOOGLE_SERVICES_JSON_B64 GOOGLE_SERVICE_INFO_PLIST_B64"

# Which secrets each target needs. A real (non-dry) run refuses to start when
# one is missing; a dry run downgrades what it can (see bin/release).
secrets_for_target() {
  case "$1" in
    web | daemon) echo "" ;;
    android) echo "ANDROID_KEYSTORE_B64 GOOGLE_SERVICES_JSON_B64" ;;
    linux | windows) echo "TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD" ;;
    macos) echo "TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD APPLE_DEVID_CERT_P12_B64 APPLE_DEVID_CERT_PASSWORD APPLE_API_KEY_B64 APPLE_API_KEY_ID APPLE_API_ISSUER" ;;
    ios) echo "APPLE_CERTIFICATE_P12_B64 APPLE_CERTIFICATE_PASSWORD APPLE_PROVISIONING_PROFILE_B64 APPLE_TEAM_ID GOOGLE_SERVICE_INFO_PLIST_B64 APPLE_API_KEY_B64 APPLE_API_KEY_ID APPLE_API_ISSUER" ;;
  esac
}

# How to store one in Infisical (printed for missing secrets; no values involved).
secret_entry_cmd() {
  local k=$1 type="" label
  label=$(printf '%s' "$k" | tr 'A-Z_' 'a-z-')
  case "$k" in *_B64) type=" --type file" ;; esac
  printf '/home/hexi/local/src/cush-tools/bin/secure-entry companion-%s%s --save-to-secrets inf://prod/companion/%s --bg' \
    "$label" "$type" "$k"
}

_secret_from_file() { # name source file [b64]
  local v
  [ -z "${!1:-}" ] && [ -s "$3" ] || return 0
  if [ "${4:-}" = b64 ]; then
    v=$(base64 -w0 < "$3")
  else
    v=$(tr -d '\r' < "$3") # $(...) drops the trailing newline
  fi
  [ -n "$v" ] || return 0
  export "$1=$v"
  eval "RELEASE_SECRET_SRC_$1=\$2"
}

secrets_load() {
  local k main sig manifest tmp json resolved
  # The release worktree has no gitignored files: local copies live in the main checkout.
  main=${RELEASE_MAIN_ROOT:-$ROOT}
  sig=$HOME/.companion/signing
  for k in $RELEASE_SECRETS; do
    [ -n "${!k:-}" ] && eval "RELEASE_SECRET_SRC_$k=env"
  done
  _secret_from_file TAURI_SIGNING_PRIVATE_KEY "local $sig/updater.key" "$sig/updater.key"
  _secret_from_file TAURI_SIGNING_PRIVATE_KEY_PASSWORD "local $sig/updater.key.pass" "$sig/updater.key.pass"
  _secret_from_file APPLE_DEVID_CERT_P12_B64 "local $sig/devid.p12" "$sig/devid.p12" b64
  _secret_from_file APPLE_DEVID_CERT_PASSWORD "local $sig/devid.p12.pass" "$sig/devid.p12.pass"
  _secret_from_file ANDROID_KEYSTORE_B64 "local desktop/debug.keystore" "$main/desktop/debug.keystore" b64
  # The checked-out desktop/google-services.json may predate the package rename
  # (com.companion.codeapp only): use it only if it has a client for the app.
  if grep -q '"package_name": *"com.hexidecibel.companion"' "$main/desktop/google-services.json" 2>/dev/null; then
    _secret_from_file GOOGLE_SERVICES_JSON_B64 "local desktop/google-services.json" "$main/desktop/google-services.json" b64
  fi
  if grep -A1 '<key>BUNDLE_ID</key>' "$main/desktop/GoogleService-Info.plist" 2>/dev/null | grep -q '>com.hexidecibel.companion<'; then
    _secret_from_file GOOGLE_SERVICE_INFO_PLIST_B64 "local desktop/GoogleService-Info.plist" "$main/desktop/GoogleService-Info.plist" b64
  fi

  # Infisical for the rest.
  manifest="$RELEASE_D/release.cush-secrets"
  tmp=$(mktemp -d)
  awk '/^\[secrets\]/{exit} {print}' "$manifest" > "$tmp/head"
  json=$(/home/hexi/local/src/cush-tools/bin/inject --manifest "$manifest" --check --json --no-prompt 2>/dev/null || true)
  resolved=$(printf '%s' "$json" | jq -r '.resolved[]?' 2>/dev/null || true)
  { cat "$tmp/head"; echo "[secrets]"; } > "$tmp/m.cush-secrets"
  local n=0
  for k in $resolved; do
    [ -n "${!k:-}" ] && continue
    grep -E "^$k = " "$manifest" >> "$tmp/m.cush-secrets"
    n=$((n + 1))
  done
  if [ "$n" -gt 0 ]; then
    local exports
    exports=$(/home/hexi/local/src/cush-tools/bin/inject --manifest "$tmp/m.cush-secrets" --env --no-prompt 2>/dev/null) \
      || { rm -rf "$tmp"; echo "secrets: inject --env failed for the resolved Infisical refs" >&2; return 1; }
    eval "$exports"
    for k in $resolved; do
      [ -z "$(eval "echo \${RELEASE_SECRET_SRC_$k:-}")" ] && [ -n "${!k:-}" ] && eval "RELEASE_SECRET_SRC_$k=infisical"
    done
  fi
  rm -rf "$tmp"

  # Team ID: the OU of the Developer ID certificate (same team as the App Store certs).
  if [ -z "${APPLE_TEAM_ID:-}" ] && [ -n "${APPLE_DEVID_CERT_P12_B64:-}" ] && [ -n "${APPLE_DEVID_CERT_PASSWORD:-}" ]; then
    local ou
    ou=$(printf '%s' "$APPLE_DEVID_CERT_P12_B64" | base64 -d \
      | { openssl pkcs12 -nokeys -clcerts -passin env:APPLE_DEVID_CERT_PASSWORD 2>/dev/null \
          || true; } | openssl x509 -noout -subject -nameopt multiline 2>/dev/null \
      | sed -n 's/^ *organizationalUnitName *= *//p' | head -1)
    if [ -z "$ou" ]; then
      ou=$(printf '%s' "$APPLE_DEVID_CERT_P12_B64" | base64 -d \
        | { openssl pkcs12 -legacy -nokeys -clcerts -passin env:APPLE_DEVID_CERT_PASSWORD 2>/dev/null || true; } \
        | openssl x509 -noout -subject -nameopt multiline 2>/dev/null \
        | sed -n 's/^ *organizationalUnitName *= *//p' | head -1)
    fi
    if [ -n "$ou" ]; then
      export APPLE_TEAM_ID=$ou
      RELEASE_SECRET_SRC_APPLE_TEAM_ID="derived (Developer ID certificate OU)"
    fi
  fi
  return 0
}

# secrets_missing <target>... : names (deduplicated) the targets need but lack.
secrets_missing() {
  local t k out=""
  for t in "$@"; do
    for k in $(secrets_for_target "$t"); do
      [ -n "${!k:-}" ] && continue
      case " $out " in *" $k "*) ;; *) out="$out $k" ;; esac
    done
  done
  echo "${out# }"
}

secrets_report() {
  local k src t users
  printf '%-34s %-46s %s\n' SECRET SOURCE "NEEDED BY"
  for k in $RELEASE_SECRETS; do
    src=$(eval "echo \${RELEASE_SECRET_SRC_$k:-}")
    [ -n "$src" ] || src=MISSING
    [ "$k" = ANDROID_KEYSTORE_PASSWORD ] && [ "$src" = MISSING ] && src='default "android"'
    users=""
    for t in android linux windows macos ios; do
      case " $(secrets_for_target $t) " in *" $k "*) users="$users $t" ;; esac
    done
    printf '%-34s %-46s %s\n' "$k" "$src" "${users# }"
  done
  local miss=""
  for k in $RELEASE_SECRETS; do
    [ "$k" = ANDROID_KEYSTORE_PASSWORD ] && continue
    [ -n "${!k:-}" ] || miss="$miss $k"
  done
  if [ -n "$miss" ]; then
    echo
    echo "Store the missing ones in Infisical (secure form, value never in chat or argv):"
    for k in $miss; do echo "  $(secret_entry_cmd "$k")"; done
  fi
}
