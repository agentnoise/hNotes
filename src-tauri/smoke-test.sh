#!/usr/bin/env bash
# Start the bundled server the way the desktop app does and check that it
# serves the app and the API. Run after build-sidecar.sh / build-installers.sh.
set -euo pipefail

cd "$(dirname "$0")"
TRIPLE="$(rustc -vV | sed -n 's/host: //p')"
BIN="$PWD/binaries/hnotes-backend-$TRIPLE"
case "$TRIPLE" in *windows*) BIN="$BIN.exe" ;; esac

WORK="$(mktemp -d)"
mkdir "$WORK/data"
DATA="$WORK/data"
# A Windows program needs a Windows path.
if command -v cygpath >/dev/null; then DATA="$(cygpath -m "$DATA")"; fi

cd "$WORK"
HNOTES_DATA_DIR="$DATA" "$BIN" > out.log 2>&1 &
PID=$!
trap 'kill "$PID" 2>/dev/null || true' EXIT

URL=""
for _ in $(seq 60); do
  URL="$(sed -n 's/.*HNOTES_LISTENING_ON=\(http[^[:space:]]*\).*/\1/p' out.log | head -1)"
  [ -n "$URL" ] && break
  sleep 0.5
done
if [ -z "$URL" ]; then echo "the server didn't start:"; cat out.log; exit 1; fi

page="$(curl -fsS --retry 5 --retry-connrefused --max-time 10 "$URL/")"
grep -qi '<!doctype html' <<< "$page" || { echo "no app page at $URL"; exit 1; }
status="$(curl -fsS --max-time 10 "$URL/api/v1/auth/status")"
grep -q '"pincode_set":false' <<< "$status" || { echo "unexpected status: $status"; exit 1; }
curl -fsS --max-time 10 -H 'Content-Type: application/json' \
  -d '{"pin":"482915","remember":false}' "$URL/api/v1/auth/setup" > /dev/null
[ -f "$WORK/data/.pincode.json" ] || { echo "nothing was saved in the data folder"; exit 1; }
echo "ok: $URL serves the app and the API, and saves its data"
