# Banner Images

**Consolidated from**: banner_images_api.md, note_banner_images_frontend.md
**Last updated**: 2026-05-18

## Overview

Banner images allow notes to display a header image at the top of the note editor view. The feature works across the full stack: the backend parses a `banner` field from a note's YAML frontmatter and returns it as an `X-Banner` response header; image files are served through a dedicated assets endpoint; the frontend renders the banner below the toolbar, and users can set, change, or remove banner images via toolbar buttons. Notes without a banner show no default treatment — the banner area is simply absent.

**Backend added in**: v0.7.11
**Frontend added in**: v0.7.51
**Frontend updated in**: v0.8.0 (OS file picker for banner upload, `.assets/images/` directory for uploaded files), v0.17.5 (Asset picker unification — Browse tab + paste/drop for banner)
**Backend updated in**: v0.8.0 (uploaded assets endpoint)
**Banner behavior change**: v0.10.0 (no default gradient, toolbar buttons for banner management)

---

## Concept & Data Flow

1. A note contains a `banner` field in its YAML frontmatter specifying a relative path to an image file (e.g., `banner: images/my-header.jpg`).
2. When the note is loaded, the backend returns the `X-Banner` response header with the banner path.
3. The `noteViewer` store receives the banner path from the API response.
4. The `noteEditor` store parses the banner from frontmatter in `startEditing()`.
5. On content edits, `setEditorContent()` re-parses frontmatter and updates `currentBanner`.
6. The `NoteBanner` component reads the banner from the `noteEditor` store via props and renders the image. When no banner is set, the component renders nothing — no gradient, no placeholder.

### Setting/Changing/Removing Banners

1. When no banner is set, the `EditorToolbar` shows an "🖼️ Add banner" button. Clicking it opens the `BannerImagePicker` modal.
2. When a banner is already set, the toolbar does not show banner buttons — changing or removing the banner is done by clicking the banner image itself.
3. Clicking a displayed banner image opens the `BannerImagePicker` modal (for changing the path) and shows a "Remove banner" button (destructive action with confirmation).
4. The `BannerImagePicker` modal offers two ways to set a banner:
   - **Upload image** — opens the native OS file picker (filtered to image types), uploads the file to `.assets/images/`, and automatically sets the banner path.
   - **Enter path** — manually type a relative path to an image in the workspace.
5. On upload: the file is copied to `.assets/images/` via `POST /api/v1/assets/upload`, the returned path is set as the banner, and `setEditorContent()` triggers auto-save.
6. On manual submit: `setBannerPath()` updates the frontmatter, `setEditorContent()` triggers auto-save.
7. On remove: confirmation dialog, then `setBannerPath(content, null)` removes the field from frontmatter.

---

## Backend API

### Frontmatter Parsing

When a note contains YAML frontmatter with a `banner` field, the backend extracts the value and returns it in the `X-Banner` response header.

**Example note:**

```markdown
---
banner: images/my-header.jpg
title: My Note
---

# My Note

Content here...
```

#### Banner Value Convention

- The `banner` value is a **relative path** from the note's directory to the image file.
- For example, `banner: images/header.jpg` means the image is at `<note-directory>/images/header.jpg`.
- If the `banner` field is missing or the frontmatter is absent, the `X-Banner` header is omitted from the response.
- Supported image formats: JPEG (`.jpg`, `.jpeg`), PNG (`.png`), GIF (`.gif`), WebP (`.webp`), SVG (`.svg`).

SVG files are served with a `Content-Security-Policy` header by the backend to mitigate XSS.

### GET /api/v1/notes/\*path — X-Banner Header

**No changes to the existing endpoint behavior.** The response now includes an additional header:

| Header     | Description                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `X-Banner` | The relative path to the note's banner image, extracted from frontmatter. Omitted if no banner is set. |

The `X-Banner` header is exposed to JavaScript via `Access-Control-Expose-Headers: X-Modified-Time, X-Banner`.

**Example response:**

