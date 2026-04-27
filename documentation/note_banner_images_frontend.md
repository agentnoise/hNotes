# Note Banner Images (Frontend)

## Overview

The NoteBanner feature displays a header image at the top of the note editor view. When a note has a `banner` field in its YAML frontmatter, the banner image is rendered below the toolbar. Notes without a banner show a subtle gradient default treatment. Users can click on the banner area to set, change, or remove the banner image path.

**Added in**: v0.7.51
**Updated in**: v0.7.54 (frontmatter stripping for TipTap, BannerImagePicker modal with live preview, asset URL fix)

---

## How It Works

### Frontmatter Parsing

The frontend includes a pure utility (`src/utils/frontmatter.ts`) that parses YAML frontmatter from markdown content. When a note is loaded or its content changes, the `banner` field is extracted from the frontmatter and stored in the `noteEditor` store.

Example frontmatter:

```markdown
---
banner: images/my-header.jpg
title: My Note
---
# My Note

Content here...
```

### Data Flow

1. When a note is loaded, the backend returns the `X-Banner` header (from Goal 18a)
2. The `noteViewer` store receives the banner path from the API response
3. The `noteEditor` store parses the banner from frontmatter in `startEditing()`
4. On content edits, `setEditorContent()` re-parses frontmatter and updates `currentBanner`
5. The `NoteBanner` component reads the banner from the `noteEditor` store via props

### Setting/Changing/Removing Banners

1. User clicks on the banner area (default gradient or existing image)
2. A `PromptModal` opens asking for the image path (relative to workspace)
3. If a banner already exists, the prompt includes a "Remove banner" button
4. On submit: `setBannerPath()` updates the frontmatter, `setEditorContent()` triggers auto-save
5. On remove: Confirmation dialog, then `setBannerPath(content, null)` removes the field
6. The editor content is updated via `setMarkdownContent()` and auto-saved

---

## Components

### NoteBanner.svelte

**Location**: `src/components/NoteBanner.svelte`

**Props**:

| Prop | Type | Description |
|------|------|-------------|
| `banner` | `string \| null` | Relative path to the banner image (from frontmatter). Null when no banner is set. |
| `workspaceRoot` | `string` | Current workspace root for scoping asset URLs. |
| `onSetBanner` | `() => void` | Callback when user clicks the banner to set or change it. |

**Behavior**:
- When `banner` is a string, renders an `<img>` tag with `object-fit: cover`
- When `banner` is null (or image load fails), renders a default gradient treatment
- Fixed height of `clamp(80px, 14vh, 160px)` — consistent regardless of banner presence
- On image load error, falls back to the default treatment
- Resets error state when the banner path changes (so a new image can be loaded)
- Clickable: opens the PromptModal for setting/changing/removing the banner
- Hover overlay with CTA text: "Click to set banner image" or "Click to change or remove banner"
- Keyboard accessible: Enter/Space triggers the same action as click

**Usage in NoteEditor**:

```svelte
<NoteBanner banner={currentBanner} workspaceRoot={workspaceRootForBanner} onSetBanner={handleSetBanner} />
```

### PromptModal.svelte (updated)

**Location**: `src/components/PromptModal.svelte`

Added optional `onRemove` and `removeLabel` props:

| Prop | Type | Description |
|------|------|-------------|
| `onRemove` | `(() => void) \| undefined` | When provided, shows a destructive "Remove" button. |
| `removeLabel` | `string` | Label for the remove button (default: "Remove"). |

When `onRemove` is provided, the modal renders [Remove] ... [Cancel] [OK] with a spacer pushing Cancel/OK to the right.

---

## Store Changes

### noteEditor.svelte.ts

Added `currentBanner` state that tracks the current note's banner path:

- `getCurrentBanner()` — returns the current banner path or null
- `getEditorContent()` — returns the current editor markdown content (used by banner set/remove handlers)
- Set in `startEditing()` — parsed from the note's frontmatter content
- Updated in `setEditorContent()` — re-parsed when content changes (detects frontmatter edits)
- Updated in `reloadNote()` — parsed from reloaded content
- Cleared in `switchNote()`, `stopEditing()`, `resetStore()`

### noteViewer.svelte.ts

Added `banner` field in the note load response:

- `getBanner()` — returns the banner path from `X-Banner` header
- Stored in `loadNote()` from the API response
- Cleared in `clearViewer()` and `resetStore()`

### API client (client.ts)

Updated `getNote()` return type to include `banner`:

```typescript
function getNote(path, workspaceRoot?): Promise<{
  content: string;
  modified: number | null;
  banner: string | null;
}>
```

The `banner` field is parsed from the `X-Banner` response header by `requestStream()`.

---

## CSS Custom Properties

### --color-banner-default

Defines the background for the default banner treatment (when no image is present).

| Theme | Value |
|-------|-------|
| Light / Fallback | `linear-gradient(135deg, rgba(99, 102, 241, 0.08) 0%, rgba(139, 92, 246, 0.04) 100%)` |
| Dark | `linear-gradient(135deg, rgba(129, 140, 248, 0.12) 0%, rgba(167, 139, 250, 0.06) 100%)` |

The default banner treatment uses very subtle brand-color gradients — the indigo/purple family at ~4–8% opacity on light and ~6–12% on dark. This provides a hint of visual identity without being distracting.

---

## Frontmatter Parser (frontmatter.ts)

