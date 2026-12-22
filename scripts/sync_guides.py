#!/usr/bin/env python3
"""Copy the feature guides into documentation/guides/.

The guides are written as notes, in the `hnotes Docs/` folder of an hnotes
workspace. This turns them into pages that read well on GitHub: no frontmatter,
and [[wikilinks]] become ordinary links.

    python3 scripts/sync_guides.py <folder, or the .zip from "Export as ZIP">

Pages whose note is gone are removed.
"""
import re
import sys
import zipfile
from pathlib import Path
from urllib.parse import quote

OUT = Path(__file__).resolve().parent.parent / "documentation" / "guides"
# Fenced blocks and inline code keep their text: they show the syntax itself.
CODE = re.compile(r"(^(`{3,}).*?^\2`*[ \t]*$|(`+)(?!`).+?(?<!`)\3(?!`))", re.S | re.M)
LINK = re.compile(r"(?<!!)\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\\?\|([^\]]+))?\]\]")


def read_notes(source: Path) -> dict[str, str]:
    if source.is_dir():
        return {p.stem: p.read_text("utf-8") for p in source.glob("*.md") if p.name[0] != "."}
    with zipfile.ZipFile(source) as z:
        return {Path(n).stem: z.read(n).decode("utf-8")
                for n in z.namelist() if n.endswith(".md") and Path(n).name[0] != "."}


def page(name: str) -> str:
    return "README.md" if name == "Index" else f"{name}.md"


def convert(text: str, names: set[str]) -> str:
    text = re.sub(r"\A---\n.*?\n---\n+", "", text, flags=re.S)

    def link(m: re.Match) -> str:
        target = m[1].strip().split("/")[-1]
        label = m[2] or m[1].strip()
        return f"[{label}]({quote(page(target), safe='')})" if target in names else label

    parts, last = [], 0
    for code in CODE.finditer(text):
        parts += [LINK.sub(link, text[last:code.start()]), code[0]]
        last = code.end()
    parts.append(LINK.sub(link, text[last:]))
    return "".join(parts).rstrip() + "\n"


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    notes = read_notes(Path(sys.argv[1]))
    if "Index" not in notes:
        sys.exit("No Index.md there: is this the hnotes Docs folder?")
    OUT.mkdir(parents=True, exist_ok=True)
    wanted = {page(n) for n in notes}
    for old in OUT.glob("*.md"):
        if old.name not in wanted:
            old.unlink()
            print("removed", old.name)
    for name, text in notes.items():
        (OUT / page(name)).write_text(convert(text, set(notes)), "utf-8")
    print(len(notes), "guides written to", OUT)


if __name__ == "__main__":
    main()
