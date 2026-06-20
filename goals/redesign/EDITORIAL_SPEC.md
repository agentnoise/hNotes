# hNotes — Editorial Direction · Implementation Handoff

**Status (2026-06-20):** Shipped as the sprint12 editorial-redesign series (phases 1–5 + masthead follow-up). The post-title masthead from §5 (`docmeta` + tag pills + hairline rule) is now in via `NoteMasthead.svelte` — the title comes from the file path (leaf, extension stripped) rather than lifting `h1` out of the contenteditable TipTap doc.

Reference mockup: **`hNotes Editorial - Canonical.html`** (open it; toggle Charcoal ↔ Concrete & Mahogany top-right). It is the source of truth for spacing, type, and chrome.
Supersedes the visual language in `REDESIGN_SPEC.md §4–6` (toolbar, measure, sidebar). The icon **data model** and picker from that doc still stand — see §6 below.

This is the chosen direction ("B · Editorial") out of `hNotes Directions.html`. The thesis: **let typography and restraint carry the product; reserve color for signal.** Every value below must resolve from a `frontend/src/styles/theme.css` token so it holds across all six themes.

---

## 0. What changed vs. today

| Axis | Before (generic) | After (editorial) |
|---|---|---|
| Accent | Violet `#8B5CF6` everywhere | Each theme's **brand token**, used sparingly (active seam, links, primary action only) |
| Tree icons | Rainbow colored tiles on most rows | **Monochrome glyphs by default**; a colored tile is the *exception* a user opts into |
| Type | Geist (UI) + Newsreader (title) | **Schibsted Grotesk** (UI/chrome) + **Source Serif 4** (titles + note body) |
| Note body | Sans, tight | **Serif, 17px / 1.72**, 700px measure, generous margins |
| Toolbar | Dense 3-group bar of every mark | **Restrained**: Paragraph-style ▾ + core marks; advanced lives in the slash menu / overflow |
| Empty state | Hint line + 3 starter chips | Single quiet hint, no chips (chips were filler) |
| Brand | Lowercase "hnotes" | Serif italic **h*Notes*** wordmark |

No backend or token-architecture change. Pure component/polish layer.

---

## 1. New theme: Concrete & Mahogany

Already added to `theme.css` as `[data-theme="concrete-mahogany"]` — a **light** theme (cool concrete surfaces, mahogany brand). Remaining wiring:

- [ ] Register `concrete-mahogany` in the theme list / switcher (wherever `dark`, `peaches`, `midnight-mint`, `ancient-bronze` are enumerated).
- [ ] Add it to `themeProperties.ts` if custom-theme editing reads from there.
- [ ] Confirm `theme.test.ts` (no hardcoded hex in components) still passes — it will, since all values are tokens.

The editorial layout is theme-independent; Concrete & Mahogany is simply the light option that pairs best with it. The canonical mockup ships both so you can eyeball parity.

---

## 2. Typography

Load two families (self-host or licensed CDN):

```
--font-read: 'Source Serif 4', Georgia, 'Times New Roman', serif;   /* titles + note body */
--font-ui:   'Schibsted Grotesk', -apple-system, system-ui, sans-serif;  /* all chrome */
--font-mono: 'JetBrains Mono', ui-monospace, monospace;             /* code, image-slot captions */
```

Add these to each theme's `--font-*` (today they all share a system stack). Type scale:

| Element | Family | Size / line | Weight | Token |
|---|---|---|---|---|
| Note title | read | 46 / 1.1 | 500 | `--color-text-heading` |
| Body `p` | read | 17 / 1.72 | 400 | `--color-text-primary` |
| `h2` in note | read | 25 / 1.28 | 600 | `--color-text-heading` |
| Blockquote | read *italic* | 16.5 / 1.66 | 400 | `--color-text-secondary` |
| Doc meta | ui | 12.5 | 400 | `--color-text-tertiary` |
| Sidebar row | ui | 13.5 | 400 | `--color-text-primary` |
| Group label | ui | 10.5, `letter-spacing:.18em`, uppercase | 600 | `--color-text-tertiary` |
| Wordmark | read *italic* | 21 | 500/600 | `--color-text-heading` |

Body text uses `text-wrap: pretty`. Titles use `letter-spacing: -0.018em`.

---

## 3. Sidebar