```
HTTP/1.1 200 OK
Content-Type: text/markdown; charset=utf-8
X-Modified-Time: 1745270400
X-Banner: images/header.jpg
Last-Modified: Mon, 21 Apr 2026 12:00:00 GMT
Content-Length: 142
Cache-Control: no-store
```

**Query Parameters:**

| Parameter | Type   | Description                                        |
| --------- | ------ | -------------------------------------------------- |
| `root`    | string | Optional workspace root for scoping the note path. |

### GET /api/v1/assets/\*path

Serves image files from the data directory. Only supported image types are allowed.

**Method**: GET
**Path**: `/api/v1/assets/{path}`
**Path Parameter**: `path` — Relative path from the data root (or workspace root) to the image file.

**Query Parameters:**

| Parameter | Type   | Description                                                                            |
| --------- | ------ | -------------------------------------------------------------------------------------- |
| `root`    | string | Optional workspace root for scoping. The asset path is resolved relative to this root. |

**Response** (200 OK):

| Header           | Value                                                              |
| ---------------- | ------------------------------------------------------------------ |
| `Content-Type`   | Appropriate MIME type based on file extension (e.g., `image/jpeg`) |
| `Content-Length` | File size in bytes                                                 |
| `Cache-Control`  | `public, max-age=86400` (1 day cache)                              |

**Error Responses:**

| Status | Condition                                                                     |
| ------ | ----------------------------------------------------------------------------- |
| 400    | File extension is not a supported image type (jpg, jpeg, png, gif, webp, svg) |
| 400    | Path is empty or contains null bytes                                          |
| 404    | File not found                                                                |

**Security**: The endpoint uses the same path sanitization as note access (`PathUtil::sanitize_path`) to prevent directory traversal attacks.

**Examples:**

```
GET /api/v1/assets/images/header.jpg
GET /api/v1/assets/photos/cover.png?root=MyWorkspace
GET /api/v1/assets/icons/logo.svg
```

### POST /api/v1/assets/upload

Uploads an image file to the workspace's `.assets/images/` directory. The file is saved with a sanitized filename; if a file with the same name exists, a numeric suffix is appended automatically. Returns the relative path to the uploaded file, which can be used directly in the `banner` frontmatter field.

**Method**: POST
**Content-Type**: `multipart/form-data`
**Body**: A `file` field containing the image data.

**Query Parameters:**

| Parameter | Type   | Description                                                                           |
| --------- | ------ | ------------------------------------------------------------------------------------- |
| `root`    | string | Optional workspace root for scoping. The file is stored in `.{root}/.assets/images/`. |

**Supported MIME types**: `image/jpeg`, `image/png`, `image/gif`, `image/webp`, `image/svg+xml`

**Maximum file size**: 10 MB

**Response** (200 OK):

```json
{
  "path": ".assets/images/banner.jpg"
}
```

**Error Responses:**

| Status | Condition                                              |
| ------ | ------------------------------------------------------ |
| 400    | File extension/MIME type is not a supported image type |
| 400    | No `file` field in the multipart form                  |
| 400    | File size exceeds 10 MB                                |
| 500    | Could not find unique filename after 1000 attempts     |

**Security**: Uploaded filenames are sanitized (special characters replaced with underscores). Path traversal is prevented by storing files only in `.assets/images/`.

**Examples:**

```
POST /api/v1/assets/upload
POST /api/v1/assets/upload?root=MyWorkspace
Content-Type: multipart/form-data; boundary=----boundary
------boundary
Content-Disposition: form-data; name="file"; filename="banner.jpg"
Content-Type: image/jpeg

<binary data>
------boundary--
```

### GET /api/v1/assets/list

Lists image files in the workspace's `.assets/images/` directory. Only files with supported image extensions are included.

**Method**: GET

**Query Parameters:**

| Parameter | Type   | Description                                                                     |
| --------- | ------ | ------------------------------------------------------------------------------- |
| `root`    | string | Optional workspace root for scoping. Lists assets in `.{root}/.assets/images/`. |

**Response** (200 OK):

