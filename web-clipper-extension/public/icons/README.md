# Browser extension icons

The manifest at `public/manifest.json` references three icon sizes:
`icons/icon-16.png`, `icons/icon-48.png`, `icons/icon-128.png`.

**Phase 1 placeholder:** This directory intentionally contains no files.
Browsers display a default puzzle-piece icon when icons are missing —
the extension still loads and works correctly. Users can ignore the
missing icon until Phase 3 when we ship polished artwork.

**Phase 3 plan:**

1. Add 16/48/128 px PNGs to this directory.
2. Use the hnotes logo in the same color scheme as the rest of the
   app: `--accent: #8b2e22` (warm sepia) on a parchment background.
3. The action popup and Options page also reference these via
   `browser.runtime.getURL('icons/icon-128.png')`.

If you want to generate placeholder icons now:

```bash
# One-off: render PNGs from an SVG using ImageMagick / rsvg-convert
rsvg-convert -w 16 -h 16 icon.svg -o icon-16.png
rsvg-convert -w 48 -h 48 icon.svg -o icon-48.png
rsvg-convert -w 128 -h 128 icon.svg -o icon-128.png
```
