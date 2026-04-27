# Banner Images API

## Overview

Banner images allow notes to specify a header image via YAML frontmatter. The backend parses the `banner` field from a note's frontmatter and returns it as an `X-Banner` response header when reading a note. Image files are served through a dedicated assets endpoint.

**Added in**: v0.7.10

---

## Frontmatter Parsing

When a note contains YAML frontmatter with a `banner` field, the backend extracts the value and returns it in the `X-Banner` response header.

### Example Note

```markdown
---
banner: images/my-header.jpg
title: My Note
---
# My Note

Content here...
```

### Banner Value Convention

- The `banner` value is a **relative path** from the note's directory to the image file.
- For example, `banner: images/header.jpg` means the image is at `<note-directory>/images/header.jpg`.
- If the `banner` field is missing or the frontmatter is absent, the `X-Banner` header is omitted from the response.
- Supported image formats: JPEG (`.jpg`, `.jpeg`), PNG (`.png`), GIF (`.gif`), WebP (`.webp`), SVG (`.svg`).

---

## API Endpoints

### GET /api/v1/notes/*path

**No changes to the existing endpoint behavior.** The response now includes an additional header:

| Header | Description |
|--------|------------|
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

| Parameter | Type | Description |
|-----------|------|-------------|
| `root` | string | Optional workspace root for scoping the note path. |

---

### GET /api/v1/assets/*path

Serves image files from the data directory. Only supported image types are allowed.

**Method**: GET  
**Path**: `/api/v1/assets/{path}`  
**Path Parameter**: `path` — Relative path from the data root (or workspace root) to the image file.

**Query Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `root` | string | Optional workspace root for scoping. The asset path is resolved relative to this root. |

**Response** (200 OK):

| Header | Value |
|--------|-------|
| `Content-Type` | Appropriate MIME type based on file extension (e.g., `image/jpeg`) |
| `Content-Length` | File size in bytes |
| `Cache-Control` | `public, max-age=86400` (1 day cache) |

**Error Responses:**

| Status | Condition |
|--------|-----------|
| 400 | File extension is not a supported image type (jpg, jpeg, png, gif, webp, svg) |
| 400 | Path is empty or contains null bytes |
| 404 | File not found |

**Security**: The endpoint uses the same path sanitization as note access (`PathUtil::sanitize_path`) to prevent directory traversal attacks.

**Examples:**

```
GET /api/v1/assets/images/header.jpg
GET /api/v1/assets/photos/cover.png?root=MyWorkspace
GET /api/v1/assets/icons/logo.svg
```

---

## Design Decisions

1. **X-Banner header instead of JSON response**: The note GET endpoint returns raw markdown (Content-Type: text/markdown). Adding metadata as a response header avoids changing the response format.

2. **Frontmatter-only, no database**: The banner path is parsed from the note's YAML frontmatter on every read. No additional storage or indexing is required. This keeps the implementation simple and consistent with the note-as-file model.

3. **Relative paths**: Banner paths are relative to the note's directory, consistent with how Obsidian and other markdown tools reference images. No path resolution is done by the backend — the frontend constructs the full asset URL.

4. **Assets endpoint with type restriction**: Only image MIME types are served through the assets endpoint. This prevents the endpoint from becoming a general file server.

5. **Workspace scoping**: Both the assets endpoint and the note endpoint respect the `?root=` query parameter for workspace scoping, consistent with all other API endpoints.

6. **Banner NOT in FileNode**: The `FileNode` response in the file tree API does not include a `banner` field. Reading every note's frontmatter during tree traversal would be too expensive. The frontend loads banner info only when it opens a note.