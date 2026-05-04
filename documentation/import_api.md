# Import API

## Endpoint

`POST /api/v1/notes/import`

Imports one or more files into the workspace via multipart file upload, preserving directory structure and resolving name collisions with auto-suffixing.

## Request

### Query Parameters

| Parameter | Type   | Required | Description                                                        |
| --------- | ------ | -------- | ------------------------------------------------------------------ |
| `root`    | string | No       | Workspace root for scoping. If omitted, uses the global data root. |

### Multipart Form Body

**Content-Type:** `multipart/form-data`

| Field         | Type | Required | Description                                                                           |
| ------------- | ---- | -------- | ------------------------------------------------------------------------------------- |
| `target_path` | text | **Yes**  | The folder path under which imported files are placed. Must exist and be a directory. |
| `file`        | file | **Yes**  | One or more file parts. The `filename` of each part is treated as the relative path.  |

Each file part's `filename` preserves directory structure (e.g., `subdir/note.md` creates `{target_path}/subdir/note.md`). Intermediate directories are created automatically.

## Responses

### 200 OK — Import Completed

```json
{
  "imported": [
    { "original": "notes/idea.md", "actual": "notes/idea.md" },
    { "original": "notes/idea.md", "actual": "notes/idea-2.md" }
  ],
  "failed": [{ "original": "bad..file.md", "error": "Invalid request" }]
}
```

- `imported`: Files successfully written to disk. Each entry has:
  - `original`: The filename path as sent by the client.
  - `actual`: The actual path where the file was written (after collision resolution), relative to the workspace/data root.
- `failed`: Files that could not be imported, each with an error message.

### 400 Bad Request

| Condition                                      |
| ---------------------------------------------- |
| `target_path` is missing, empty, or whitespace |
| No file parts included in the request          |
| Any file has a path containing `..` traversal  |
| Any file path is empty or invalid              |

```json
{ "error": "target_path is required" }
```

### 404 Not Found

Returned when `target_path` does not exist or is not a directory.

```json
{ "error": "Target folder not found" }
```

## Behavior

### Name Collisions

If a file with the same name already exists at the destination, a numeric suffix is appended to the stem:

- `note.md` → `note-2.md`
- `note-2.md` → `note-3.md`
- Up to `note-1000.md`

The suffix applies to the filename stem (before the last extension).

### Path Validation

All file paths are validated against:

- Empty or whitespace-only paths (rejected)
- Path traversal sequences (`..` components, rejected)
- Null bytes (rejected)

Invalid paths are placed in the `failed` array with an appropriate error message.

### Dot-File Handling

Files with names starting with `.` (e.g., `.hidden.md`, `.icons.json`) are written to disk normally but **hidden from the file tree** returned by `GET /api/v1/files`. This respects the app's dot-file hiding convention.

### Workspace Scoping

When `?root=Documents` is provided:

- `target_path` is resolved relative to the `Documents/` directory.
- Returned `actual` paths are relative to the effective root (not including the workspace prefix).

### Atomic Writes

Each file is written using `OpenOptions::new().create_new(true)` for TOCTOU-safe creation. Collision resolution finds a non-existing name before the atomic write, but the write itself is atomic — if another process creates the file between the existence check and the write, the import fails for that file.

### Partial Success

The endpoint processes all files in a single request. Valid files are imported successfully; invalid files are placed in the `failed` array. The HTTP status is always 200 regardless of partial failures, as long as the request itself is well-formed.

## Example

```bash
curl -X POST http://localhost:3000/api/v1/notes/import \
  -F "target_path=inbox" \
  -F "file=@notes/idea.md" \
  -F "file=@notes/subdir/deep.md"
```

With workspace scoping:

```bash
curl -X POST "http://localhost:3000/api/v1/notes/import?root=Documents" \
  -F "target_path=inbox" \
  -F "file=@draft.md"
```

## Error Messages in `failed` Array

| Error Pattern             | Cause                                     |
| ------------------------- | ----------------------------------------- |
| "traversal"               | Path contains `..` sequence               |
| "Invalid request"         | Generic validation failure                |
| "Target folder not found" | Target path doesn't exist or is not a dir |
| "Resource already exists" | File collision after TOCTOU race          |
| "Access denied"           | Permission error on the filesystem        |
