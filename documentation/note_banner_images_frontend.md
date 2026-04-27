# Note Banner Images (Frontend)

## Overview

The NoteBanner feature displays a header image at the top of the note editor view. When a note has a `banner` field in its YAML frontmatter, the banner image is rendered above the editor content. Notes without a banner show a subtle gradient default treatment in the same header area.

**Added in**: v0.7.51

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

### Asset URL Construction

Banner images are served by the backend's `GET /api/v1/assets/*path` endpoint. The `NoteBanner` component constructs the full URL as:

```
/api/v1/assets/{encoded_banner_path}?root={encoded_workspace_root}
```

When no workspace is active, the `?root=` parameter is omitted.

---

## Components

### NoteBanner.svelte

**Location**: `src/components/NoteBanner.svelte`

**Props**:

| Prop | Type | Description |
|------|------|-------------|
| `banner` | `string \| null` | Relative path to the banner image (from frontmatter). Null when no banner is set. |
| `workspaceRoot` | `string` | Current workspace root for scoping asset URLs. |

**Behavior**:
- When `banner` is a string, renders an `<img>` tag with `object-fit: cover`
- When `banner` is null (or image load fails), renders a default gradient treatment
- Fixed height of `clamp(80px, 14vh, 160px)` — consistent regardless of banner presence
- On image load error, falls back to the default treatment
- Resets error state when the banner path changes (so a new image can be loaded)

**Usage in NoteEditor**:

```svelte
<NoteBanner banner={currentBanner} workspaceRoot={workspaceRootForBanner} />
```

---

## Store Changes

### noteEditor.svelte.ts

Added `currentBanner` state that tracks the current note's banner path:

- `getCurrentBanner()` — returns the current banner path or null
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

### Supported Values

- Unquoted: `banner: images/header.jpg`
- Single-quoted: `banner: 'images/header.jpg'`
- Double-quoted: `banner: "images/my header.jpg"` (allows spaces)

---

## Design Decisions

1. **Banner from editor content, not API header**: The `NoteBanner` component reads the banner from the `noteEditor` store (which parses frontmatter from editor content), not from the `noteViewer` store. This ensures the banner updates live when the user edits the frontmatter — no save/reload required.

2. **Re-parse on every content change**: `setEditorContent()` calls `extractBannerPath()` on every editor change. This is acceptable because the parser is O(n) where n is frontmatter size (typically < 200 characters), not the full note content.

3. **Image error fallback**: If a custom banner image fails to load (404, broken link), the default gradient treatment is shown. The error state resets when the banner path changes so a new image can be attempted.

4. **`NoteBanner` shows during loading and editing**: The component renders the banner area whenever a note path is selected and no error has occurred. During loading (before the editor is created), the default gradient is shown. Once the editor is active, the actual banner image (or gradient) is displayed. When no note is selected or an error occurs, the banner area is hidden.

5. **No drag-and-drop upload yet**: A `<!-- TODO: drag-drop image upload -->` comment is placed in the default treatment section for future implementation.

6. **Empty frontmatter values are skipped**: The `parseFrontmatter` function skips keys with empty or whitespace-only values (e.g., `banner:` with nothing after the colon). This prevents empty-string values from triggering image load attempts.

7. **X-Banner header null-guarded**: The `requestStream` function treats empty or whitespace-only `X-Banner` header values as `null`, matching the behavior of `getBannerFromFrontmatter()`.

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

- **25 frontmatter parser tests** (`src/utils/frontmatter.test.ts`)
- **4 banner-specific client tests** (`src/api/client.test.ts`)
- **3 banner-specific viewer tests** (`src/stores/noteViewer.test.ts`)
- **10 banner-specific editor tests** (`src/stores/noteEditor.test.ts`)
- **1002 total tests passing** (full suite)