**Location**: `src/utils/frontmatter.ts`

Pure utility module with no Svelte dependencies.

### Functions

| Function | Description |
|----------|-------------|
| `parseFrontmatter(content)` | Parses YAML frontmatter block, returns `Record<string, string>` or null |
| `getBannerFromFrontmatter(fm)` | Extracts `banner` field from parsed frontmatter |
| `extractBannerPath(content)` | Convenience function: parses + extracts banner in one call |
| `setBannerPath(content, bannerPath)` | Sets, updates, or removes the `banner` field in frontmatter. Returns modified content. |
| `stripFrontmatter(content)` | Separates frontmatter block from body. Returns `{ raw, body }`. |
| `prependFrontmatter(raw, body)` | Reassembles a raw frontmatter block with a body string. |

### setBannerPath Behavior

- **No frontmatter exists**: Creates a new frontmatter block with `banner: <path>`
- **Frontmatter exists, no banner key**: Adds `banner: <path>` as the first field
- **Frontmatter exists, banner key present**: Updates the value
- **`bannerPath` is null**: Removes the `banner` field. If it was the only field, removes the entire frontmatter block.
- **Round-trip safe**: `extractBannerPath(setBannerPath(content, path)) === path`

### Supported Values

- Unquoted: `banner: images/header.jpg`
- Single-quoted: `banner: 'images/header.jpg'`
- Double-quoted: `banner: "images/my header.jpg"` (allows spaces)

---

## Design Decisions

1. **Banner from editor content, not API header**: The `NoteBanner` component reads the banner from the `noteEditor` store (which parses frontmatter from editor content), not from the `noteViewer` store. This ensures the banner updates live when the user edits the frontmatter — no save/reload required.

2. **Re-parse on every content change**: `setEditorContent()` calls `extractBannerPath()` on every editor change. This is acceptable because the parser is O(n) where n is frontmatter size (typically < 200 characters), not the full note content.

3. **Image error fallback**: If a custom banner image fails to load (404, broken link), the default gradient treatment is shown. The error state resets when the banner path changes so a new image can be attempted.

4. **`NoteBanner` renders below toolbar**: The banner area renders after the `EditorToolbar` inside the `{:else if editor}` branch. It does not appear during loading or error states — only when the editor is active.

5. **Click-to-set UX**: Clicking the banner area opens a `PromptModal`. For notes with an existing banner, the prompt pre-fills the current path and shows a "Remove" button. For notes without a banner, the prompt starts empty. This avoids having to edit frontmatter manually.

6. **setBannerPath + setEditorContent + setMarkdownContent**: When setting or removing a banner, the flow is: `setBannerPath(content, path)` → `setEditorContent(updated)` (triggers auto-save + re-parses banner) → `setMarkdownContent(editor, updated)` (updates the TipTap editor view).

7. **Empty frontmatter values are skipped**: The `parseFrontmatter` function skips keys with empty or whitespace-only values (e.g., `banner:` with nothing after the colon). This prevents empty-string values from triggering image load attempts.

8. **X-Banner header null-guarded**: The `requestStream` function treats empty or whitespace-only `X-Banner` header values as `null`, matching the behavior of `getBannerFromFrontmatter()`.

9. **No drag-and-drop upload yet**: The banner path must currently be typed in. A drag-and-drop image upload feature is a future enhancement.

10. **Frontmatter is hidden from TipTap editor**: YAML frontmatter is stripped from the content before loading into TipTap and stored separately in `noteEditor.storedFrontmatter`. When TipTap content changes (`handleContentChange` with `fromEditor=true`), the stored frontmatter is re-prepended before saving. This prevents `---` delimiters from rendering as horizontal rules and `banner: path` from showing as visible text.

11. **setBannerPath + setEditorContent + no setMarkdownContent**: When setting or removing a banner, the flow is: `setBannerPath(content, path)` → `setEditorContent(updated)` → auto-save + banner image updates reactively. The TipTap editor is NOT updated with new content (it only sees the body). This prevents frontmatter from appearing as visible text.

12. **Asset URLs use path segments, not encoded paths**: Banner image URLs are constructed as `/api/v1/assets/images/header.jpg?root=workspace`, NOT `/api/v1/assets/images%2Fheader.jpg?root=workspace`. The `encodeURIComponent` was incorrectly encoding slashes, breaking multi-segment paths.

---

## Supported Image Formats

Banner images support the same formats as the backend assets endpoint:
- JPEG (`.jpg`, `.jpeg`)
- PNG (`.png`)
- GIF (`.gif`)
- WebP (`.webp`)
- SVG (`.svg`)

SVG files are served with a `Content-Security-Policy` header by the backend to mitigate XSS.

---

## Tests

- **46 frontmatter parser tests** (`src/utils/frontmatter.test.ts`)
  - 25 original parser tests
  - 13 `setBannerPath` tests (add, update, remove, round-trip, edge cases)
  - 8 `stripFrontmatter`/`prependFrontmatter` tests
- **4 banner-specific client tests** (`src/api/client.test.ts`)
- **3 banner-specific viewer tests** (`src/stores/noteViewer.test.ts`)
- **18 banner-specific editor tests** (`src/stores/noteEditor.test.ts`)
  - 10 original banner tests
  - 8 frontmatter stripping/reassembly tests
- **75 fileTree tests** (including `.md.md` double-extension fix)
- **1033 total tests passing** (full suite)