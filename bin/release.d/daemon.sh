#!/bin/bash
# Release stage: daemon npm package (hexi / CI ubuntu). Needs web/dist built
# (web.sh, or CI's web-dist artifact): `npm pack` embeds it (prepack).
#   bash bin/release.d/daemon.sh <out-dir>
# Env: RELEASE_SKIP_TESTS=1 skips the jest run (bin/release --skip-tests).
set -euo pipefail
STAGE=daemon
. "$(dirname "$0")/lib.sh"
OUT=${1:?usage: daemon.sh <out-dir>}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd) # absolute: the stage cd's into web/ or desktop/
[ -f "$ROOT/web/dist/index.html" ] || die "web/dist is missing: run web.sh first"

npm_ci "$ROOT/daemon"
cd "$ROOT/daemon"
npm run build || die "daemon build failed"
if [ -n "${RELEASE_SKIP_TESTS:-}" ]; then
  warn "daemon tests skipped (RELEASE_SKIP_TESTS)"
else
  # Jest with forceExit exits non-zero on open handles even when all tests pass:
  # judge by the summary line, like the workflow always did.
  set +e
  npm test 2>&1 | tee "$OUT/daemon-test-output.txt"
  RC=${PIPESTATUS[0]}
  set -e
  if grep -q "Tests:.*failed" "$OUT/daemon-test-output.txt"; then
    # A few websocket tests wait fixed times and flake when the box is busy
    # (release builds run alongside): retry only the failed suites, once, in band.
    FAILED=$(sed -n 's/^FAIL \(\S*\.test\.ts\).*/\1/p' "$OUT/daemon-test-output.txt" | sort -u)
    [ -n "$FAILED" ] || die "daemon tests failed"
    warn "retrying failed suites once: $(echo $FAILED)"
    set +e
    # shellcheck disable=SC2086
    npx jest --runInBand --forceExit $FAILED 2>&1 | tee "$OUT/daemon-test-retry.txt"
    set -e
    if grep -q "Tests:.*failed" "$OUT/daemon-test-retry.txt" || ! grep -q "Tests:.*passed" "$OUT/daemon-test-retry.txt"; then
      die "daemon tests failed (also on retry)"
    fi
    warn "daemon tests: flaky under load, passed on retry: $(echo $FAILED)"
  fi
  if ! grep -q "Tests:.*passed" "$OUT/daemon-test-output.txt"; then
    log "no test results found (jest rc $RC)"
    [ "$RC" -ne 0 ] || RC=1
    exit "$RC"
  fi
fi
rm -f ./*.tgz
npm pack
mv ./*.tgz "$OUT/"
log "package: $(ls "$OUT"/*.tgz)"
