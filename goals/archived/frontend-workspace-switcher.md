---
goal_id: goal-16b-frontend-workspace-switcher
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [goal-16a-backend-workspace-api]
requirements_refs:
  - requirements.md#4-workspaces
  - requirements.md#active-workspace-selection
---

# Goal 16b: Frontend Workspace Switcher UI

## Objective
Implement a workspace switcher dropdown in the FileTree header that fetches the workspace list from the backend, allows the user to select an active workspace, and persists the active workspace in both localStorage and the backend so it survives reloads and cross-device sessions.

## Tasks
1. Create a `Workspace` type in `src/types/index.ts` with fields: `id`, `name`, `root_path`, `settings?`, `created_at`.
2. Add workspace API methods to `src/api/client.ts`:
   - `getWorkspaces()` → `GET /api/v1/workspaces`
   - `getActiveWorkspace()` → `GET /api/v1/workspaces/active`
   - `setActiveWorkspace(workspaceId: string)` → `PUT /api/v1/workspaces/active`
3. Create a `workspaceStore.svelte.ts` rune-based store that:
   - Holds the list of workspaces and the active workspace ID.
   - Loads workspaces from the backend on app mount.
   - Loads the active workspace from `GET /api/v1/workspaces/active`; falls back to `localStorage.getItem('hnotes:active_workspace')`; falls back to the first workspace in the list.
   - Persists the active workspace ID to both `PUT /api/v1/workspaces/active` and `localStorage.setItem('hnotes:active_workspace', id)` when the user changes selection.
4. Add a `<WorkspaceSwitcher>` Svelte component to the FileTree header (top of the tree panel, above the create button) that:
   - Displays the active workspace name.
   - Opens a dropdown on click showing all workspace names.
   - Highlights the currently selected workspace in the dropdown.
   - Calls the store's setter when a workspace is selected.
5. Write unit tests for the workspace API client methods.
6. Write unit tests for the workspace store (loading, fallback logic, persistence).
7. Write component tests for `<WorkspaceSwitcher>` (render, select, active highlight).
8. Document the component and store in `documentation/workspace_switcher.md`.
9. Bump version in `package.json`.

## Acceptance Criteria
- [ ] `getWorkspaces()` returns a typed `Workspace[]` array parsed from the backend JSON response.
- [ ] `getActiveWorkspace()` returns `{workspace_id: string}` when a preference is set; returns `null` or rejects when no preference exists.
- [ ] `setActiveWorkspace('ws-1')` sends a `PUT /api/v1/workspaces/active` request with JSON body `{workspace_id: 'ws-1'}`.
- [ ] The workspace store initializes with an empty workspace list and no active ID.
- [ ] On first load, if the backend returns an active workspace preference, the store sets that ID as active.
- [ ] On first load, if the backend returns 404 for active workspace, the store reads `localStorage.getItem('hnotes:active_workspace')` and uses that value if present.
- [ ] On first load, if neither backend preference nor localStorage value exists, the store falls back to the first workspace in the fetched list.
- [ ] Changing the active workspace via the dropdown updates the store's active ID, writes to localStorage, and calls `setActiveWorkspace()` on the backend.
- [ ] The `<WorkspaceSwitcher>` component renders the active workspace name in the FileTree header.
- [ ] Clicking the switcher opens a dropdown list containing all workspace names.
- [ ] Selecting a different workspace in the dropdown closes the dropdown and updates the displayed active workspace name.
- [ ] The currently active workspace is visually highlighted (e.g., checkmark or bold) in the dropdown.
- [ ] All existing tests continue to pass.

## Out of Scope
- Workspace CRUD creation/editing UI (create, rename, delete workspaces — now covered by Goals 16e, 16f, 16g).
- File tree scoped to workspace root (Goal 16c).
- Applying workspace-specific settings like theme on switch (Goal 16c).
- Drag-and-drop or reordering of workspaces.

## Notes
- The dropdown should be keyboard accessible (arrow keys, Enter to select, Escape to close) following the same pattern used in SlashMenu and WikilinkMenu.
- Use a Svelte 5 rune-based store (`$state`, `$derived`) consistent with the existing store architecture.
- The workspace switcher should visually fit in the FileTree header alongside the existing theme toggle and create buttons.
- Consider adding an `All Workspaces` or default entry if the workspace list is empty, though the backend should always provide at least one default workspace.

**⚠️ Incomplete delivery:** The `WorkspaceSwitcher.svelte` component code was written and its store/API integration works correctly, but Task 4 (rendering the component in the FileTree header) was never completed. The `<WorkspaceSwitcher>` import and mount in `FileTree.svelte` is missing. See goal `frontend-workspace-switcher-render` for the fix.
