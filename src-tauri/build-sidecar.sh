#!/usr/bin/env bash
# Build the fused hnotes backend (embed-ui) and stage it as the Tauri sidecar.
#
# Tauri resolves an external binary as `binaries/<name>-<target-triple>`, so we
# build the backend crate at the repo root with the `embed-ui` feature (which
# embeds frontend/dist/ + serves the SPA) and copy it here with the triple
# suffix. Run `npm run build` in frontend/ first so dist/ is current — it's
# embedded into the binary at compile time.
#
# Usage:  ./build-sidecar.sh [--debug]
set -euo pipefail

cd "$(dirname "$0")"
BACKEND_DIR="$(cd .. && pwd)"
TRIPLE="$(rustc -vV | sed -n 's/host: //p')"

PROFILE_FLAG="--release"
PROFILE_DIR="release"
if [[ "${1:-}" == "--debug" ]]; then
  PROFILE_FLAG=""
  PROFILE_DIR="debug"
fi

echo "Building fused backend ($PROFILE_DIR, features=embed-ui) for $TRIPLE ..."
( cd "$BACKEND_DIR" && cargo build $PROFILE_FLAG --features embed-ui )

mkdir -p binaries
cp "$BACKEND_DIR/target/$PROFILE_DIR/hnotes-backend" "binaries/hnotes-backend-$TRIPLE"
echo "Staged binaries/hnotes-backend-$TRIPLE"
