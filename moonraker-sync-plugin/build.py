#!/usr/bin/env python3
"""Build moonraker-sync-plugin and package it for install.

Runs `cargo build --release --target wasm32-unknown-unknown` in the
`server/` crate, copies the produced `.wasm` file into `server/index.wasm`,
then zips manifest.json + server/index.wasm + client/index.js into
`moonraker-sync.zip` at the plugin root.

Prerequisite (one-time on the build host):
  rustup target add wasm32-unknown-unknown

Output:
  moonraker-sync-plugin/moonraker-sync.zip   ← upload via Settings → Plugins
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).parent
SERVER_DIR = ROOT / 'server'
WASM_SRC = SERVER_DIR / 'target' / 'wasm32-unknown-unknown' / 'release' / 'moonraker_sync_plugin.wasm'
WASM_DST = SERVER_DIR / 'index.wasm'
ZIP_OUT = ROOT / 'moonraker-sync.zip'


def run_cargo() -> None:
    print('==> cargo build --release --target wasm32-unknown-unknown')
    result = subprocess.run(
        ['cargo', 'build', '--release', '--target', 'wasm32-unknown-unknown'],
        cwd=SERVER_DIR,
    )
    if result.returncode != 0:
        raise SystemExit(
            f'cargo build failed (exit {result.returncode}).\n'
            f'If you see "could not find ... wasm32-unknown-unknown", install the target:\n'
            f'  rustup target add wasm32-unknown-unknown'
        )


def copy_wasm() -> None:
    if not WASM_SRC.exists():
        raise SystemExit(f'expected build output missing: {WASM_SRC}')
    shutil.copy2(WASM_SRC, WASM_DST)
    size_kb = WASM_DST.stat().st_size / 1024
    print(f'==> copied {WASM_SRC.name} -> {WASM_DST.relative_to(ROOT)} ({size_kb:.0f} KB)')


def build_zip() -> None:
    print(f'==> packaging {ZIP_OUT.name}')
    with zipfile.ZipFile(ZIP_OUT, 'w', zipfile.ZIP_DEFLATED) as zf:
        for name, src in [
            ('manifest.json',     ROOT / 'manifest.json'),
            ('client/index.js',   ROOT / 'client' / 'index.js'),
            ('server/index.wasm', WASM_DST),
        ]:
            if not src.exists():
                raise SystemExit(f'missing source for zip: {src}')
            zf.write(src, name)
    print(f'    -> {ZIP_OUT} ({ZIP_OUT.stat().st_size / 1024:.0f} KB)')


def main() -> int:
    run_cargo()
    copy_wasm()
    build_zip()
    print()
    print('Done. Install via Settings → Plugins → Install plugin → pick moonraker-sync.zip.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
