**Consolidated from**: workspace_api.md, workspace_switcher.md, workspace_settings_section.md, workspace_integration.md
**Last updated**: 2026-04-30

# Workspace System

## Overview

The workspace system allows users to manage multiple named workspaces in the hnotes application, each with its own display name, root path, and optional settings. Workspaces scope all file operations (file tree, note CRUD) to a root directory, so switching workspaces changes the entire note context. The active workspace preference is persisted to both the backend and localStorage for cross-device and cross-session consistency.

Workspace root paths are **absolute** (e.g., `/home/user/MyNotes`). The backend validates them to exist as directories on creation and blocks nested/overlapping workspace roots. There is **no auto-provisioning** — the server starts with zero workspaces and the user creates their own.

Note: The frontend currently uses path-prefixing (`joinWorkspacePath`) to scope notes. This is being replaced with direct `?root=<absolute_path>` query parameters in the `frontend-workspace-revamp` goal. Until that ships, the integration sections below describe the current path-prefixing model.

---

## Backend API

The Workspace API provides endpoints for managing named workspaces and an active workspace preference. Each workspace has a display name, root path, optional settings, and a unique ID. The active workspace preference allows the frontend to persist the selected workspace across sessions and devices.

All workspace data is persisted in a single JSON file (`data/.workspaces.json`) that contains both the workspace list and the active preference.

### Endpoints

#### List Workspaces

`GET /api/v1/workspaces`

Returns all workspaces as a JSON array.

**Response** `200 OK`:

```json
[
  {
    "id": "a1b2c3d4-...",
    "name": "Personal",
    "root_path": "/Documents",
    "settings": { "theme": "dark" },
    "created_at": 1713945600
  }
]
```

Returns an empty array `[]` when no workspaces exist.

#### Create Workspace

`POST /api/v1/workspaces`

Creates a new workspace with the given name, root path, and optional settings.

**Request Body**:

```json
{
  "name": "Personal",
  "root_path": "/Documents",
  "settings": { "theme": "dark" }
}
```

The `settings` field is optional and defaults to an empty object.

**Response** `201 Created`:

```json
{
  "id": "a1b2c3d4-...",
  "name": "Personal",
  "root_path": "/Documents",
  "settings": { "theme": "dark" },
  "created_at": 1713945600
}
```

**Error Responses**:

- `400 Bad Request` — `name` or `root_path` is empty or whitespace-only, `root_path` is not absolute (must start with `/`), `root_path` does not exist or is not a directory, or `root_path` is inside or contains an existing workspace root.
- `409 Conflict` — A workspace with the same name (case-insensitive) already exists.

#### Update Workspace

`PUT /api/v1/workspaces/{id}`

Partially updates an existing workspace. Any of `name`, `root_path`, or `settings` may be provided.

**Request Body**:

```json
{
  "name": "Renamed Workspace",
  "settings": { "theme": "light", "font": "serif" }
}
```

All fields are optional; only provided fields are updated.

**Response** `200 OK`:

```json
{
  "id": "a1b2c3d4-...",
  "name": "Renamed Workspace",
  "root_path": "/Documents",
  "settings": { "theme": "light", "font": "serif" },
  "created_at": 1713945600
}
```

**Error Responses**:

- `400 Bad Request` — `name` or `root_path` is provided but empty, `root_path` is not absolute, `root_path` does not exist or is not a directory, or updated `root_path` overlaps with an existing workspace root.
- `404 Not Found` — Workspace with the given `id` does not exist.
- `409 Conflict` — Updated name conflicts with an existing workspace name (case-insensitive).

#### Delete Workspace

`DELETE /api/v1/workspaces/{id}`

Deletes a workspace by ID. **Does not delete files on disk.** If the deleted workspace is the currently active workspace, the active workspace preference is automatically cleared (set to `null`), so subsequent calls to `GET /workspaces/active` will return 404.

**Response** `204 No Content` — Workspace deleted successfully.

**Error Responses**:

- `404 Not Found` — Workspace with the given `id` does not exist.

#### Get Active Workspace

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

#### Set Active Workspace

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

### Persistence

Workspaces and the active preference are stored in `data/.workspaces.json`:

```json
{
  "workspaces": [
    {
      "id": "a1b2c3d4-...",
      "name": "Personal",
      "root_path": "/Documents",
      "settings": { "theme": "dark" },
      "created_at": 1713945600
    }
  ],
  "active_workspace_id": "a1b2c3d4-..."
}
```

Data persists across server restarts. If the file does not exist on startup, an empty configuration is used.

### Auto-Provisioning (Removed in v0.11.0)

Auto-provisioning of a default workspace was removed. The server starts with zero workspaces. The user creates workspaces explicitly through the Settings → Workspaces UI or the WorkspaceSwitcher. The frontend `EmptyWorkspaceCTA` component guides new users to create their first workspace. Previously, a default workspace named `"hnotes"` with root path `"Documents"` was auto-created on first startup.

### Backend Notes

