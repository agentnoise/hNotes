---
goal_id: goal-16c-frontend-workspace-integration
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [goal-16a-backend-workspace-api, goal-16b-frontend-workspace-switcher]
requirements_refs:
  - requirements.md#4-workspaces
  - requirements.md#active-workspace-selection
---

# Goal 16c: Workspace-Aware File Tree and API Integration

## Objective
Integrate workspace awareness into the file tree and note APIs so that all file operations are scoped to the active workspace's root directory. Changing the active workspace refreshes the file tree to the new root and clears the open note selection.

## Tasks
1. Update the file tree store (`fileTree.svelte.ts`) to accept a `rootPath` parameter:
   - `loadTree(rootPath?: string)` fetches `GET /api/v1/files?root={rootPath}` when `rootPath` is provided.
   - If `rootPath` is omitted or empty, fall back to the existing behavior (global root).
2. Update note API client methods (`src/api/client.ts`) to accept an optional `workspaceRoot` prefix:
   - `getNote(path, workspaceRoot?)` → prepends `workspaceRoot` to `path` before calling `GET /api/v1/notes/{fullPath}`.
   - `createNote(path, workspaceRoot?)` → prepends `workspaceRoot` before calling `POST /api/v1/notes`.
   - `updateNote(path, content, workspaceRoot?)` → prepends `workspaceRoot` before calling `PUT /api/v1/notes/{fullPath}`.
   - `deleteNote(path, workspaceRoot?)` → prepends `workspaceRoot` before calling `DELETE /api/v1/notes/{fullPath}`.
   - `moveNote(oldPath, newPath, workspaceRoot?)` → prepends `workspaceRoot` to both paths before calling `PUT /api/v1/notes/move`.
3. Update `noteEditor.svelte.ts` store to include the active workspace root when calling note CRUD APIs.
4. Update `noteViewer.svelte.ts` store (if applicable) to include the active workspace root when loading note content.
5. Update the `workspaceStore.svelte.ts` so that when the active workspace changes:
   - It reads the active workspace's `root_path`.
   - It calls `fileTree.loadTree(workspace.root_path)` to refresh the tree scoped to that root.
   - It clears the currently open note selection (set selected note path to `null`).
6. Update `App.svelte` or the root layout to subscribe to workspace changes and trigger the tree reload.
7. Write unit tests for the updated API client methods verifying correct path prefixing.
8. Write unit tests for the file tree store verifying `loadTree` behavior with and without `rootPath`.
9. Write unit tests for the workspace store verifying that changing the active workspace triggers a tree reload and clears note selection.
10. Document the integration in `documentation/workspace_integration.md`.
11. Bump version in `package.json`.

## Acceptance Criteria
- [x] `loadTree('workspace-a')` sends `GET /api/v1/files?root=workspace-a` and stores the returned tree nodes.
- [x] `loadTree()` with no argument sends `GET /api/v1/files` without a `root` query parameter.
- [x] `getNote('notes/hello.md', 'workspace-a')` sends `GET /api/v1/notes/workspace-a/notes/hello.md`.
- [x] `createNote('notes/hello.md', 'workspace-a')` sends `POST /api/v1/notes` with body containing `path: 'workspace-a/notes/hello.md'`.
- [x] `updateNote('notes/hello.md', 'content', 'workspace-a')` sends `PUT /api/v1/notes/workspace-a/notes/hello.md`.
- [x] `deleteNote('notes/hello.md', 'workspace-a')` sends `DELETE /api/v1/notes/workspace-a/notes/hello.md`.
- [x] `moveNote('notes/old.md', 'notes/new.md', 'workspace-a')` sends `PUT /api/v1/notes/move` with `old_path: 'workspace-a/notes/old.md'` and `new_path: 'workspace-a/notes/new.md'`.
- [x] When the active workspace changes, the file tree store's `loadTree` is called with the new workspace's `root_path`.
- [x] When the active workspace changes, the currently selected note path is set to `null`.
- [x] The existing note editor does not attempt to load a note while the workspace is switching (no race condition between tree reload and editor load).
- [x] All existing tests continue to pass.

## Out of Scope
- Workspace CRUD UI (create, rename, delete workspaces — now covered by Goals 16e, 16f, 16g).
- Workspace-specific theme settings application (the theme store already handles theme switching; wiring workspace settings to theme is future work).
- Backend changes to `/api/v1/files` (the backend already supports optional `root` query parameter per Goal 16a notes).
- Cross-workspace note moves or copying.

## Notes
- Path joining must use `/` separator consistently. If `workspaceRoot` does not end with `/`, prepend it with a trailing slash before joining with the relative note path.
- The file tree component should show paths relative to the workspace root in the UI, but use absolute (prefixed) paths for API calls.
- Consider debouncing workspace switches to avoid rapid reloads if the user toggles quickly.
- Ensure the Trash API also respects workspace root if trash directories are workspace-local in the future; for Phase 2, trash remains global or scoped via backend configuration.
