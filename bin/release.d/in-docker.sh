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
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  log "building $IMAGE"
  docker build -t "$IMAGE" "$RELEASE_D/docker" >&2 || die "docker build failed"
fi

log "syncing source -> $BUILD"
rsync -a --delete \
  --exclude=/.git --exclude=node_modules/ --exclude=target/ --exclude=/desktop/src-tauri/gen/ \
  --exclude=/web/dist/ --exclude=/web/dist-desktop/ --exclude=/daemon/dist/ --exclude=/.claude/ \
  "$ROOT/" "$BUILD/"

NAME="companion-release-$WHAT-$$"
trap 'docker kill "$NAME" >/dev/null 2>&1 || true' INT TERM
# APPIMAGE_EXTRACT_AND_RUN + NO_STRIP are set in the image (see Dockerfile).
docker run --rm --name "$NAME" \
  --user "$(id -u):$(id -g)" \
  -v "$BUILD:/src" -v "$OUT:/out" -v "$CACHE:/cache" \
  -e HOME=/cache/home -e CARGO_HOME=/cache/cargo -e npm_config_cache=/cache/npm \
  -e XWIN_CACHE_DIR=/cache/xwin \
  -e COMPANION_DESKTOP_VERSION -e TAURI_SIGNING_PRIVATE_KEY -e TAURI_SIGNING_PRIVATE_KEY_PASSWORD \
  -e RELEASE_FORCE_NPM_CI \
  -w /src "$IMAGE" \
  nice -n 10 bash "bin/release.d/desktop-$WHAT.sh" /out