```json
{
  "assets": [
    {
      "path": ".assets/images/banner.jpg",
      "name": "banner.jpg",
      "size": 52428
    },
    {
      "path": ".assets/images/logo.svg",
      "name": "logo.svg",
      "size": 2048
    }
  ]
}
```

**Examples:**

```
GET /api/v1/assets/list
GET /api/v1/assets/list?root=MyWorkspace
```

GET /api/v1/assets/photos/cover.png?root=MyWorkspace
GET /api/v1/assets/icons/logo.svg

````

---

## Frontend Components

### NoteBanner.svelte

**Location**: `src/components/NoteBanner.svelte`

**Props:**

| Prop | Type | Description |
|------|------|-------------|
| `banner` | `string \| null` | Relative path to the banner image (from frontmatter). Null when no banner is set. |
| `workspaceRoot` | `string` | Current workspace root for scoping asset URLs. |
| `onSetBanner` | `() => void` | Callback when user clicks the banner to change it. |

**Behavior:**
- When `banner` is a string, renders an `<img>` tag with `object-fit: cover`
- When `banner` is null, renders **nothing** — no gradient, no placeholder, no reserved space
- When the image fails to load (`onerror`), the component hides entirely (no fallback gradient)
- On image load error, `imageError` state is set to true and the entire component is hidden (`hasBanner` becomes false)
- Resets error state when the banner path changes (so a new image can be loaded)
- Clickable: opens the BannerImagePicker modal for changing the banner
- Hover overlay with CTA text: "Click to change or remove banner image"
- Keyboard accessible: Enter/Space triggers the same action as click

**Usage in NoteEditor:**

