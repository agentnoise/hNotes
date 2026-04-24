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

Deletes a workspace by ID. **Does not delete files on disk.** The active workspace preference is NOT automatically cleared when a workspace is deleted — the client must explicitly update it.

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
- Deleting a workspace does **not** automatically clear the active workspace preference. The client is responsible for updating the active preference if the deleted workspace was active.
- `root_path` values containing `..` path segments are rejected (400 Bad Request) as a defense against path traversal.
- The `created_at` field is a Unix epoch timestamp (seconds) set at creation time.
- The `id` field is a UUID v4 generated at creation time.
- The `settings` field is a free-form `HashMap<String, String>` for workspace-specific preferences like theme selection.