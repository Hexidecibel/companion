# shellcheck shell=bash
# Shared helpers for bin/release and the stage scripts in bin/release.d/.
#
# Sourced by every stage. Must stay bash 3.2 compatible (the Mac mini's /bin/bash)
# and BSD-tool friendly: no mapfile, no ${x,,}, no GNU-only flags on the Mac paths.
#
# Stage contract: `bash bin/release.d/<stage>.sh <out-dir>`; inputs come from the
# environment (secrets as the same *_B64 / *_PASSWORD names the GitHub workflow
# uses), outputs land in <out-dir> with their final release file names. The same
# scripts run in CI (.github/workflows/release.yml), on hexi and on the Mac mini.

RELEASE_D=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$RELEASE_D/../.." && pwd)

log() { printf '[%s %s] %s\n' "${STAGE:-release}" "$(date +%H:%M:%S)" "$*" >&2; }
warn() { printf '[%s] WARNING: %s\n' "${STAGE:-release}" "$*" >&2; }
die() {
  # ::error:: is picked up by GitHub Actions; harmless elsewhere.
  printf '::error::[%s] %s\n' "${STAGE:-release}" "$*" >&2
  exit 1
}

# need_env VAR... : fail with the list of every unset variable (names only).
need_env() {
  local v missing=""
  for v in "$@"; do
    [ -n "${!v:-}" ] || missing="$missing $v"
  done
  [ -z "$missing" ] || die "missing required secret(s)/env:$missing (see bin/release --secrets)"
}

# has_env VAR... : true when all are set and non-empty.
has_env() {
  local v
  for v in "$@"; do [ -n "${!v:-}" ] || return 1; done
  return 0
}

# b64_to_file VAR path : decode a base64 env value into a 0600 file (value never echoed).
b64_to_file() {
  (umask 077 && printf '%s' "${!1}" | base64 --decode > "$2") || die "cannot decode \$$1"
  [ -s "$2" ] || die "\$$1 decoded to an empty file"
}

# The release version, 1.0.<commit count>. bin/release exports
# COMPANION_DESKTOP_VERSION (the Mac copy has no usable .git), CI computes it.
release_version() {
  if [ -n "${COMPANION_DESKTOP_VERSION:-}" ]; then
    echo "$COMPANION_DESKTOP_VERSION"
  else
    (cd "$ROOT/desktop" && node scripts/desktop-version.cjs --print)
  fi
}

# The iOS CFBundleVersion: the commit count (= the version's patch), monotonic
# on main and identical for local and CI builds (CFBundleShortVersionString
# stays 1.0.0, so TestFlight orders builds by this number alone).
ios_build_number() {
  if [ -n "${IOS_BUILD_NUMBER:-}" ]; then
    echo "$IOS_BUILD_NUMBER"
  else
    release_version | sed 's/.*\.//'
  fi
}

# npm_ci <dir> : `npm ci` with devDependencies (NODE_ENV=production is global on
# hexi). Outside CI it is skipped when package-lock.json has not changed since
# the last install in that dir (stamp in node_modules/.release-lockhash).
npm_ci() {
  local dir=$1 hash stamp
  if [ -n "${RELEASE_SKIP_NPM_CI:-}" ]; then
    log "npm ci $dir: skipped (RELEASE_SKIP_NPM_CI, e.g. macbox sync already installed)"
    return 0
  fi
  stamp="$dir/node_modules/.release-lockhash"
  hash=$(cat "$dir/package-lock.json" | (shasum -a 256 2>/dev/null || sha256sum) | cut -c1-64)
  if [ -z "${GITHUB_ACTIONS:-}" ] && [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$hash" ] \
     && [ -z "${RELEASE_FORCE_NPM_CI:-}" ]; then
    log "npm ci $dir: lockfile unchanged, keeping node_modules"
    return 0
  fi
  log "npm ci $dir"
  (cd "$dir" && npm ci --include=dev --no-audit --no-fund) || die "npm ci failed in $dir"
  echo "$hash" > "$stamp"
}

# sha256 of a file, portable (Linux sha256sum, macOS shasum).
sha256_of() { (sha256sum "$1" 2>/dev/null || shasum -a 256 "$1") | cut -c1-64; }

# Newest Android build-tools binary (apksigner, aapt2, zipalign).
android_tool() {
  local sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}} v
  v=$(ls "$sdk/build-tools" 2>/dev/null | sort -V | tail -1)
  [ -n "$v" ] && [ -x "$sdk/build-tools/$v/$1" ] || die "$1 not found under $sdk/build-tools"
  echo "$sdk/build-tools/$v/$1"
}

# take_bundle <file> <updater-dir> <published-name> : copy an updater bundle and
# its minisign .sig under the feed's name (publish-update's BUNDLE pattern).
take_bundle() {
  [ -s "$1" ] && [ -s "$1.sig" ] || die "updater bundle or signature missing: $1"
  mkdir -p "$2"
  cp "$1" "$2/$3"
  cp "$1.sig" "$2/$3.sig"
}

# need_updater_key : the updater bundles need the minisign key (desktop-version.cjs
# turns createUpdaterArtifacts on only when it is set).
need_updater_key() { need_env TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD; }
