# Extended Icon System Plan

**Created**: 2026-05-19
**Status**: Planning — Goal 30E (emoji expansion) shipped. Goal 31 (SVG/PNG + ZIP) not yet started.

---

## Background

hnotes currently uses emoji-only icons for the file tree. The icon system needs to expand in two directions:

1. **Emoji expansion** (Goal 30E) — **✅ Shipped** (v0.21.1 backend, v0.21.5 frontend). Default emoji set expanded from ~160 to ~425 emojis across 11 groups.

2. **SVG/PNG image support** (Goal 31) — Users want to use custom SVG/PNG icons, not just emoji. This requires a tagged union data model, a new asset subdirectory, upload endpoint, and a unified picker UI.

---

## Goal 31: Extended Icon System (SVG/PNG + ZIP Import)

### 31A: Tagged Union Icon Type + Backend API

**Backend changes:**

- Change `.icons.json` format from `HashMap<String, String>` to `HashMap<String, IconValue>`
- `IconValue` is a tagged union:
  ```rust
  { "type": "emoji", "value": "📝" }
  { "type": "image", "path": ".assets/icons/foo.svg" }
  ```
- Auto-migration on load: if a value is a plain string, convert to `{ type: "emoji", value: "..." }`
- Add `POST /api/v1/icons/upload` — accepts SVG/PNG/WebP, saves to `.assets/icons/`, returns `{ path: ".assets/icons/filename.svg" }`
- Add `.assets/icons/` to the asset serving route (`GET /api/v1/assets/*path`)
- Frontend types: `IconValue = { type: 'emoji', value: string } | { type: 'image', path: string }`
- Frontend: update `FileNode.icon` from `string | null` to `IconValue | null`

### 31B: Unified IconPicker with Image Support

- Rename `EmojiPicker.svelte` → `IconPicker.svelte`
- Add "Images" tab alongside emoji tabs showing uploaded SVG/PNG icons
- Rendering branch in `FileTreeNode.svelte`: `<img>` for image icons, `<span>` for emoji
- Image upload flow: pick file → `POST /api/v1/icons/upload` → set as icon
- Asset browser for existing workspace images

### 31C: ZIP Icon Pack Import

- ZIP contains SVG/PNG files (flat or with subdirectories)
- Import flow: upload ZIP → extract → validate each file is a supported image type → upload to `.assets/icons/` → create IconSet entry
- New `IconSet` type alongside `EmojiSet`: uses `images: { label: string, src: string }[]` instead of `emoji: string[]`
- Or: extend `EmojiGroup` to support image paths (convention: `.assets/icons/...` = image, else = emoji)

### 31D: Icon Pack Management in Settings (Extended)

- Extend `IconPacksSection.svelte` for both emoji packs and image/icon packs
- ZIP import button alongside JSON import
- Preview uploaded icons as thumbnail grid
- Delete pack: remove image files from `.assets/icons/` and pack metadata

### Design Decisions

| Decision         | Choice                                                        | Rationale                                                     |
| ---------------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| Icon type model  | Tagged union (`{ type, value }` / `{ type, path }`)           | Explicit, no ambiguity between emoji and image paths          |
| Icon storage     | `.assets/icons/` (dedicated)                                  | Clean separation from banners/diagram images                  |
| Picker design    | Unified IconPicker                                            | Single entry point, tabs for emoji sections + images          |
| ZIP import scope | SVG/PNG files only, no manifest                               | Simple, focused — pack name derived from filename or prompted |
| Migration        | Auto-migrate old string values to `{ type: "emoji" }` on load | Backward compatible, no data loss                             |

### Dependencies

- Goal 30E (emoji expansion) has shipped — it is independent and immediately useful
- Goal 31A is foundational — 31B/31C/31D all depend on the tagged union type
