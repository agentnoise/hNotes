# Workspace Integration

## Overview

Goal 16c integrates workspace awareness into the file tree and note APIs so that all file operations are scoped to the active workspace's root directory. When the active workspace changes, the file tree reloads to the new root, the note selection is cleared, and all subsequent note CRUD operations are prefixed with the workspace root path.

## Architecture

### Path Scoping

Each workspace has a `root_path` (e.g., `/Documents`). Frontend path scoping works by stripping leading slashes from the root path and prepending it as a path prefix to all note API calls. For example:

- If `root_path = "/Documents"` and the user opens `notes/hello.md`, the API call becomes `GET /api/v1/notes/Documents/notes/hello.md`.
- If no workspace is active (root path is empty), paths are sent unchanged — `GET /api/v1/notes/notes/hello.md`.

### Data Flow

```
WorkspaceSwitcher → setActiveWorkspace(id)
  ↓
workspaceStore → applyWorkspaceChange(workspace)
  ├── setCurrentRootPath(rootPath)    → fileTree store
  ├── setViewerWorkspaceRoot(rootPath) → noteViewer store
  ├── setEditorWorkspaceRoot(rootPath) → noteEditor store
  ├── clearSelection()                → selectedNote store
  └── loadTree(rootPath)              → API GET /files?root={rootPath}
```

## API Client Changes

### `joinWorkspacePath(workspaceRoot, relativePath)`

Strips leading **and trailing** slashes from `workspaceRoot` and joins with `relativePath` using `/`:

| workspaceRoot | relativePath | Result |
|---------------|--------------|--------|
| `"/Documents"` | `"notes/hello.md"` | `"Documents/notes/hello.md"` |
| `"workspace-a"` | `"notes/hello.md"` | `"workspace-a/notes/hello.md"` |
| `""` | `"notes/hello.md"` | `"notes/hello.md"` |
| `"/"` | `"notes/hello.md"` | `"notes/hello.md"` |

### Modified Functions

| Function | New Signature | Behavior |
|----------|---------------|----------|
| `getFileTree(rootPath?)` | `rootPath?: string` | Sends `GET /files?root={rootPath}` when provided, `GET /files` otherwise |
| `getNote(path, workspaceRoot?)` | `workspaceRoot?: string` | Prefixes path with workspace root |
| `createNote(data, workspaceRoot?)` | `workspaceRoot?: string` | Prefixes `data.path` with workspace root |
| `updateNote(path, data, workspaceRoot?)` | `workspaceRoot?: string` | Prefixes path with workspace root |
| `deleteNote(path, workspaceRoot?)` | `workspaceRoot?: string` | Prefixes path with workspace root |
| `moveNote(data, workspaceRoot?)` | `workspaceRoot?: string` | Prefixes both `old_path` and `new_path` |

All functions default `workspaceRoot` to `undefined`, preserving backward compatibility.

## Store Changes

### `fileTree.svelte.ts`

- **`currentRootPath`**: New `$state<string>('')` tracking the active workspace's stripped root path.
- **`getCurrentRootPath()`**: Returns current root path.
- **`setCurrentRootPath(rootPath)`**: Sets the current root path.
- **`loadTree(rootPath?)`**: New function that fetches the tree from `GET /files?root={rootPath}`. `refreshTree()` now calls `loadTree(currentRootPath \|\| undefined)`.
- All CRUD operations (`createNewNote`, `createNewFolder`, `deleteNode`, `moveNode`) now pass `currentRootPath || undefined` as the `workspaceRoot` parameter.

### `noteViewer.svelte.ts`

- **`workspaceRoot`**: New `$state<string>('')` tracking the workspace root for note loading.
- **`getWorkspaceRoot()`** / **`setWorkspaceRoot(root)`**: Get/set the workspace root.
- **`loadNote(path)`**: Now passes `workspaceRoot || undefined` to `getNote()`.
- **`resetStore()`**: Also resets `workspaceRoot`.