- Width **276px**. Header padding `22px 20px 14px`. Wordmark is `h` + `<b>Notes</b>` in `--font-read` italic.
- Group labels (`ACTIVE`, `ARCHIVED`): uppercase grotesque, `.18em` tracking, `--color-text-tertiary`. No tiles, no chevrons on the label itself.
- **Rows**: height 34px, `gap:10px`, `padding:0 10px`, radius `--radius-md`. Comfortable, not dense.
- **Indent**: nested wrapper with `margin-left:17px; border-left:1px solid var(--color-border-primary); padding-left:6px`.
- **Default icon = monochrome glyph**, 16px / stroke 1.75, color `--color-text-tertiary`. Folders use `folder`; files use their type glyph (`file-text`, `image`, `square-check-big`, …). **No colored chip by default.**
- **Exception = colored tile** (18×18, radius 5px) only when the user assigns a color via the picker (§6). One or two per workspace is the intended density — color means "this one matters."
- **Active row**: `background: var(--color-surface-active)`; a **2px** left accent bar (`::before`, inset 6px top/bottom) in `--color-interactive`; label → `--color-primary`, weight 500; default glyph recolors to `--color-interactive`. A customized item keeps its own tile color when active (don't override to brand).

---

## 4. Toolbar (restrained)

One shared `ToolButton` (height 32px, radius `--radius-md`, transparent, `--color-text-secondary`; hover `--color-surface-hover` + `--color-text-primary`). Layout, left→right:

```
[ Paragraph ▾ ] │ B  I  link  highlight │ list  checklist │ ⟶ Focus(accent)  ⋯
```

- **Paragraph ▾** = the block-style menu (Title / H2 / H3 / Quote / Code …). This replaces the always-visible `H1 H2 H3` cluster — headings are picked here.
- Only the highest-frequency marks live on the bar. Everything else (image, table, divider, callout, etc.) moves to the **slash menu** and the `⋯` overflow. The bar should feel near-empty.
- **Focus** is the lone accent action (`--color-primary-medium`); enters distraction-free writing. The old "Chat" / "Banner" actions can live in `⋯` or stay if needed — keep the bar quiet.
- Dividers: `1px`, 18px tall, `var(--color-border-primary)`, `margin:0 8px`.
- Apply the same chrome + grouping to whiteboard / mindmap / handwritten toolbars; one **selection accent** across canvases = `--color-interactive`.

---

## 5. Editor canvas & content

- **Measure 700px**, centered, `padding: 72px 40px 120px`. Canvas owns the scroll.
- **Meta row** under the title: `Updated {rel} · {n} words · {n} min read`, tertiary, grotesque. Tags as quiet pills (`--color-surface-hover` bg, `1px --color-border-primary`), not colored.
- A hairline `--color-border-primary` rule separates the masthead (title/meta/tags) from the body.
- **Body** in serif per §2. `h2` for section breaks. `strong` → `--color-text-heading`. Links: `--color-text-link`, underlined with a 40%-opacity brand border-bottom (use `color-mix`).
- **Blockquote / backlink**: 2px left bar in `--color-interactive`, italic serif, with a grotesque `.meta` sub-line for "Linked from … · referenced in N notes".
- **Checklists**: 18px rounded box, `1.5px --color-border-secondary`; done → filled `--color-interactive` with a `check` glyph in `--color-text-inverse`, label struck + tertiary.
- **Images**: real images render full-measure, radius 8px. Placeholders use a striped fill + a mono caption chip ("RENDER — …") + grotesque `figcap` — this is the `image-slot` pattern; never an empty grey box.
- **Empty (blank) note**: title placeholder + **one** serif hint, *"Begin writing…"*, with a blinking caret in `--color-interactive`. **No starter chips.** `/` still opens the slash menu.

---

## 6. Icon data model & picker (carried from REDESIGN_SPEC §2)

Still valid, with one shift in default: **default is now monochrome glyph, not a grey tile.**

```ts
icon?: { color: '<brandSlot>' | null; glyph: string | null }
```
- `null` / missing ⇒ monochrome glyph (files) or monochrome folder glyph (folders).
- Assigning a `color` promotes the row to a filled tile. Colors are the theme's tag/accent slots, resolved from tokens (e.g. `--color-interactive`, `--color-info`, `--color-success`, `--color-warning`, `--color-primary-accent`, plus a neutral). Validate `glyph` against the curated Lucide allow-list.
- Picker: right-click → **Set icon** → color swatches (incl. "none/grey" reset) + curated glyph grid. Color and glyph are independent axes.

Keep this opt-in and quiet — the whole point of the direction is that an un-customized tree is calm.

---

## 7. Component → file map

| Change | File(s) |
|---|---|
| Type tokens (`--font-read/ui/mono`) in every theme | `frontend/src/styles/theme.css` |
| Register `concrete-mahogany` | theme switcher list + `themeProperties.ts` |
| Wordmark, group labels, row spacing, indent guides | `FileTree.svelte`, `FileTreeNode.svelte` |
| Default monochrome glyph + colored-tile exception + active state | `FileTreeNode.svelte` |
| Icon picker | `IconPicker.svelte` |
| Restrained toolbar + Paragraph-style menu | `EditorToolbar.svelte` (+ canvas toolbars) |
| 700px measure, serif body, meta row, blockquote, checklist, empty state | `NoteEditor.svelte`, `NoteViewer.svelte` |
| Image placeholder pattern | image/figure component |

---

## 8. Acceptance checklist

- [x] `concrete-mahogany` selectable; UI is fully tokenized (no hardcoded hex; `theme.test.ts` green). *(Phase 1)*
- [x] Source Serif 4 + Schibsted Grotesk loaded and wired via `--font-read` / `--font-ui` in all themes. *(Phase 1)*
- [x] Un-customized tree renders **monochrome** glyphs; colored tiles appear only on user-assigned items. *(Phase 2)*
- [x] Active row = surface-active tint + 2px brand seam + brand label; customized tiles keep their color. *(Phase 2 + fixes)*
- [x] Note body is serif, 17px/1.72, capped at 700px, with serif `h2`s and editorial blockquotes. *(Phase 4)*
- [x] Toolbar is restrained: Paragraph ▾ + core marks; advanced actions in slash/overflow. *(Phase 3)*
- [x] Blank note shows a single serif hint, **no starter chips**; `/` opens the slash menu. *(Phase 4)*
- [x] Accent (brand token) appears only on: active seam, links, primary action, selection. No purple unless that theme's brand is purple. *(Phase 5)*

### Known follow-ups

- **Duplicate-title cosmetic** — notes that already begin with `# Title` in the body now show the masthead title at 46px **and** the in-body `h1` at 46px. Users can delete the leading line; auto-stripping was rejected because it'd be surprising on content the user wants kept as a heading.
- **Mindmap edge colors** — `--mm-tree-edge` / `--mm-backlink-edge` in `MindmapOverlay.svelte` are hardcoded hex (intentionally — they're SVG inline-style values, not theme tokens). Worth tokenising if the mindmap gets a visual pass.
