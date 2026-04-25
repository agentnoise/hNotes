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

## Auto-Provisioning

When the backend starts and finds no workspaces in the configuration (either because `.workspaces.json` does not exist, or because it contains an empty `workspaces` array), the server automatically creates a default workspace:

- **Name**: `"hnotes"` (via the `DEFAULT_WORKSPACE_NAME` constant)
- **Root path**: `"Documents"` (via the `DEFAULT_WORKSPACE_ROOT_PATH` constant)
- **Settings**: Empty (`{}`)
- **Active**: The default workspace is automatically set as the active workspace

This ensures that:
- `GET /api/v1/workspaces` returns an array containing the default workspace instead of `[]`
- `GET /api/v1/workspaces/active` returns the default workspace's ID instead of 404
- The `.workspaces.json` file is written to disk with the default workspace

Auto-provisioning only occurs when the workspace list is empty. If one or more workspaces already exist, no additional workspace is created, and existing data is preserved.

The server logs an informational message when auto-provisioning occurs: `"No workspaces found; created default workspace 'hnotes'"`

## Notes

- Workspace names are unique (case-insensitive comparison).
- Deleting a workspace does **not** delete any files on disk.
- Deleting a workspace **automatically clears** the active workspace preference if the deleted workspace was active. This avoids dangling references.
- `root_path` values containing `..` path segments are rejected (400 Bad Request) as a defense against path traversal.
- The `created_at` field is a Unix epoch timestamp (seconds) set at creation time.
- The `id` field is a UUID v4 generated at creation time.
- The `settings` field is a free-form `HashMap<String, String>` for workspace-specific preferences like theme selection.

## Frontend API Client

The frontend workspace API client (`frontend/src/api/workspace.ts`) provides typed methods for all workspace endpoints:

### `getWorkspaces(): Promise<Workspace[]>`
Fetches all workspaces. Corresponds to `GET /api/v1/workspaces`.

### `getActiveWorkspace(): Promise<ActiveWorkspace>`
Fetches the active workspace preference. Corresponds to `GET /api/v1/workspaces/active`.

### `setActiveWorkspace(workspaceId: string): Promise<void>`
Sets the active workspace. Corresponds to `PUT /api/v1/workspaces/active`.

### `createWorkspace(name: string, rootPath: string, settings?: Record<string, string>): Promise<Workspace>`
Creates a new workspace. Corresponds to `POST /api/v1/workspaces`.

- `name` — Display name for the workspace.
- `rootPath` — Root directory path for the workspace's notes.
- `settings` — Optional key-value settings (e.g., `{ theme: 'dark' }`).

Returns the created `Workspace` object with server-assigned `id` and `created_at`.

### `updateWorkspace(id: string, updates: UpdateWorkspaceRequest): Promise<Workspace>`
Partially updates an existing workspace. Corresponds to `PUT /api/v1/workspaces/{id}`.

- `id` — UUID of the workspace to update.
- `updates` — Object with optional `name`, `root_path`, and/or `settings` fields. Only provided fields are updated.

Returns the updated `Workspace` object.

### `deleteWorkspace(id: string): Promise<void>`
Deletes a workspace by ID. Corresponds to `DELETE /api/v1/workspaces/{id}`.

- `id` — UUID of the workspace to delete.

Resolves successfully on 204 No Content. Throws `ApiRequestError` on 404 (workspace not found).

## Frontend Store Actions (Goal 16e)

The workspace store (`frontend/src/stores/workspaceStore.svelte.ts`) exposes these CRUD actions:

### `createWorkspace(name: string, rootPath: string, options?: { setActive?: boolean; settings?: Record<string, string> }): Promise<Workspace>`
Creates a workspace via the API, refreshes the workspace list from the backend, and optionally sets the new workspace as active.

- `options.setActive` — Default `true`. When true, the new workspace becomes active and triggers a tree reload. When false, the workspace is created but the active workspace does not change.
- `options.settings` — Optional settings passed to the API.

