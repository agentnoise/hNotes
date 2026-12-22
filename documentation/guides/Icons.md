# Icon Picker — Tile+Glyph System

The §11 redesign icon system assigns each note / folder an optional
`IconMeta { color, glyph }` pair. The backend (`src/icons/mod.rs`) is a
dumb JSON store; all validation and rendering happen in the frontend.

## Glyph Allow-List

`frontend/src/constants/iconGlyphs.ts` exports `ICON_GLYPH_NAMES` — a
curated, append-only list of Lucide icon names. As of **v0.27.14** the
list contains **100 glyphs** (grouped into Core file/tree, Extended
system, Productivity & workflow, and Nature/shapes/media sets).

**Rules:**

- **Append-only.** Renames are breaking changes for persisted `.icons.json`
  data on disk — never rename or remove an entry without a migration.
- **Type-safe.** `IconGlyph = (typeof ICON_GLYPH_NAMES)[number]`; the
  `Record<IconGlyph, Component>` in `iconGlyphComponents.ts` fails
  `svelte-check` if any name is missing a binding.
- **One import per glyph.** `iconGlyphComponents.ts` imports each icon
  from `lucide-svelte/icons/<name>` individually so the bundler can
  tree-shake unused icons out of the initial bundle.
- **Backend is a dumb store.** `src/icons/mod.rs` does not validate
  glyph names; the frontend's `isIconGlyph` type guard is the only
  gatekeeper (used at the picker, in `Tile.svelte`, and in `TabBar.svelte`
  for type-default fallback).

### Validation helpers

| Export                  | Purpose                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `isIconGlyph(value)`    | Type guard — `true` only for allow-listed names                    |
| `isIconColor(value)`    | Type guard — `true` only for the 6 accent + `neutral` colors       |
| `ICON_GLYPH_PAGE_SIZE`  | Page size for the picker grid (50)                                 |
| `ICON_GLYPH_PAGE_COUNT` | `ceil(ICON_GLYPH_NAMES.length / PAGE_SIZE)`                        |
| `glyphPage(page)`       | Slice of glyph names for a 0-based page; clamps out-of-range pages |
| `glyphPageOf(glyph)`    | 0-based page containing the glyph, or 0 for `null`/unknown         |

## IconPicker Component

`frontend/src/components/IconPicker.svelte` — fixed-position popover
anchored to `(x, y)` viewport coordinates.

### Props

| Prop       | Type                               | Description                                                                                                        |
| ---------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `value`    | `IconMeta \| null`                 | Initial selection. Loosely typed because values come from the network; narrowed via `isIconColor` / `isIconGlyph`. |
| `x`, `y`   | `number`                           | Anchor position (top-left of the popover, viewport coords).                                                        |
| `onChange` | `(next: IconMeta \| null) => void` | Fired on every selection change. `null` means "reset to default".                                                  |
| `onClose`  | `() => void`                       | Dismiss the popover (Escape, outside click, × button).                                                             |

### Behavior

- **Color axis** — 6 accent swatches (`violet`, `blue`, `green`, `amber`,
  `pink`, `neutral`) + a reset button (RotateCcw icon) that nulls both
  color and glyph. Picking a color when no glyph is set defaults the
  glyph to `folder` so the swatch preview is meaningful immediately.
- **Glyph axis** — paginated grid of `Tile` cells, **50 per page**.
  - The picker opens on the page containing the currently-selected glyph
    (via `glyphPageOf`), so the user sees their active choice immediately
    instead of having to hunt for it.
  - Prev / Next chevron buttons (disabled at the bounds) plus a live
    `page / total` indicator (`aria-live="polite"`).
  - Selecting a glyph when no color is set defaults the color to
    `neutral` so the chip preview renders.
- **Auto-apply** — every click fires `onChange` immediately; there is no
  separate "Apply" button.
- **Dismissal** — Escape key, outside-click (deferred one tick so the
  opening click doesn't immediately close it), and the × header button.

### Accessibility

- `role="dialog"` + `aria-label="Choose icon color and glyph"` on the popover.
- Each swatch has `aria-label` + `aria-pressed`.
- Each glyph cell has `aria-label="Glyph <name>"` + `aria-pressed`.
- The pager has `role="navigation"` + `aria-label="Glyph pages"`, with
  `aria-label` on each chevron button and an `aria-live="polite"` page
  indicator.

## Tile Renderer

`frontend/src/components/Tile.svelte` is the rendering primitive:

- `color` set → filled tile (24/18px depending on `size`) + glyph.
- `color={null}` → chip-less quiet tertiary glyph (16px) used for
  uncustomized file leaves.

`size` prop: `'tree'` | `'tab'`. The `Glyph` component is resolved via
`iconGlyphComponents[glyph]` — unknown glyphs never reach `Tile` because
callers narrow with `isIconGlyph` first.

## Testing

| File                                | Covers                                                                                                                                  |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `src/constants/iconGlyphs.test.ts`  | Allow-list size spec window (16–100), type guards, pagination helpers (`glyphPage` clamping, `glyphPageOf` resolution, page count math) |
| `src/components/IconPicker.test.ts` | Picker pagination state machine — initial page from `value.glyph`, prev/next clamp guards, page slice content, full-list round-trip     |

Svelte 5 `$state`/`$effect` runes cannot be rendered in jsdom, so
component tests verify the prop-driven logic via the exported helpers
rather than mounting `IconPicker.svelte` directly.
