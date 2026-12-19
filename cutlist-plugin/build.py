#!/usr/bin/env python3
"""Build the Cut list plugin: release WASM -> server/index.wasm -> cutlist.zip."""
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SERVER = ROOT / "server"
WASM = SERVER / "target" / "wasm32-unknown-unknown" / "release" / "cutlist.wasm"


def main() -> int:
    subprocess.run(
        ["cargo", "build", "--release", "--target", "wasm32-unknown-unknown"],
        cwd=SERVER,
        check=True,
    )
    shutil.copyfile(WASM, SERVER / "index.wasm")
    out = ROOT / "cutlist.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(ROOT / "manifest.json", "manifest.json")
        z.write(SERVER / "index.wasm", "server/index.wasm")
    print(f"{out} ({out.stat().st_size} bytes; index.wasm {(SERVER / 'index.wasm').stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