- Workspace names are unique (case-insensitive comparison).
- Deleting a workspace does **not** delete any files on disk.
- Deleting a workspace **automatically clears** the active workspace preference if the deleted workspace was active. This avoids dangling references.
- `root_path` must be an absolute path (starts with `/`) and must exist as a directory. Invalid paths (relative, nonexistent, nested in or containing another workspace root) are rejected with 400 Bad Request.
- Validation uses `std::fs::canonicalize()` to resolve symlinks and verify directory existence.
- The `created_at` field is a Unix epoch timestamp (seconds) set at creation time.
- The `id` field is a UUID v4 generated at creation time.
- The `settings` field is a free-form `HashMap<String, String>` for workspace-specific preferences like theme selection.

---

## Frontend Components

### Types

#### Workspace

```ts
interface Workspace {
  id: string;
  name: string;
  root_path: string;
  settings: Record<string, string>;
  created_at: number;
}
```

| Field        | Type                   | Description                                           |
| ------------ | ---------------------- | ----------------------------------------------------- |
| `id`         | string                 | Unique workspace identifier (UUID)                    |
| `name`       | string                 | Human-readable workspace name (displayed in switcher) |
| `root_path`  | string                 | Root directory path for the workspace's notes         |
| `settings`   | Record<string, string> | Workspace-specific settings (reserved for future use) |
| `created_at` | number                 | Unix timestamp of workspace creation                  |

#### ActiveWorkspace

```ts
interface ActiveWorkspace {
  workspace_id: string | null;
}
```

| Field          | Type           | Description                                          |
| -------------- | -------------- | ---------------------------------------------------- |
| `workspace_id` | string \| null | ID of the active workspace, or `null` if none is set |

### Frontend API Client

**Location**: `frontend/src/api/workspace.ts`

#### Read-only Methods (Switcher era)

| Function                 | Method | Endpoint                    | Description                                                |
| ------------------------ | ------ | --------------------------- | ---------------------------------------------------------- |
| `getWorkspaces()`        | GET    | `/api/v1/workspaces`        | Fetch all workspaces; returns `Workspace[]`                |
| `getActiveWorkspace()`   | GET    | `/api/v1/workspaces/active` | Get active workspace preference; returns `ActiveWorkspace` |
| `setActiveWorkspace(id)` | PUT    | `/api/v1/workspaces/active` | Set active workspace; body: `{workspace_id: string}`       |

All functions use the shared `request<T>()` wrapper from `@api/client` with automatic 10 s timeout and `ApiRequestError` for non-200 responses.

#### CRUD Methods (Goal 16e)

##### `createWorkspace(name: string, rootPath: string, settings?: Record<string, string>): Promise<Workspace>`

Creates a new workspace. Corresponds to `POST /api/v1/workspaces`.

- `name` — Display name for the workspace.
- `rootPath` — Root directory path for the workspace's notes.
- `settings` — Optional key-value settings (e.g., `{ theme: 'dark' }`).

Returns the created `Workspace` object with server-assigned `id` and `created_at`.

##### `updateWorkspace(id: string, updates: UpdateWorkspaceRequest): Promise<Workspace>`

Partially updates an existing workspace. Corresponds to `PUT /api/v1/workspaces/{id}`.

- `id` — UUID of the workspace to update.
- `updates` — Object with optional `name`, `root_path`, and/or `settings` fields. Only provided fields are updated.

Returns the updated `Workspace` object.

##### `deleteWorkspace(id: string): Promise<void>`

Deletes a workspace by ID. Corresponds to `DELETE /api/v1/workspaces/{id}`.

- `id` — UUID of the workspace to delete.

Resolves successfully on 204 No Content. Throws `ApiRequestError` on 404 (workspace not found).

### Workspace Store

**Location**: `frontend/src/stores/workspaceStore.svelte.ts`

#### Reactive State

| Getter                   | Type                | Description                                |
| ------------------------ | ------------------- | ------------------------------------------ |
| `getWorkspaces()`        | `Workspace[]`       | List of all workspaces from backend        |
| `getActiveWorkspaceId()` | `string \| null`    | Currently active workspace ID              |
| `getActiveWorkspace()`   | `Workspace \| null` | Full workspace object for the active ID    |
| `isLoading()`            | `boolean`           | Whether workspace data is being loaded     |
| `isInitialized()`        | `boolean`           | Whether `initWorkspaces()` has been called |

#### Read-only Actions (Switcher era)

| Function                 | Signature                       | Description                                                                                           |
| ------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `initWorkspaces()`       | `() => Promise<void>`           | Load workspaces and determine active workspace on app mount                                           |
| `setActiveWorkspace(id)` | `(id: string) => Promise<void>` | Change the active workspace (validates ID against workspace list; warns and returns if ID is unknown) |
| `resetStore()`           | `() => void`                    | Reset all state (for test isolation)                                                                  |

#### CRUD Actions (Goal 16e)

