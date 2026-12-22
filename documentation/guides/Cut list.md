# Cut list

The **Cut list** plugin works out how to cut the parts you need from the sheets and boards you have, and draws the cutting layout right in the note.

## Set it up

Install `cutlist.zip` (built from `plugins/cutlist` in the [plugin repo](https://github.com/agentnoise/hnotes-plugins)) in Settings → Plugins and enable it. See [Plugins](Plugins.md). In its settings, choose your **default units** (in or mm) and **default kerf** (the saw blade's width, like `1/8in` or `2.5mm`).

## Write a cut list

Type `/cut` and choose **Insert cut list** (it's in the palette too) for a starter block, or write one:

````
```cutlist
units: in
kerf: 1/8
stock: Plywood 48 x 96 x 3/4  x2
stock: 2x4 96  x4
part: Side    11 1/4 x 30 x 3/4  x2  grain
part: Shelf   11 1/4 x 22 1/2    x4
part: Leg     30  x4
```
````

- `stock:` is what you have. Width × length (and thickness) is a sheet. A single length is a board. `x2` is how many; leave it off and the plugin tells you how many to buy.
- `part:` is what you need, written the same way. `grain` keeps a part from being turned, so the grain runs along its length. `from Plywood` ties a part to one stock.
- Fractions (`3/4`, `11 1/4`), decimals and `mm`, `cm` or `in` all work. A `#` starts a comment.

## What you get

Each sheet or board is drawn with its parts labelled and the offcuts hatched. Below the drawings is a table of the stock used and the waste on each, followed by any parts that didn't fit, with the reason. A mistake in the block is reported under it, with its line number. The drawing follows the light or dark theme.

## Good to know

- The saw's kerf is left between every cut.
- The layout is a good plan, not always the best possible: check it before you cut.
- Changing the plugin's settings redraws your cut lists.
- It needs no permissions: it only reads the block's text.
