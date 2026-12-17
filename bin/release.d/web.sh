#!/bin/bash
# Release stage: web client (hexi / CI ubuntu). Builds web/dist and copies it to
# <out>/web-dist (the daemon package embeds it, see daemon.sh).
#   bash bin/release.d/web.sh <out-dir>
set -euo pipefail
STAGE=web
. "$(dirname "$0")/lib.sh"
OUT=${1:?usage: web.sh <out-dir>}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd) # absolute: the stage cd's into web/ or desktop/

npm_ci "$ROOT/web"
(cd "$ROOT/web" && npm run build) || die "web build failed"
rm -rf "$OUT/web-dist"
cp -R "$ROOT/web/dist" "$OUT/web-dist"
log "web-dist: $(find "$OUT/web-dist" -type f | wc -l | tr -d ' ') files"