##### `createWorkspace(name: string, rootPath: string, options?: { setActive?: boolean; settings?: Record<string, string> }): Promise<Workspace>`

Creates a workspace via the API, refreshes the workspace list from the backend, and optionally sets the new workspace as active.

- `options.setActive` — Default `true`. When true, the new workspace becomes active and triggers a tree reload. When false, the workspace is created but the active workspace does not change.
- `options.settings` — Optional settings passed to the API.

##### `updateWorkspace(id: string, updates: UpdateWorkspaceRequest): Promise<Workspace>`

Updates a workspace via the API, refreshes the workspace list. If the updated workspace is the active one, triggers a tree reload with the updated root path.

##### `deleteWorkspace(id: string): Promise<void>`

Deletes a workspace via the API, refreshes the workspace list. If the deleted workspace was the active one, falls back to the first remaining workspace (or null if the list is empty) and triggers a tree reload. If the deleted workspace was not active, the active workspace stays the same and no tree reload occurs.

All store mutation actions always refresh the full workspace list from `GET /api/v1/workspaces` after the API call, rather than appending/removing locally, to avoid stale state.

#### Active Workspace Priority (initWorkspaces)

When `initWorkspaces()` runs, it determines the active workspace using this fallback chain:

1. **Backend preference**: `GET /api/v1/workspaces/active` — if it returns a `workspace_id`, use it
2. **localStorage fallback**: `localStorage.getItem('hnotes:active_workspace')` — if the backend returns 404, read from localStorage. The stored ID is validated against the fetched workspace list; if it doesn't match any workspace (e.g., workspace was deleted on another device), the fallback chain continues to the next option.
3. **First workspace**: If neither backend nor localStorage has a value, use the first workspace from the fetched list

After setting the active workspace, the store always persists to both localStorage (`hnotes:active_workspace`) and the backend (`PUT /api/v1/workspaces/active`) for consistency.

#### Persistence

| Storage      | Key                       | Read On                                                | Write On                      |
| ------------ | ------------------------- | ------------------------------------------------------ | ----------------------------- |
| localStorage | `hnotes:active_workspace` | Backend 404 fallback                                   | Every active workspace change |
| Backend      | `PUT /workspaces/active`  | `initWorkspaces()` reads from `GET /workspaces/active` | Every active workspace change |

localStorage writes use `safeSetItem()` to silently handle errors (Safari private mode, quota exceeded).

#### Guard: Double-Init Prevention

`initWorkspaces()` checks an `initialized` flag and returns early if already called. The flag is only set after successful workspace fetch, so if the fetch fails (network error), `initWorkspaces()` can be called again to retry. This prevents duplicate API calls during React strict mode or HMR while allowing recovery from transient failures.

#### applyWorkspaceChange(workspace) (Goal 16c)

Internal function called on workspace change. Updates file tree root, note stores' workspace roots, clears note selection, and triggers tree reload:

```
applyWorkspaceChange(workspace)
  ├── setCurrentRootPath(rootPath)    → fileTree store
  ├── setViewerWorkspaceRoot(rootPath) → noteViewer store
  ├── setEditorWorkspaceRoot(rootPath) → noteEditor store
  ├── clearSelection()                → selectedNote store
  └── loadTree(rootPath)              → API GET /files?root={rootPath}
```

- `initWorkspaces()`: After determining the active workspace (from backend, localStorage, or first workspace), calls `applyWorkspaceChange()`.
- `setActiveWorkspace(id)`: After updating state, calls `applyWorkspaceChange()`.

### Workspace Switcher Component

**Location**: `src/components/WorkspaceSwitcher.svelte`

#### Props

None — the component reads directly from the workspace store.

#### User-Facing Behavior

1. **Default state**: Shows the active workspace name in uppercase with a dropdown arrow
2. **Click**: Opens a dropdown listing all workspace names
3. **Active indicator**: The currently active workspace shows a checkmark (✓) and is highlighted in bold blue
4. **Select**: Clicking a different workspace closes the dropdown and switches the active workspace
5. **Re-click active**: Clicking the already-active workspace closes the dropdown without making an API call
6. **Click outside**: Clicking the overlay closes the dropdown without changing selection

#### Keyboard Accessibility

| Key         | Context                | Action                                           |
| ----------- | ---------------------- | ------------------------------------------------ |
| `ArrowDown` | Dropdown open          | Move focus to next workspace (wraps to first)    |
| `ArrowUp`   | Dropdown open          | Move focus to previous workspace (wraps to last) |
| `Home`      | Dropdown open          | Move focus to first workspace                    |
| `End`       | Dropdown open          | Move focus to last workspace                     |
| `Escape`    | Dropdown open          | Close dropdown                                   |
| `Enter`     | Workspace item focused | Select workspace                                 |
| `Space`     | Workspace item focused | Select workspace                                 |

When the dropdown opens, the active workspace item receives focus automatically. If no workspace is active, the first item receives focus.

#### ARIA Attributes