### `updateWorkspace(id: string, updates: UpdateWorkspaceRequest): Promise<Workspace>`
Updates a workspace via the API, refreshes the workspace list. If the updated workspace is the active one, triggers a tree reload with the updated root path.

### `deleteWorkspace(id: string): Promise<void>`
Deletes a workspace via the API, refreshes the workspace list. If the deleted workspace was the active one, falls back to the first remaining workspace (or null if the list is empty) and triggers a tree reload. If the deleted workspace was not active, the active workspace stays the same and no tree reload occurs.

All store mutation actions always refresh the full workspace list from `GET /api/v1/workspaces` after the API call, rather than appending/removing locally, to avoid stale state.

## Changelog

### v0.7.45 — Frontend workspace CRUD API layer (Goal 16e)

- Added `createWorkspace()`, `updateWorkspace()`, and `deleteWorkspace()` API methods to `frontend/src/api/workspace.ts`.
- Added `CreateWorkspaceRequest` and `UpdateWorkspaceRequest` types to `frontend/src/types/index.ts`.
- Added `createWorkspace`, `updateWorkspace`, and `deleteWorkspace` store actions to `frontend/src/stores/workspaceStore.svelte.ts`:
  - Store `createWorkspace` accepts `options.setActive` (default `true`) to optionally avoid switching active workspace.
  - Store `updateWorkspace` triggers tree reload only when the updated workspace is the active one.
  - Store `deleteWorkspace` falls back to the first remaining workspace when deleting the active workspace.
  - All store mutation actions refresh the full workspace list from the backend after the API call.
- Added 11 unit tests covering API methods and store actions.

### v0.7.4 — Round 1 critique fix (Goal 16d)

- **[P2-001]** Auto-provision persist now logs warnings instead of silently discarding errors. If `serde_json::to_string_pretty` fails during auto-provisioning, a `"Failed to serialize auto-provisioned config"` warning is logged. If `tokio::fs::write` fails, a `"Failed to persist auto-provisioned default workspace"` warning is logged. Previously both errors were silently discarded, which could cause in-memory/disk state divergence and broken workspace identity on restart.

### v0.7.3 — Auto-provision default workspace on first run

- Added auto-provisioning: when `WorkspaceManager::new()` finds an empty workspace list, it creates a default workspace with name `"hnotes"`, root path `"Documents"`, sets it as the active workspace, and persists the config to disk.
- Added named constants `DEFAULT_WORKSPACE_NAME` (`"hnotes"`) and `DEFAULT_WORKSPACE_ROOT_PATH` (`"Documents"`) in `src/workspaces/mod.rs`.
- Server logs an informational message when auto-provisioning: `"No workspaces found; created default workspace 'hnotes'"`.
- Existing workspaces are never overwritten — auto-provisioning only triggers when the workspace list is empty.

### v0.7.2 — Round 1 critique fixes

- **[P1-001]** AppError now preserves safe user-facing messages for 4xx responses. Handler validation messages (e.g., "Workspace name cannot be empty", "Theme not found", "Tag name cannot be empty") are passed through to the response body verbatim when provided via `AppError::user()`. 5xx errors always use generic messages. Backward-compatible: existing code paths using `AppError::new()` or `From<io::Error>` continue to use sanitized generic messages.
- **[P2-001]** Deleting the active workspace now automatically clears the `active_workspace_id` preference, preventing a dangling reference. Previously, `GET /workspaces/active` would return 200 with a pointer to a deleted workspace; it now correctly returns 404.
- **[P2-002]** All clippy warnings with `-D warnings` resolved: added `#[allow(dead_code)]` to `ThemeManager::from_config` (matching `WorkspaceManager::from_config`), replaced `io::Error::new(ErrorKind::Other, ...)` with `io::Error::other(...)`, fixed `&PathBuf` → `&Path`, `&*guard` → `&guard`, `or_insert_with(HashSet::new)` → `or_default()`, `map_or(false, ...)` → `is_some_and(...)`, `collapsible_if`, and `collapsible_str_replace`.