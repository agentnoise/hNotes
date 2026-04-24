# Workspace API

## Overview

The Workspace API provides endpoints for managing named workspaces and an active workspace preference. Each workspace has a display name, root path, optional settings, and a unique ID. The active workspace preference allows the frontend to persist the selected workspace across sessions and devices.

All workspace data is persisted in a single JSON file (`data/.workspaces.json`) that contains both the workspace list and the active preference.

## Endpoints

### List Workspaces

`GET /api/v1/workspaces`

Returns all workspaces as a JSON array.

**Response** `200 OK`:
```json
[
  {
    "id": "a1b2c3d4-...",
    "name": "Personal",
    "root_path": "/Documents",
    "settings": {"theme": "dark"},
    "created_at": 1713945600
  }
]
```

Returns an empty array `[]` when no workspaces exist.

### Create Workspace

`POST /api/v1/workspaces`

Creates a new workspace with the given name, root path, and optional settings.

**Request Body**:
```json
{
  "name": "Personal",
  "root_path": "/Documents",
  "settings": {"theme": "dark"}
}
```

The `settings` field is optional and defaults to an empty object.

**Response** `201 Created`:
```json
{
  "id": "a1b2c3d4-...",
  "name": "Personal",
  "root_path": "/Documents",
  "settings": {"theme": "dark"},
  "created_at": 1713945600
}
```

**Error Responses**:
- `400 Bad Request` — `name` or `root_path` is empty or whitespace-only, or `root_path` contains `..` path segments.
- `409 Conflict` — A workspace with the same name (case-insensitive) already exists.

### Update Workspace

`PUT /api/v1/workspaces/{id}`

Partially updates an existing workspace. Any of `name`, `root_path`, or `settings` may be provided.

**Request Body**:
```json
{
  "name": "Renamed Workspace",
  "settings": {"theme": "light", "font": "serif"}
}
```

All fields are optional; only provided fields are updated.

**Response** `200 OK`:
```json
{
  "id": "a1b2c3d4-...",
  "name": "Renamed Workspace",
  "root_path": "/Documents",
  "settings": {"theme": "light", "font": "serif"},
  "created_at": 1713945600
}
```

**Error Responses**:
- `400 Bad Request` — `name` or `root_path` is provided but empty, or `root_path` contains `..` path segments.
- `404 Not Found` — Workspace with the given `id` does not exist.
- `409 Conflict` — Updated name conflicts with an existing workspace name (case-insensitive).

### Delete Workspace

`DELETE /api/v1/workspaces/{id}`

Deletes a workspace by ID. **Does not delete files on disk.** If the deleted workspace is the currently active workspace, the active workspace preference is automatically cleared (set to `null`), so subsequent calls to `GET /workspaces/active` will return 404.

**Response** `204 No Content` — Workspace deleted successfully.

**Error Responses**:
- `404 Not Found` — Workspace with the given `id` does not exist.

### Get Active Workspace

`GET /api/v1/workspaces/active`

Returns the currently active workspace preference.

**Response** `200 OK`:
```json
{
  "workspace_id": "a1b2c3d4-..."
}
```

**Error Responses**:
- `404 Not Found` — No active workspace preference has been set.

### Set Active Workspace

`PUT /api/v1/workspaces/active`

Sets the active workspace preference. The workspace must exist.

**Request Body**:
```json
{
  "workspace_id": "a1b2c3d4-..."
}
```

**Response** `204 No Content` — Active workspace set successfully.

**Error Responses**:
- `400 Bad Request` — `workspace_id` is empty, whitespace-only, or does not correspond to an existing workspace.

## Persistence

Workspaces and the active preference are stored in `data/.workspaces.json`:

```json
{
  "workspaces": [
    {
      "id": "a1b2c3d4-...",
      "name": "Personal",
      "root_path": "/Documents",
      "settings": {"theme": "dark"},
      "created_at": 1713945600
    }
  ],
  "active_workspace_id": "a1b2c3d4-..."
}
```

Data persists across server restarts. If the file does not exist on startup, an empty configuration is used.

## Notes

- Workspace names are unique (case-insensitive comparison).
- Deleting a workspace does **not** delete any files on disk.
- Deleting a workspace **automatically clears** the active workspace preference if the deleted workspace was active. This avoids dangling references.
- `root_path` values containing `..` path segments are rejected (400 Bad Request) as a defense against path traversal.
- The `created_at` field is a Unix epoch timestamp (seconds) set at creation time.
- The `id` field is a UUID v4 generated at creation time.
- The `settings` field is a free-form `HashMap<String, String>` for workspace-specific preferences like theme selection.

## Changelog

### v0.7.2 — Round 1 critique fixes

- **[P1-001]** AppError now preserves safe user-facing messages for 4xx responses. Handler validation messages (e.g., "Workspace name cannot be empty", "Theme not found", "Tag name cannot be empty") are passed through to the response body verbatim when provided via `AppError::user()`. 5xx errors always use generic messages. Backward-compatible: existing code paths using `AppError::new()` or `From<io::Error>` continue to use sanitized generic messages.
- **[P2-001]** Deleting the active workspace now automatically clears the `active_workspace_id` preference, preventing a dangling reference. Previously, `GET /workspaces/active` would return 200 with a pointer to a deleted workspace; it now correctly returns 404.
- **[P2-002]** All clippy warnings with `-D warnings` resolved: added `#[allow(dead_code)]` to `ThemeManager::from_config` (matching `WorkspaceManager::from_config`), replaced `io::Error::new(ErrorKind::Other, ...)` with `io::Error::other(...)`, fixed `&PathBuf` → `&Path`, `&*guard` → `&guard`, `or_insert_with(HashSet::new)` → `or_default()`, `map_or(false, ...)` → `is_some_and(...)`, `collapsible_if`, and `collapsible_str_replace`.