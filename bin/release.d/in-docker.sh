#!/bin/bash
# Run a desktop release stage (linux | windows) in the companion-release-builder
# container on hexi: Ubuntu 24.04 like CI's ubuntu-latest, node 20, rust stable,
# cargo-xwin + NSIS for the Windows cross build. Nothing is installed on hexi.
#
#   bash bin/release.d/in-docker.sh <linux|windows> <out-dir>
#
# The stage gets its own copy of the source tree (rsync of $ROOT, without .git,
# node_modules, target, gen) under $RELEASE_STATE/build-<stage>, so stages can run
# in parallel and node_modules / cargo target survive between releases. Caches
# (cargo registry, npm, xwin MSVC download) live in $RELEASE_STATE/docker-cache.
# Runs as the calling uid; secrets go in with `docker run -e NAME` (value taken
# from this environment, never on a command line).
# Docker access: direct when this user can reach the daemon (CI, docker group,
# DOCKER_HOST). On hexi after cush-tools bin/harden-sudo (no docker group) it goes
# through the narrow root helper `sudo -n /usr/local/sbin/hexi-release-build`
# (cush-tools config/harden/helpers): same image, flags and mounts, but the paths
# are fixed there, so RELEASE_STATE must stay the default and <out-dir> must be
# $RELEASE_STATE/<version>/<stage>. RELEASE_DOCKER=direct|helper forces a mode.
# Env: COMPANION_DESKTOP_VERSION (required: the copy has no .git),
#      TAURI_SIGNING_PRIVATE_KEY(_PASSWORD), RELEASE_STATE (default
#      ~/.local/state/companion-release).
set -euo pipefail
WHAT=${1:?usage: in-docker.sh <linux|windows> <out-dir>}
STAGE="docker-$WHAT"
. "$(dirname "$0")/lib.sh"
OUT=${2:?usage: in-docker.sh <linux|windows> <out-dir>}
case "$WHAT" in linux | windows) ;; *) die "unknown stage $WHAT" ;; esac
[ -n "${COMPANION_DESKTOP_VERSION:-}" ] || die "COMPANION_DESKTOP_VERSION must be set"
STATE=${RELEASE_STATE:-$HOME/.local/state/companion-release}
BUILD="$STATE/build-$WHAT"
CACHE="$STATE/docker-cache"
mkdir -p "$BUILD" "$CACHE/home" "$OUT"
OUT=$(cd "$OUT" && pwd)

# Image tag follows the Dockerfile + shim content: edits rebuild it, otherwise reuse.
TAG=$(cat "$RELEASE_D/docker/Dockerfile" "$RELEASE_D/docker/appimage-shim.sh" | sha256sum | cut -c1-12)
IMAGE="companion-release-builder:$TAG"

sync_src() {
  log "syncing source -> $BUILD"
  rsync -a --delete \
    --exclude=/.git --exclude=node_modules/ --exclude=target/ --exclude=/desktop/src-tauri/gen/ \
    --exclude=/web/dist/ --exclude=/web/dist-desktop/ --exclude=/daemon/dist/ --exclude=/.claude/ \
    "$ROOT/" "$BUILD/"
}

HELPER=/usr/local/sbin/hexi-release-build
use_helper() {
  case "${RELEASE_DOCKER:-auto}" in
    helper) return 0 ;;
    direct) return 1 ;;
  esac
  # Never probe with `docker`: on hexi that is a shim that refuses (and logs) without a tty.
  # A shell started before hexi left the docker group still carries it, so the socket
  # looks writable; `id -nG <user>` reads the current group database instead.
  [ -x "$HELPER" ] && [ -z "${DOCKER_HOST:-}" ] || return 1
  [ ! -w /var/run/docker.sock ] || ! id -nG "$(id -un)" | tr ' ' '\n' | grep -qx docker
}

if use_helper; then
  [ "$STATE" = "$HOME/.local/state/companion-release" ] \
    || die "RELEASE_STATE must be the default with $HELPER (its paths are fixed)"
  [ "$OUT" = "$STATE/$COMPANION_DESKTOP_VERSION/$WHAT" ] \
    || die "out dir must be $STATE/$COMPANION_DESKTOP_VERSION/$WHAT with $HELPER (got $OUT)"
  log "docker via sudo -n $HELPER"
  sudo -n "$HELPER" ensure-image "$RELEASE_D/docker" "$TAG" >&2 || die "image build via $HELPER failed"
  sync_src
  # sudoers keeps TAURI_SIGNING_PRIVATE_KEY(_PASSWORD) + RELEASE_FORCE_NPM_CI for the helper.
  exec sudo -n "$HELPER" run "$WHAT" "$COMPANION_DESKTOP_VERSION" "$TAG"
fi

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  log "building $IMAGE"
  docker build -t "$IMAGE" "$RELEASE_D/docker" >&2 || die "docker build failed"
fi

sync_src

NAME="companion-release-$WHAT-$$"
trap 'docker kill "$NAME" >/dev/null 2>&1 || true' INT TERM
# APPIMAGE_EXTRACT_AND_RUN + NO_STRIP are set in the image (see Dockerfile).
docker run --rm --name "$NAME" \
  --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt no-new-privileges \
  -v "$BUILD:/src" -v "$OUT:/out" -v "$CACHE:/cache" \
  -e HOME=/cache/home -e CARGO_HOME=/cache/cargo -e npm_config_cache=/cache/npm \
  -e XWIN_CACHE_DIR=/cache/xwin \
  -e COMPANION_DESKTOP_VERSION -e TAURI_SIGNING_PRIVATE_KEY -e TAURI_SIGNING_PRIVATE_KEY_PASSWORD \
  -e RELEASE_FORCE_NPM_CI \
  -w /src "$IMAGE" \
  nice -n 10 bash "bin/release.d/desktop-$WHAT.sh" /out