| Attribute                       | Element                   | Description                                   |
| ------------------------------- | ------------------------- | --------------------------------------------- |
| `aria-label="Switch workspace"` | Trigger button            | Screen reader label                           |
| `aria-expanded`                 | Trigger button            | Reflects dropdown open/closed state           |
| `aria-haspopup="listbox"`       | Trigger button            | Indicates popup behavior                      |
| `role="listbox"`                | Dropdown `<ul>`           | Lists workspace options                       |
| `role="option"`                 | Each workspace `<button>` | Individual workspace option                   |
| `aria-selected`                 | Active workspace item     | Marks the currently selected workspace        |
| `id="workspace-option-{index}"` | Each workspace `<button>` | Unique ID for DOM focus management            |
| `tabindex="-1"`                 | Each workspace `<button>` | Allows programmatic focus via `focusOption()` |

When the dropdown opens, DOM focus moves to the active workspace item (or first item if none is active). Arrow keys move focus between option buttons; the trigger button's `onkeydown` bubbles from the focused option.

#### Visual Design

- Uppercase, bold, letter-spaced workspace name in the FileTree header
- Dropdown with subtle shadow and rounded corners
- Active workspace highlighted in bold blue with ✓ checkmark
- Hover state with subtle background highlight
- Focus-visible outline for keyboard navigation
- Max-width 120px with text-overflow ellipsis for long workspace names

#### App.svelte Integration

`initWorkspaces()` is called during `onMount`, after `initTheme()` and before `initRouter()`:

```ts
onMount(() => {
  async function init() {
    await initTheme();
    await initWorkspaces();
    initRouter();
    // ... deep link handling
  }
  init();
  return () => destroyRouter();
});
```

#### FileTree.svelte Integration

The `<WorkspaceSwitcher>` component is rendered in the FileTree header, replacing the static "Notes" title text. It appears on the left side of the header, with action buttons (ThemeToggle, Settings, Refresh, New) on the right:

```svelte
<div class="tree-header">
  <WorkspaceSwitcher />
  <div class="tree-actions">
    <ThemeToggle />
    <button ... title="Settings">⚙️</button>
    <button ... title="Refresh">🔄</button>
    <!-- new menu button -->
  </div>
</div>
```

The `WorkspaceSwitcher` is imported from `@components/WorkspaceSwitcher.svelte`. The previous `<span class="tree-title">Notes</span>` and its `.tree-title` CSS rule have been removed.

### Workspace Settings Section Component

**Location**: `src/components/WorkspaceSection.svelte`

**Feature**: Goal 16f — Frontend Workspace Settings Section

No props — reads from and writes to the workspace store directly.

**Store Dependencies:**

- `@stores/workspaceStore.svelte` — `getWorkspaces`, `getActiveWorkspaceId`, `setActiveWorkspace`, `createWorkspace`, `updateWorkspace`, `deleteWorkspace`
- `@stores/toast.svelte` — `showToast` for success/error notifications

**Components Used:**

- `ConfirmModal.svelte` — for delete confirmation (destructive action)

#### Features

##### Workspace List

- Displays all workspaces with name, root path, and "Active" badge
- Clicking a workspace sets it as active (triggers tree reload + note clear)
- Keyboard accessible: Enter/Space to activate, Tab to navigate
- Edit (✏️) and Delete (🗑️) buttons per workspace

##### Create Workspace

- "+ Create Workspace" button at the bottom of the list
- Opens inline form with Name and Root Path fields
- Root path auto-populates from name (lowercase, spaces→hyphens, special chars stripped)
- Root path can be manually overridden
- Validates: name required (max 100 chars), root path required, duplicate names rejected
- Creates workspace without setting it as active (per goal spec)

##### Edit Workspace

- Clicking Edit on a workspace pre-fills the form with current name and root path
- Saves via `updateWorkspace()` store action
- If the updated workspace is active, triggers a tree reload

##### Delete Workspace

- Clicking Delete opens a ConfirmModal: "Are you sure you want to delete workspace '{name}'? This will not delete notes on disk."
- On confirm, calls `deleteWorkspace()` from the store
- If the deleted workspace was active, the store auto-falls back to the first remaining workspace
- Success/error shown via toast notification

##### Theme Support

- All colors use CSS custom properties (`var(--color-*)` consistent with AppearanceSection)

#### Section Registration

Registered in `FileTree.svelte` during mount:

```typescript
registerSection({
  id: "workspaces",
  label: "Workspaces",
  icon: "📁",
  component: () => import("@components/WorkspaceSection.svelte"),
});
```

#### Auto-Population Logic

The `nameToRootPath()` function converts a workspace name to a default root path:

- Trim whitespace
- Lowercase
- Replace spaces with hyphens
- Remove non-alphanumeric characters (except hyphens)
- Collapse consecutive hyphens
- Strip leading/trailing hyphens

Examples:

- `"My Workspace"` → `"my-workspace"`
- `"Personal Notes"` → `"personal-notes"`
- `"Special!@#Chars"` → `"specialchars"`

