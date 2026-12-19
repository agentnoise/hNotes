#!/usr/bin/env python3
"""Zip the test plugin into hnotes-test-plugin.zip.

Reads pre-built `server/index.wasm` (compiled from `server/index.wat` via
`cargo run --example build_test_plugin_wasm` in the repo root).

Output:
  test-plugin/hnotes-test-plugin.zip   ← upload via Settings → Plugins
"""
from __future__ import annotations

import zipfile
from pathlib import Path

ROOT = Path(__file__).parent
WASM_PATH = ROOT / 'server' / 'index.wasm'
ZIP_OUT = ROOT / 'hnotes-test-plugin.zip'

if not WASM_PATH.exists():
    raise SystemExit(
        f"Missing {WASM_PATH}. Build it first from the repo root:\n"
        f"  cargo run --example build_test_plugin_wasm"
    )

with zipfile.ZipFile(ZIP_OUT, 'w', zipfile.ZIP_DEFLATED) as zf:
    for name, src in [
        ('manifest.json',     ROOT / 'manifest.json'),
        ('views/fence.html',    ROOT / 'views' / 'fence.html'),
        ('views/settings.html', ROOT / 'views' / 'settings.html'),
        ('server/index.wasm', WASM_PATH),
    ]:
        zf.write(src, name)

print(f'Wrote {ZIP_OUT}  ({ZIP_OUT.stat().st_size} bytes)')
