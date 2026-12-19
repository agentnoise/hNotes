#!/usr/bin/env python3
"""Build the 3D model viewer plugin: the WASM server part, the single-file
view, and model-viewer.zip. Needs Rust with the wasm32-unknown-unknown
target and Python 3; no npm. Run from anywhere: python3 build.py
(--test also runs the Rust and Node tests first)."""

import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SERVER = ROOT / "server"
VIEW_SRC = ROOT / "views" / "src"
VIEW_OUT = ROOT / "views" / "model.html"
ZIP = ROOT / "model-viewer.zip"


def run(*cmd, cwd=ROOT):
    print("+", " ".join(cmd))
    subprocess.run(cmd, cwd=cwd, check=True)


def build_wasm():
    run("cargo", "build", "--release", "--target", "wasm32-unknown-unknown", cwd=SERVER)
    built = SERVER / "target" / "wasm32-unknown-unknown" / "release" / "model_viewer.wasm"
    shutil.copyfile(built, SERVER / "index.wasm")


def build_view():
    """Inline parse.js and viewer.js into the HTML template."""
    script = "\n".join((VIEW_SRC / f).read_text() for f in ("parse.js", "viewer.js"))
    if "</script" in script.lower():
        sys.exit("a view script contains </script>, which would end the inline script")
    html = (VIEW_SRC / "model.html").read_text().replace("/*SCRIPT*/", script)
    for bad in ("http://", "https://", "src=\"", "@import"):
        # The frame can't load anything; catch accidental outside URLs.
        # (Namespace URIs in comments would trip this, so keep them out.)
        if bad in html:
            sys.exit(f"view contains {bad!r}: views must not reference outside resources")
    VIEW_OUT.write_text(html)


def build_zip(manifest):
    files = ["manifest.json", manifest["server"]["wasm"]]
    files += [f["view"] for f in manifest["client"].get("fences", []) if "view" in f]
    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED) as z:
        for f in files:
            z.write(ROOT / f, f)
    return files


def main():
    if "--test" in sys.argv:
        run("cargo", "test", cwd=SERVER)
        run("node", "--test", "tests/parse.test.js")
    manifest = json.loads((ROOT / "manifest.json").read_text())
    build_wasm()
    build_view()
    files = build_zip(manifest)
    for f in files + ["model-viewer.zip"]:
        print(f"{(ROOT / f).stat().st_size:>9,}  {f}")


if __name__ == "__main__":
    main()