The auto-population only activates when creating a new workspace, and only when the root path field matches the previous auto-generated value (i.e., the user hasn't manually edited it).

---

## Integration Guide

### Path Scoping

Each workspace has a `root_path` (e.g., `/Documents`). Frontend path scoping works by stripping leading slashes from the root path and prepending it as a path prefix to all note API calls. For example:

- If `root_path = "/Documents"` and the user opens `notes/hello.md`, the API call becomes `GET /api/v1/notes/Documents/notes/hello.md`.
- If no workspace is active (root path is empty), paths are sent unchanged — `GET /api/v1/notes/notes/hello.md`.

### `joinWorkspacePath(workspaceRoot, relativePath)`

Strips leading **and trailing** slashes from `workspaceRoot` and joins with `relativePath` using `/`:

| workspaceRoot   | relativePath       | Result                         |
| --------------- | ------------------ | ------------------------------ |
| `"/Documents"`  | `"notes/hello.md"` | `"Documents/notes/hello.md"`   |
| `"workspace-a"` | `"notes/hello.md"` | `"workspace-a/notes/hello.md"` |
| `""`            | `"notes/hello.md"` | `"notes/hello.md"`             |
| `"/"`           | `"notes/hello.md"` | `"notes/hello.md"`             |

### Modified API Functions

| Function                                 | New Signature            | Behavior                                                                 |
| ---------------------------------------- | ------------------------ | ------------------------------------------------------------------------ |
| `getFileTree(rootPath?)`                 | `rootPath?: string`      | Sends `GET /files?root={rootPath}` when provided, `GET /files` otherwise |
| `getNote(path, workspaceRoot?)`          | `workspaceRoot?: string` | Prefixes path with workspace root                                        |
| `createNote(data, workspaceRoot?)`       | `workspaceRoot?: string` | Prefixes `data.path` with workspace root                                 |
| `updateNote(path, data, workspaceRoot?)` | `workspaceRoot?: string` | Prefixes path with workspace root                                        |
| `deleteNote(path, workspaceRoot?)`       | `workspaceRoot?: string` | Prefixes path with workspace root                                        |
| `moveNote(data, workspaceRoot?)`         | `workspaceRoot?: string` | Prefixes both `old_path` and `new_path`                                  |

All functions default `workspaceRoot` to `undefined`, preserving backward compatibility.

### Store Integration Changes

#### `fileTree.svelte.ts`

- **`currentRootPath`**: New `$state<string>('')` tracking the active workspace's stripped root path.
- **`getCurrentRootPath()`**: Returns current root path.
- **`setCurrentRootPath(rootPath)`**: Sets the current root path.
- **`loadTree(rootPath?)`**: New function that fetches the tree from `GET /files?root={rootPath}`. `refreshTree()` now calls `loadTree(currentRootPath || undefined)`.
- All CRUD operations (`createNewNote`, `createNewFolder`, `deleteNode`, `moveNode`) now pass `currentRootPath || undefined` as the `workspaceRoot` parameter.

#### `noteViewer.svelte.ts`

- **`workspaceRoot`**: New `$state<string>('')` tracking the workspace root for note loading.
- **`getWorkspaceRoot()`** / **`setWorkspaceRoot(root)`**: Get/set the workspace root.
- **`loadNote(path)`**: Now passes `workspaceRoot || undefined` to `getNote()`.
- **`resetStore()`**: Also resets `workspaceRoot`.

#### `noteEditor.svelte.ts`

- **`workspaceRoot`**: New `$state<string>('')` tracking the workspace root for save operations.
- **`getWorkspaceRoot()`** / **`setWorkspaceRoot(root)`**: Get/set the workspace root.
- **`editingWorkspaceRoot`**: `$state<string>('')` — the workspace root captured at `startEditing()` time. When a workspace switch occurs while a note is being edited, `workspaceRoot` is immediately updated to the new root, but `switchNote()` and `stopEditing()` use `editingWorkspaceRoot` (saved into a local `savedWorkspaceRoot` before clearing state) so that `flushSavedNote` targets the workspace where the note was originally loaded, not the newly-switched workspace (P1-038 race condition fix).
- `flushSavedNote(path, content, modifiedTime, savedWorkspaceRoot)` takes a `savedWorkspaceRoot` parameter (captured from `editingWorkspaceRoot` before state is cleared) rather than reading the reactive `workspaceRoot`. This prevents saving to the wrong workspace when a workspace switch has already changed `workspaceRoot`.
- `saveNote`, `forceOverwrite`, `reloadNote` all pass `workspaceRoot || undefined` to `updateNote()` / `getNote()` (these are called while the user is actively editing, so the current `workspaceRoot` is correct).
- **`startEditing(path, content, modifiedTime)`**: Captures the current `workspaceRoot` into `editingWorkspaceRoot` at load time, so that subsequent `switchNote`/`stopEditing` flush operations target the correct workspace even after a workspace switch.
- **`resetStore()`**: Also resets `workspaceRoot` and `editingWorkspaceRoot`.

#### `selectedNote.svelte.ts`

No changes — `clearSelection()` is called by `applyWorkspaceChange()` in the workspace store.

### App.svelte Changes

- Added `import { initWorkspaces } from '@stores/workspaceStore.svelte'`.
- `onMount` now calls `await initWorkspaces()` after `await initTheme()`, before `initRouter()`.
- Note: The `onMount` callback is no longer `async` — it uses `.then()` chaining to avoid Svelte type errors with `async onMount`.

### UI Behavior

1. **On app load**: `initWorkspaces()` fetches the workspace list, determines the active workspace, and calls `applyWorkspaceChange()` which loads the tree for that workspace's root.
2. **On workspace switch**: `setActiveWorkspace()` updates state, persists to backend/localStorage, and calls `applyWorkspaceChange()` which reloads the tree and clears the note selection.
3. **On note CRUD**: All note operations (create, read, update, delete, move) automatically scope paths to the active workspace root.
4. **No workspace selected**: If no workspace is active, root path is empty string, which converts to `undefined` — all APIs work as before with global scope.

---

## Design Decisions

1. **Backend file persistence (`data/.workspaces.json`)**: All workspace data (list + active preference) is stored in a single JSON file for simplicity. If the file doesn't exist at startup, an empty configuration is used (zero workspaces).

2. **No auto-provisioning**: Removed in v0.11.0. Server starts with zero workspaces. The frontend guides users to create their first workspace. This avoids creating files the user didn't ask for and gives full control over workspace location.

3. **Active workspace dual persistence**: The active workspace is persisted to both the backend API and localStorage. On init, the backend preference takes priority; localStorage serves as a fallback for the 404 case. This provides cross-device consistency (via backend) and cross-session consistency (via localStorage).

4. **Double-init guard**: `initWorkspaces()` uses an `initialized` flag that is only set after a successful fetch, allowing retries on transient failures while preventing duplicate calls during React strict mode or HMR.

5. **Absolute path requirement**: `root_path` must be an absolute path (starts with `/`) and must exist as a directory. Validated via `std::fs::canonicalize()`. Nested/overlapping workspace roots are blocked at creation and update time with descriptive error messages.

6. **Delete clears active reference**: Deleting the active workspace automatically clears the `active_workspace_id` preference on the backend (preventing a dangling reference). On the frontend store, `deleteWorkspace` falls back to the first remaining workspace.

7. **Store actions refresh full list**: All store mutation actions (`createWorkspace`, `updateWorkspace`, `deleteWorkspace`) refresh the full workspace list from `GET /api/v1/workspaces` after the API call, rather than locally appending/removing, to avoid stale state.

8. **`editingWorkspaceRoot` race condition fix (P1-038)**: The note editor captures `workspaceRoot` at `startEditing()` time into `editingWorkspaceRoot`. `switchNote()` and `stopEditing()` read this into a local `savedWorkspaceRoot` before clearing state, and pass it to `flushSavedNote()`. This prevents saving to the wrong workspace when a workspace switch changes the reactive `workspaceRoot` before the old note's unsaved changes can be flushed.

9. **Trailing slash handling (P2-039)**: `joinWorkspacePath` strips both leading and trailing slashes from `workspaceRoot`, preventing malformed paths like `workspace-a/notes/hello.md` when the root has a trailing slash.

10. **Workspace switcher keyboard accessibility**: The dropdown follows the WAI-ARIA listbox pattern with ArrowUp/Down/Home/End navigation, auto-focus on the active item, and proper ARIA attributes (`role="listbox"`, `role="option"`, `aria-selected`, `aria-haspopup`).

11. **Workspace settings auto-population**: The `nameToRootPath()` function auto-derives a root path from the workspace name, but only when the root path field still matches the previous auto-generated value (i.e., the user hasn't manually edited it).

12. **AppError safe messages (P1-001)**: `AppError` preserves safe user-facing messages for 4xx responses via `AppError::user()`. 5xx errors always use generic messages.

13. **Auto-provision persistence warnings (P2-001)**: If serialization or disk write fails during auto-provisioning, warnings are logged instead of silently discarding errors, preventing in-memory/disk state divergence.

---

## Tests

### Workspace Switcher Era (Goals 16b/16d/17)

| Test File                                  | Tests | Coverage                                                                                                                                                                                                                                         |
| ------------------------------------------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/api/workspace.test.ts`                | 10    | All 3 API functions: success, empty responses, error handling                                                                                                                                                                                    |
| `src/stores/workspaceStore.test.ts`        | 22    | Initial state, initWorkspaces priority chain (backend → localStorage → first), localStorage validation (stale ID), initWorkspaces failure retry, double-init guard, setActiveWorkspace persistence, setActiveWorkspace ID validation, resetStore |
| `src/components/WorkspaceSwitcher.test.ts` | 22    | Rendering, dropdown toggle, workspace selection, keyboard navigation (ArrowUp/Down/Home/End/Escape/Enter/Space via `getKeyboardAction`), option ID derivation, active workspace highlighting, click-outside close                                |

**Subtotal: 54 workspace-related tests** (switcher era)

### Workspace CRUD (Goal 16e)

- 11 unit tests covering API methods (`createWorkspace`, `updateWorkspace`, `deleteWorkspace`) and store actions.

### Workspace Integration (Goal 16c)

New tests cover:

- **API client**: `joinWorkspacePath` path joining logic, `getFileTree` with/without root, all CRUD operations with `workspaceRoot` parameter
- **File tree store**: `getCurrentRootPath`, `setCurrentRootPath`, `loadTree` with/without root, CRUD operations pass root
- **Note viewer store**: `getWorkspaceRoot`, `setWorkspaceRoot`, `loadNote` passes root to `getNote`
- **Note editor store**: `getWorkspaceRoot`, `setWorkspaceRoot`, `resetStore` clears root
- **Workspace store**: `setActiveWorkspace` triggers `loadTree`, clears selection, sets root path in tree/viewer/editor stores; `initWorkspaces` with various scenarios calls `applyWorkspaceChange`

P2-040 added 9 additional tests: `saveNote`/`forceOverwrite`/`reloadNote` workspace root passthrough (7 tests) and P1-038 regression tests for `switchNote` and `stopEditing` using captured workspace root (2 tests).

---

## Changelog

### v0.7.46 — Workspace Settings Section (Goal 16f)

- Added `WorkspaceSection.svelte` settings section with workspace list, create, edit, and delete capabilities.
- `nameToRootPath()` auto-population of root path from workspace name.
- Registered as `workspaces` section in `FileTree.svelte`.

### v0.7.45 — Frontend workspace CRUD API layer (Goal 16e)

- Added `createWorkspace()`, `updateWorkspace()`, and `deleteWorkspace()` API methods to `frontend/src/api/workspace.ts`.
- Added `CreateWorkspaceRequest` and `UpdateWorkspaceRequest` types to `frontend/src/types/index.ts`.
- Added `createWorkspace`, `updateWorkspace`, and `deleteWorkspace` store actions to `frontend/src/stores/workspaceStore.svelte.ts`:
  - Store `createWorkspace` accepts `options.setActive` (default `true`) to optionally avoid switching active workspace.
  - Store `updateWorkspace` triggers tree reload only when the updated workspace is the active one.
  - Store `deleteWorkspace` falls back to the first remaining workspace when deleting the active workspace.
  - All store mutation actions refresh the full workspace list from the backend after the API call.
- Added 11 unit tests covering API methods and store actions.

### v0.7.44 — Goal 17: Render WorkspaceSwitcher in FileTree Header

| Change      | Description                                                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Import      | Added `WorkspaceSwitcher` import from `@components/WorkspaceSwitcher.svelte` in `FileTree.svelte`                                                                                                      |
| Rendering   | Replaced static `<span class="tree-title">Notes</span>` with `<WorkspaceSwitcher />` in the tree header. The switcher displays the active workspace name and provides a dropdown to switch workspaces. |
| CSS cleanup | Removed unused `.tree-title` CSS rule from `FileTree.svelte`                                                                                                                                           |
| Layout      | WorkspaceSwitcher appears on the left of the header, action buttons (ThemeToggle, Settings, Refresh, New) on the right — matching the existing `justify-content: space-between` flex layout            |

### v0.7.43 — Goal 16c: Workspace race condition fix, trailing slash fix, test coverage

- **P1-038**: Introduced `editingWorkspaceRoot` state variable captured at `startEditing()` time. `switchNote()` and `stopEditing()` now read `editingWorkspaceRoot` into a local `savedWorkspaceRoot` before clearing state, and pass it to `flushSavedNote()`. This fixes the race condition where `workspaceRoot` had already been changed to a new workspace by `applyWorkspaceChange()` before the old note's unsaved changes could be flushed to the correct workspace.
- **P2-039**: Updated `joinWorkspacePath` regex from `/^\/+/` to `/^\/+|\/+$/g` so that trailing slashes are also stripped from `workspaceRoot` (e.g., `workspace-a/` → `workspace-a`).
- **P2-040**: Added 9 new tests covering `saveNote`/`forceOverwrite`/`reloadNote` workspace root passthrough (7 tests) and P1-038 regression tests for `switchNote` and `stopEditing` using captured workspace root (2 tests).
- All 848 tests pass, svelte-check reports 0 errors.

### v0.7.42 — Goal 16c: Workspace-aware file tree and API integration

- Added `joinWorkspacePath()` utility to scope relative note paths with a workspace root.
- Updated all note CRUD API methods (`getNote`, `createNote`, `updateNote`, `deleteNote`, `moveNote`) to accept optional `workspaceRoot` parameter.
- Updated `getFileTree()` to accept optional `rootPath` parameter (sends as `?root=` query param).
- Added `currentRootPath` state to file tree store with `getCurrentRootPath()` / `setCurrentRootPath()` getters.
- Added `loadTree(rootPath?)` to file tree store; `refreshTree()` now delegates to `loadTree(currentRootPath)`.
- All file tree CRUD operations now pass workspace root to API calls.
- Added `workspaceRoot` state to note viewer and note editor stores with getters/setters.
- Workspace store now calls `applyWorkspaceChange()` on workspace init and switch, which:
  - Sets `currentRootPath` in file tree store
  - Sets `workspaceRoot` in note viewer and editor stores
  - Clears the note selection
  - Reloads the file tree scoped to the new workspace root
- App.svelte now calls `initWorkspaces()` on mount to bootstrap workspace-aware state.
- Added `Workspace` and `ActiveWorkspace` types to `types/index.ts` (previously missing).
- All 837 tests pass, svelte-check reports 0 errors.

### v0.7.41 — Round 24 Critique Fixes (historical)

| Critique ID | Fix                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1-031      | Added ArrowUp/ArrowDown/Home/End keyboard navigation to WorkspaceSwitcher dropdown, following the WAI-ARIA listbox pattern. DOM focus moves between option buttons on arrow key press. Added `focusedIndex` state and `focusOption()` method. Auto-focus active item when dropdown opens. Each option has `id="workspace-option-{index}"` and `tabindex="-1"` for programmatic focus management. |
| P1-032      | Added validation of localStorage workspace ID against fetched list in `initWorkspaces()`. If stored ID doesn't match any workspace (e.g., deleted on another device), falls through to first-workspace fallback instead of using the stale ID.                                                                                                                                                   |
| P2-033      | Replaced tautological test assertions (boolean literals, string equality checks) in `WorkspaceSwitcher.test.ts` with an extractable `getKeyboardAction()` pure function and substantive tests for all keyboard actions (ArrowUp/Down/Home/End/Escape/Enter/Space).                                                                                                                               |
| P2-034      | Updated documentation to accurately reflect that Workspace type validation is covered by API client and store tests, not by `index.test.ts`.                                                                                                                                                                                                                                                     |
| P2-035      | Added validation guard to `setActiveWorkspace()` that rejects unknown workspace IDs (console warning + early return). Prevents setting `activeWorkspaceId` to a value not in the workspace list.                                                                                                                                                                                                 |
| P2-037      | Moved `initialized = true` to after successful workspace fetch in `initWorkspaces()`. If fetch fails, `initialized` remains `false` and `initWorkspaces()` can be retried. Added try/catch around the entire init flow with appropriate logging.                                                                                                                                                 |

### v0.7.4 — Round 1 critique fix (Goal 16d) (historical)

- **[P2-001]** Auto-provision persist now logs warnings instead of silently discarding errors. If `serde_json::to_string_pretty` fails during auto-provisioning, a `"Failed to serialize auto-provisioned config"` warning is logged. If `tokio::fs::write` fails, a `"Failed to persist auto-provisioned default workspace"` warning is logged.
- **[P2-001]** Deleting the active workspace now automatically clears the `active_workspace_id` preference, preventing a dangling reference. Previously, `GET /workspaces/active` would return 200 with a pointer to a deleted workspace; it now correctly returns 404.

### v0.7.3 — Auto-provision default workspace on first run (historical)

- Added auto-provisioning: when `WorkspaceManager::new()` finds an empty workspace list, it creates a default workspace with name `"hnotes"`, root path `"Documents"`, sets it as the active workspace, and persists the config to disk.
- Added named constants `DEFAULT_WORKSPACE_NAME` (`"hnotes"`) and `DEFAULT_WORKSPACE_ROOT_PATH` (`"Documents"`) in `src/workspaces/mod.rs`.
- Server logs an informational message when auto-provisioning: `"No workspaces found; created default workspace 'hnotes'"`.
- Existing workspaces are never overwritten — auto-provisioning only triggers when the workspace list is empty.

### v0.7.2 — Round 1 critique fixes (historical)

- **[P1-001]** AppError now preserves safe user-facing messages for 4xx responses. Handler validation messages (e.g., "Workspace name cannot be empty", "Theme not found", "Tag name cannot be empty") are passed through to the response body verbatim when provided via `AppError::user()`. 5xx errors always use generic messages. Backward-compatible: existing code paths using `AppError::new()` or `From<io::Error>` continue to use sanitized generic messages.
- **[P2-002]** All clippy warnings with `-D warnings` resolved: added `#[allow(dead_code)]` to `ThemeManager::from_config` (matching `WorkspaceManager::from_config`), replaced `io::Error::new(ErrorKind::Other, ...)` with `io::Error::other(...)`, fixed `&PathBuf` → `&Path`, `&*guard` → `&guard`, `or_insert_with(HashSet::new)` → `or_default()`, `map_or(false, ...)` → `is_some_and(...)`, `collapsible_if`, and `collapsible_str_replace`.
