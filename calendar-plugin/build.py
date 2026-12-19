#!/usr/bin/env python3
"""Build the Calendar plugin: release WASM -> server/index.wasm -> calendar.zip."""
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SERVER = HERE / "server"
TARGET = "wasm32-unknown-unknown"


def main() -> int:
    subprocess.run(["cargo", "build", "--release", "--target", TARGET], cwd=SERVER, check=True)
    built = SERVER / "target" / TARGET / "release" / "calendar.wasm"
    wasm = SERVER / "index.wasm"
    shutil.copyfile(built, wasm)
    out = HERE / "calendar.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(HERE / "manifest.json", "manifest.json")
        z.write(wasm, "server/index.wasm")
    print(f"{wasm.relative_to(HERE)}: {wasm.stat().st_size:,} bytes")
    print(f"{out.relative_to(HERE)}: {out.stat().st_size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
