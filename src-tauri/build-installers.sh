#!/usr/bin/env bash
# Full desktop installer build (§68, Phase 3): SPA -> sidecar -> OS bundles.
#
# Produces, for the host OS:
#   Linux   : .deb, .rpm, .AppImage   (in src-tauri/target/release/bundle/)
#   Windows : .msi, NSIS .exe
#   macOS   : .app, .dmg
#
# Prereqs: Rust, Node, `npm install` at the repo root (Tauri CLI), and the
# platform webview deps (Linux: webkit2gtk-4.1 + friends). See
# documentation/desktop_build.md.
#
# Usage:  ./build-installers.sh [extra tauri build args]
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

echo "==> Building the SPA (embedded into the backend sidecar at compile time)"
( cd "$ROOT/frontend" && npm run build )

echo "==> Building + staging the release backend sidecar"
"$HERE/build-sidecar.sh"

echo "==> Bundling installers with tauri"
# linuxdeploy (the AppImage packager) ships as an AppImage itself and can't
# FUSE-mount inside many CI/container environments; extract-and-run avoids it.
# Harmless on non-Linux hosts.
cd "$ROOT"
# The app carries the backend's version, so the installers and the release
# tag name the same one.
VERSION="$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)"
APPIMAGE_EXTRACT_AND_RUN=1 npx tauri build --config "{\"version\":\"$VERSION\"}" "$@"

echo "==> Done. Bundles in src-tauri/target/release/bundle/"
