# Batch Operations API

## Overview

The batch operations API supports bulk file tree operations, enabling the frontend's multi-select feature. Two endpoints are provided: batch trash and batch move. Both follow a "best effort" model — they process all items and report results, rather than failing fast on the first error.

**Added in**: v0.7.9

---

## Endpoints

### POST /api/v1/batch/trash

Moves multiple items (notes and folders) to the trash, using the same logic as `DELETE /api/v1/notes/*path`.

**Request Body**:

```json
{
  "paths": ["path/to/note1.md", "path/to/folder2"]
}
```

| Field   | Type          | Required | Description                                    |
|---------|---------------|----------|------------------------------------------------|
| `paths` | string[]      | Yes      | Paths to move to trash (relative to data root). Max 100 items. |

**Query Parameters**:

| Parameter | Type   | Description                                          |
|-----------|--------|------------------------------------------------------|
| `root`    | string | Optional workspace root for scoped operations. Paths are resolved relative to this root. |

**Response** (200 OK):

```json
{
  "succeeded": ["path/to/note1.md", "path/to/folder2"],
  "failed": [
    {
      "path": "missing.md",
      "error": "Not found"
    }
  ]
}
```

| Field       | Type            | Description                                      |
|-------------|-----------------|--------------------------------------------------|
| `succeeded` | string[]        | Paths that were successfully moved to trash.      |
| `failed`    | BatchFailure[]  | Paths that could not be trashed, with errors.      |

**BatchFailure**:

| Field   | Type   | Description                                    |
|---------|--------|------------------------------------------------|
| `path`  | string | The path that failed.                          |
| `error` | string | Human-readable error message (e.g., "Not found", "Permission denied"). |

**Error Responses**:

| Status | Condition                                 |
|--------|-------------------------------------------|
| 400    | `paths` array is empty                     |
| 400    | `paths` array exceeds 100 items            |

**Notes**:
- Returns 200 even when some items fail — the caller inspects `failed` to present granular errors.
- Each path is processed individually; failure of one does not affect others.
- `succeeded` and `failed` hold the paths as you sent them.
- Tags, search, tasks, embeddings and icons are updated for each trashed item.

---

### POST /api/v1/batch/move

Moves multiple items (notes and folders) to a destination folder, using the same logic as `PUT /api/v1/notes/move`.

**Request Body**:

```json
{
  "paths": ["path/to/note1.md", "path/to/folder2"],
  "destination": "target/folder"
}
```

| Field          | Type     | Required | Description                                    |
|----------------|----------|----------|------------------------------------------------|
| `paths`        | string[] | Yes      | Paths to move (relative to data root). Max 100 items. |
| `destination`  | string   | Yes      | Destination folder path. Must exist and be a directory. |

**Query Parameters**:

| Parameter | Type   | Description                                          |
|-----------|--------|------------------------------------------------------|
| `root`    | string | Optional workspace root for scoped operations. Paths and destination are resolved relative to this root. |

**Response** (200 OK):

```json
{
  "succeeded": ["path/to/note1.md", "path/to/folder2"],
  "failed": [
    {
      "path": "missing.md",
      "error": "Not found"
    }
  ],
  "links_updated": ["Plans.md"],
  "links_broken": []
}
```

`links_updated` lists the notes and databases whose `[[links]]` were pointed at the new paths; `links_broken` lists those left with a link that no longer works.

**Error Responses**:

| Status | Condition                                      |
|--------|------------------------------------------------|
| 400    | `paths` array is empty                          |
| 400    | `paths` array exceeds 100 items                 |
| 400    | `destination` is empty or whitespace-only       |
| 400    | `destination` does not exist                     |
| 400    | `destination` is not a directory                 |

**Circular Move Prevention**:
- Moving a folder into itself or any descendant is blocked.
- Circular moves are reported in the `failed` array with error: `"Circular move: cannot move a folder into itself or a descendant"`.
- The destination is validated before processing; if invalid, a 400 error is returned immediately (not in the `failed` array).

**Notes**:
- Returns 200 even when some items fail — the caller inspects `failed` to present granular errors.
- Each path is processed individually; failure of one does not affect others.
- Files keep their name and extension.
- `succeeded` and `failed` hold the paths as you sent them (the old paths).
- Tags, search, tasks, embeddings and icons are updated for each moved item.

---

## Workspace Scoping

Both endpoints accept an optional `?root=<workspace_root>` query parameter. When provided:

1. Each path in the `paths` array is resolved as `<root>/<path>`.
2. The `destination` (for batch move) is resolved as `<root>/<destination>`.
3. Only items within the workspace root are accessible.

Example:

```
POST /api/v1/batch/trash?root=Documents
{
  "paths": ["note1.md", "note2.md"]
}
```

This trashes `Documents/note1.md` and `Documents/note2.md`.

---

## Design Decisions

1. **Best effort model**: Process all items, report results. This gives the frontend the information needed for granular error messages.
2. **100-item limit**: Safety measure to prevent abuse. Can be made configurable via settings later.
3. **Destination validation before processing**: For batch move, the destination is checked once before processing any items. If it's invalid, the entire request fails with 400. Individual item failures (e.g., source not found, circular move) are reported per-item in the `failed` array.
4. **No atomicity**: Batch operations are not transactional. If the server crashes mid-batch, some items may have been processed and others not. The trash endpoint is naturally recoverable (items in trash can be restored). The move endpoint can be undone by moving items back.