### `noteEditor.svelte.ts`

- **`workspaceRoot`**: New `$state<string>('')` tracking the workspace root for save operations.
- **`getWorkspaceRoot()`** / **`setWorkspaceRoot(root)`**: Get/set the workspace root.
- **`editingWorkspaceRoot`**: `$state<string>('')` — the workspace root captured at `startEditing()` time. When a workspace switch occurs while a note is being edited, `workspaceRoot` is immediately updated to the new root, but `switchNote()` and `stopEditing()` use `editingWorkspaceRoot` (saved into a local `savedWorkspaceRoot` before clearing state) so that `flushSavedNote` targets the workspace where the note was originally loaded, not the newly-switched workspace (P1-038 race condition fix).
- `flushSavedNote(path, content, modifiedTime, savedWorkspaceRoot)` takes a `savedWorkspaceRoot` parameter (captured from `editingWorkspaceRoot` before state is cleared) rather than reading the reactive `workspaceRoot`. This prevents saving to the wrong workspace when a workspace switch has already changed `workspaceRoot`.
- `saveNote`, `forceOverwrite`, `reloadNote` all pass `workspaceRoot || undefined` to `updateNote()` / `getNote()` (these are called while the user is actively editing, so the current `workspaceRoot` is correct).
- **`startEditing(path, content, modifiedTime)`**: Captures the current `workspaceRoot` into `editingWorkspaceRoot` at load time, so that subsequent `switchNote`/`stopEditing` flush operations target the correct workspace even after a workspace switch.
- **`resetStore()`**: Also resets `workspaceRoot` and `editingWorkspaceRoot`.

### `workspaceStore.svelte.ts`

- **`applyWorkspaceChange(workspace)`**: New internal function called on workspace change. Updates file tree root, note stores' workspace roots, clears note selection, and triggers tree reload.
- `initWorkspaces()`: After determining the active workspace (from backend, localStorage, or first workspace), calls `applyWorkspaceChange()`.
- `setActiveWorkspace(id)`: After updating state, calls `applyWorkspaceChange()`.

### `selectedNote.svelte.ts`

No changes — `clearSelection()` is called by `applyWorkspaceChange()` in the workspace store.

## App.svelte Changes

- Added `import { initWorkspaces } from '@stores/workspaceStore.svelte'`.
- `onMount` now calls `await initWorkspaces()` after `await initTheme()`, before `initRouter()`.
- Note: The `onMount` callback is no longer `async` — it uses `.then()` chaining to avoid Svelte type errors with `async onMount`.

## UI Behavior

1. **On app load**: `initWorkspaces()` fetches the workspace list, determines the active workspace, and calls `applyWorkspaceChange()` which loads the tree for that workspace's root.
2. **On workspace switch**: `setActiveWorkspace()` updates state, persists to backend/localStorage, and calls `applyWorkspaceChange()` which reloads the tree and clears the note selection.
3. **On note CRUD**: All note operations (create, read, update, delete, move) automatically scope paths to the active workspace root.
4. **No workspace selected**: If no workspace is active, root path is empty string, which converts to `undefined` — all APIs work as before with global scope.

## Tests

New tests cover:

- **API client**: `joinWorkspacePath` path joining logic, `getFileTree` with/without root, all CRUD operations with `workspaceRoot` parameter
- **File tree store**: `getCurrentRootPath`, `setCurrentRootPath`, `loadTree` with/without root, CRUD operations pass root
- **Note viewer store**: `getWorkspaceRoot`, `setWorkspaceRoot`, `loadNote` passes root to `getNote`
- **Note editor store**: `getWorkspaceRoot`, `setWorkspaceRoot`, `resetStore` clears root
- **Workspace store**: `setActiveWorkspace` triggers `loadTree`, clears selection, sets root path in tree/viewer/editor stores; `initWorkspaces` with various scenarios calls `applyWorkspaceChange`

## Changelog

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