```svelte
<NoteBanner banner={currentBanner} workspaceRoot={workspaceRootForBanner} onSetBanner={handleSetBanner} />
````

### EditorToolbar Banner Button

The `EditorToolbar` component shows an "🖼️ Add banner" button when the current note has no banner. When a banner is set, the button is hidden — the user clicks the banner image itself to change or remove it.

**Props added to EditorToolbar:**

| Prop          | Type                        | Description                                                                            |
| ------------- | --------------------------- | -------------------------------------------------------------------------------------- |
| `banner`      | `string \| null`            | Current banner path (null if no banner set)                                            |
| `onSetBanner` | `(() => void) \| undefined` | Callback to open the banner picker modal. When undefined, the banner button is hidden. |

### BannerImagePicker

The `BannerImagePicker.svelte` component is a thin wrapper around `AssetPickerModal.svelte`. When the user clicks the banner area (or the "Add banner" toolbar button), the modal opens with Upload and Browse tabs, a path input, live preview, and paste/drop support. If a banner already exists, the modal shows a "Remove banner" button.

See the [Asset Picker Architecture](#asset-picker-architecture) section below for the shared component details.

**Banner-specific behavior** (via `AssetPickerModal` props):

- `showPathInput={true}` — manual path text entry with placeholder `.assets/images/banner.jpg`
- `showPreviewStatus={true}` — "Image found" / "Image not found" overlay on preview
- `previewObjectFit="cover"` — wide aspect for banner images
- `autoUploadSubmit={true}` — upload auto-calls `onSubmit` (banner path set immediately)
- `showRemove={!!onRemove && !!currentBanner}` — Remove button when banner exists
- `showCaption={false}` — no alt text field for banners

---

## Asset Picker Architecture

**Introduced in**: v0.17.5

The image picker and banner picker were unified into a shared component architecture to eliminate code duplication and give the banner picker Browse tab and paste/drop support.

### Component Structure

```
AssetBrowser.svelte          — Reusable thumbnail grid + asset loading
AssetPickerModal.svelte      — Shared modal shell with Upload/Browse tabs + paste/drop
ImagePicker.svelte           — Thin wrapper around AssetPickerModal (in-note images)
BannerImagePicker.svelte      — Thin wrapper around AssetPickerModal (banner images)
```

### AssetBrowser.svelte

**Location**: `src/components/AssetBrowser.svelte`

A pure presentational component for browsing existing workspace images. Loads assets via `listAssets()` and renders a thumbnail grid.

| Prop            | Type                     | Default | Description                                    |
| --------------- | ------------------------ | ------- | ---------------------------------------------- |
| `workspaceRoot` | `string`                 | —       | For scoping `listAssets()` and `getAssetUrl()` |
| `selectedPath`  | `string`                 | `''`    | Currently selected path (for highlighting)     |
| `onSelect`      | `(path: string) => void` | —       | Called when user clicks a thumbnail            |

**Asset loading**: The component tracks `loadedRoot` (the workspace root used for the last load). When `workspaceRoot` changes (e.g., workspace switch), assets are automatically reloaded.

**States**: Loading spinner, empty state, error state, thumbnail grid with selection highlighting.

### AssetPickerModal.svelte

**Location**: `src/components/AssetPickerModal.svelte`

Shared modal shell used by both `ImagePicker` and `BannerImagePicker`. Wraps `Modal.svelte` and contains all modal logic: tab switching, upload, browse, path input, preview, caption, paste/drop, and action buttons.

| Prop                | Type                                       | Default             | Description                               |
| ------------------- | ------------------------------------------ | ------------------- | ----------------------------------------- |
| `isOpen`            | `boolean`                                  | —                   | Modal open state                          |
| `onClose`           | `() => void`                               | —                   | Called on cancel/Escape/overlay click     |
| `title`             | `string`                                   | —                   | Modal heading text                        |
| `description`       | `string`                                   | —                   | Subheading text                           |
| `workspaceRoot`     | `string`                                   | —                   | For upload/browse/preview scoping         |
| `defaultTab`        | `'upload' \| 'browse'`                     | `'upload'`          | Which tab opens initially                 |
| `showPathInput`     | `boolean`                                  | `false`             | Show manual path text input               |
| `pathPlaceholder`   | `string`                                   | `'.assets/images/'` | Placeholder for path input                |
| `initialPath`       | `string`                                   | `''`                | Pre-fill path input on open               |
| `showCaption`       | `boolean`                                  | `false`             | Show caption input                        |
| `showPreviewStatus` | `boolean`                                  | `false`             | Show "Image found/not found" overlay      |
| `previewObjectFit`  | `'contain' \| 'cover'`                     | `'contain'`         | Preview image object-fit                  |
| `submitLabel`       | `string`                                   | `'Insert'`          | Submit button text                        |
| `showRemove`        | `boolean`                                  | `false`             | Show Remove danger button                 |
| `removeLabel`       | `string`                                   | `'Remove'`          | Remove button text                        |
| `onSubmit`          | `(path: string, caption?: string) => void` | —                   | Called with final path + optional caption |
| `onRemove`          | `(() => void) \| undefined`                | `undefined`         | Called when Remove is clicked             |
| `autoUploadSubmit`  | `boolean`                                  | `false`             | Auto-call `onSubmit` after upload         |

**Tabs**: Upload tab shows "Choose image" button (+ path input for banner). Browse tab shows `<AssetBrowser>` grid. Tabs use WAI-ARIA pattern: `role="tablist"` / `role="tab"` / `role="tabpanel"` with `aria-controls` / `aria-labelledby` and keyboard arrow navigation.

**Paste/drop**: The modal wrapper `<div>` handles `onpaste`, `ondragover`, and `ondrop` events. Non-image data is ignored. Image files found in the DataTransfer are uploaded via `uploadAsset()`. The `ondragover` handler calls `preventDefault()` when the data transfer contains images, enabling the `ondrop` handler to fire. Only the first image file is processed (the picker is single-image).

**Upload auto-submit**: When `autoUploadSubmit={true}` (banner), upload immediately calls `onSubmit(result.path)`. When `autoUploadSubmit={false}` (in-note), upload just sets `selectedPath` and the user must click the submit button.

**State reset**: All transient state (tab, selectedPath, caption, uploadError, previewOk, previewFailed) resets when `isOpen` becomes true, using `initialPath` and `defaultTab`.

### Behavioral Difference Matrix

| Behavior            | ImagePicker (in-note) | BannerImagePicker (banner)      |
| ------------------- | --------------------- | ------------------------------- |
| `defaultTab`        | `'upload'`            | `'upload'`                      |
| `showPathInput`     | `false`               | `true`                          |
| `showCaption`       | `true`                | `false`                         |
| `showPreviewStatus` | `false`               | `true`                          |
| `previewObjectFit`  | `'contain'`           | `'cover'`                       |
| `autoUploadSubmit`  | `false`               | `true`                          |
| `showRemove`        | `false`               | `!!onRemove && !!currentBanner` |

### CSS Classes (theme.css)

All shared styles live in `theme.css` as global classes, not in scoped `<style>` blocks:

- `.asset-picker-tabs`, `.asset-picker-tab`, `.asset-picker-tab.active` — tab bar
- `.btn-upload`, `.btn-upload:hover`, `.btn-upload:disabled` — upload button
- `.asset-picker-spinner`, `@keyframes asset-picker-spin` — loading indicator
- `.asset-picker-upload-row`, `.asset-picker-or` — upload row layout
- `.asset-picker-error` — error message box
- `.asset-picker-input-row` — path input wrapper
- `.asset-picker-preview`, `.asset-picker-preview--contain img`, `.asset-picker-preview--cover img` — preview container with object-fit variants
- `.asset-picker-preview--empty` — empty preview placeholder
- `.asset-picker-preview-ok`, `.asset-picker-preview-error`, `.asset-picker-preview-error-icon` — preview status indicators
- `.asset-picker-caption` — caption input wrapper
- `.asset-browser-container`, `.asset-browser-empty` — browse container and empty state
- `.asset-browser-grid`, `.asset-browser-item`, `.asset-browser-item.selected`, `.asset-browser-item:hover` — thumbnail grid

---

## Frontmatter Utility

**Location**: `src/utils/frontmatter.ts`

Pure utility module with no Svelte dependencies.

### Functions

| Function                             | Description                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| `parseFrontmatter(content)`          | Parses YAML frontmatter block, returns `Record<string, string>` or null                |
| `getBannerFromFrontmatter(fm)`       | Extracts `banner` field from parsed frontmatter                                        |
| `extractBannerPath(content)`         | Convenience function: parses + extracts banner in one call                             |
| `setBannerPath(content, bannerPath)` | Sets, updates, or removes the `banner` field in frontmatter. Returns modified content. |
| `stripFrontmatter(content)`          | Separates frontmatter block from body. Returns `{ raw, body }`.                        |
| `prependFrontmatter(raw, body)`      | Reassembles a raw frontmatter block with a body string.                                |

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

### Empty Value Handling

The `parseFrontmatter` function skips keys with empty or whitespace-only values (e.g., `banner:` with nothing after the colon). This prevents empty-string values from triggering image load attempts. Similarly, the `requestStream` function treats empty or whitespace-only `X-Banner` header values as `null`, matching the behavior of `getBannerFromFrontmatter()`.

---

## Note Editor Integration

### storedFrontmatter

YAML frontmatter is stripped from the content before loading into TipTap and stored separately in `noteEditor.storedFrontmatter`. This prevents `---` delimiters from rendering as horizontal rules and `banner: path` from showing as visible text in the editor.

### fromEditor Flag

When TipTap content changes (`handleContentChange` with `fromEditor=true`), the stored frontmatter is re-prepended before saving. This distinguishes editor-driven content changes (body only, frontmatter stays intact) from external content changes (where the full markdown including frontmatter is replaced).

### getBodyContent

The editor retrieves only the body content (without frontmatter) for TipTap display. The frontmatter is managed separately, ensuring it is never visible or editable within the WYSIWYG editor.

### Store Changes

#### noteEditor.svelte.ts

Added `currentBanner` state that tracks the current note's banner path:

- `getCurrentBanner()` — returns the current banner path or null
- `getEditorContent()` — returns the current editor markdown content (used by banner set/remove handlers)
- Set in `startEditing()` — parsed from the note's frontmatter content
- Updated in `setEditorContent()` — re-parsed when content changes (detects frontmatter edits)
- Updated in `reloadNote()` — parsed from reloaded content
- Cleared in `switchNote()`, `stopEditing()`, `resetStore()`

#### noteViewer.svelte.ts

Added `banner` field in the note load response:

- `getBanner()` — returns the banner path from `X-Banner` header
- Stored in `loadNote()` from the API response
- Cleared in `clearViewer()` and `resetStore()`

#### API client (client.ts)

Updated `getNote()` return type to include `banner`:

```typescript
function getNote(
  path,
  workspaceRoot?,
): Promise<{
  content: string;
  modified: number | null;
  banner: string | null;
}>;
```

The `banner` field is parsed from the `X-Banner` response header by `requestStream()`.

### Banner Set/Remove Flow

When setting or removing a banner, the flow is: `setBannerPath(content, path)` → `setEditorContent(updated)` (triggers auto-save + re-parses banner) → `setMarkdownContent(editor, updated)` (updates the TipTap editor view).

However, the TipTap editor is NOT updated with new content when only the frontmatter changes — it only sees the body. This prevents frontmatter from appearing as visible text. The banner image updates reactively from the `noteEditor` store.

---

## CSS Custom Properties

### Banner hover overlay

| Property                 | Light / Fallback      | Dark                  |
| ------------------------ | --------------------- | --------------------- |
| `--color-banner-overlay` | `rgba(0, 0, 0, 0.35)` | `rgba(0, 0, 0, 0.55)` |
| `--color-banner-cta-bg`  | `rgba(0, 0, 0, 0.4)`  | `rgba(0, 0, 0, 0.6)`  |

> **Note**: The `--color-banner-default` CSS custom property (gradient) was removed in v0.10.0. Notes without a banner no longer show a default gradient — the `NoteBanner` component simply does not render when there is no banner image.

---

## Design Decisions

1. **X-Banner header instead of JSON response**: The note GET endpoint returns raw markdown (Content-Type: text/markdown). Adding metadata as a response header avoids changing the response format.

2. **Frontmatter-only, no database**: The banner path is parsed from the note's YAML frontmatter on every read. No additional storage or indexing is required. This keeps the implementation simple and consistent with the note-as-file model.

3. **Relative paths**: Banner paths are relative to the note's directory, consistent with how Obsidian and other markdown tools reference images. No path resolution is done by the backend — the frontend constructs the full asset URL.

4. **Assets endpoint with type restriction**: Only image MIME types are served through the assets endpoint. This prevents the endpoint from becoming a general file server.

5. **Workspace scoping**: Both the assets endpoint and the note endpoint respect the `?root=` query parameter for workspace scoping, consistent with all other API endpoints.

6. **Banner NOT in FileNode**: The `FileNode` response in the file tree API does not include a `banner` field. Reading every note's frontmatter during tree traversal would be too expensive. The frontend loads banner info only when it opens a note.

7. **Banner from editor content, not API header**: The `NoteBanner` component reads the banner from the `noteEditor` store (which parses frontmatter from editor content), not from the `noteViewer` store. This ensures the banner updates live when the user edits the frontmatter — no save/reload required.

8. **Re-parse on every content change**: `setEditorContent()` calls `extractBannerPath()` on every editor change. This is acceptable because the parser is O(n) where n is frontmatter size (typically < 200 characters), not the full note content.

9. **Image error fallback**: If a custom banner image fails to load (404, broken link), the entire banner component is hidden — no fallback treatment is shown. The error state resets when the banner path changes so a new image can be attempted. The "Add banner" button remains available in the toolbar.

10. **`NoteBanner` renders below toolbar**: The banner area renders after the `EditorToolbar` inside the `{:else if editor}` branch. It does not appear during loading or error states — only when the editor is active. When no banner is set, the component renders nothing (no gradient, no placeholder).

11. **Toolbar button for adding banners**: The `EditorToolbar` shows an "🖼️ Add banner" button only when no banner is set. When a banner exists, the button is hidden and the user interacts with the banner image directly (clicking it opens the `BannerImagePicker` modal for changing, which includes a "Remove banner" button with confirmation). This keeps the toolbar clean — only one contextual banner action at a time.

12. **setBannerPath + setEditorContent + setMarkdownContent**: When setting or removing a banner, the flow is: `setBannerPath(content, path)` → `setEditorContent(updated)` (triggers auto-save + re-parses banner) → `setMarkdownContent(editor, updated)` (updates the TipTap editor view).

13. **Empty frontmatter values are skipped**: The `parseFrontmatter` function skips keys with empty or whitespace-only values (e.g., `banner:` with nothing after the colon). This prevents empty-string values from triggering image load attempts.

14. **X-Banner header null-guarded**: The `requestStream` function treats empty or whitespace-only `X-Banner` header values as `null`, matching the behavior of `getBannerFromFrontmatter()`.

15. **OS file picker for banner uploads**: The `BannerImagePicker` modal includes an "Upload image" button that opens the native OS file picker (filtered to image MIME types). The selected file is uploaded to `POST /api/v1/assets/upload` (which copies it to `.assets/images/`), and the returned path is automatically set as the banner. Users can still manually enter a path to reference images already in their workspace.

16. **Asset picker unification (v0.17.5)**: `ImagePicker.svelte` and `BannerImagePicker.svelte` share a common `AssetPickerModal.svelte` component. This eliminates ~80% code duplication and gives the banner picker Browse tab (to pick existing workspace images) and paste/drop support (to auto-upload and set the banner path). The two pickers are NOT merged into a single modal — they have different output semantics (frontmatter key vs TipTap image node). Behavioral differences are controlled via prop flags (`showPathInput`, `showCaption`, `autoUploadSubmit`, `showPreviewStatus`, `previewObjectFit`).

17. **Frontmatter is hidden from TipTap editor**: YAML frontmatter is stripped from the content before loading into TipTap and stored separately in `noteEditor.storedFrontmatter`. When TipTap content changes (`handleContentChange` with `fromEditor=true`), the stored frontmatter is re-prepended before saving. This prevents `---` delimiters from rendering as horizontal rules and `banner: path` from showing as visible text.

18. **setBannerPath + setEditorContent + no setMarkdownContent (frontmatter-only changes)**: When setting or removing a banner, the TipTap editor is NOT updated with new content (it only sees the body). The flow is: `setBannerPath(content, path)` → `setEditorContent(updated)` → auto-save + banner image updates reactively. This prevents frontmatter from appearing as visible text.

19. **Asset URLs use path segments, not encoded paths**: Banner image URLs are constructed as `/api/v1/assets/images/header.jpg?root=workspace`, NOT `/api/v1/assets/images%2Fheader.jpg?root=workspace`. The `encodeURIComponent` was incorrectly encoding slashes, breaking multi-segment paths. This was fixed in v0.7.54.

---

## Supported Image Formats

Banner images support the same formats across backend and frontend:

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
- **11 NoteBanner component logic tests** (`src/components/NoteBanner.test.ts`)
  - conditional rendering logic (banner absent → no render, banner set → render)
  - no default gradient behavior verification
  - hasBanner derived state logic
- **6 EditorToolbar banner button logic tests** (`src/components/EditorToolbar.test.ts`)
  - banner state determines "Add banner" visibility (shown only when no banner)
  - callback invocation tests
  - conditional rendering when onSetBanner is undefined
- **11 AssetBrowser component logic tests** (`src/components/AssetBrowser.test.ts`)
  - prop interface validation
  - asset loading state transitions
  - workspace root change reload detection
  - selection highlighting
- **44 AssetPickerModal component logic tests** (`src/components/AssetPickerModal.test.ts`)
  - prop interface, tab switching, ARIA tab pattern
  - upload flow with auto-submit variants
  - browse selection with path input sync
  - paste/drop handling including dragover and multi-file
  - preview object-fit and status indicators
  - Remove button visibility
- **1969 total tests passing** (full suite)
