---
goal_id: goal-16f-frontend-workspace-settings-section
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [goal-16e-frontend-workspace-crud-api, goal-16d-backend-workspace-default-provisioning]
requirements_refs:
  - requirements.md#7-workspaces
---

# Goal 16f: Frontend Workspace Settings Section

## Objective
Add a "Workspaces" section to the Settings modal that provides full workspace management: list all workspaces, create a new workspace, edit a workspace's name and root path, and delete a workspace (with confirmation). This is the primary management surface for workspaces, while the WorkspaceSwitcher dropdown provides quick switching and a shortcut to create.

## Tasks
1. Create `WorkspaceSection.svelte` as a new settings section component that registers itself in the settings store via `registerSection({ id: 'workspaces', label: 'Workspaces', icon: '📁', component: ... })`.
2. The `WorkspaceSection` component should display:
   - A heading ("Workspaces") at the top.
   - A scrollable list of all workspaces, each showing: name, root path, and whether it's the active workspace (highlighted or badge).
   - Each workspace list item should have an "Edit" button (✏️) and a "Delete" button (🗑️).
   - A "Create Workspace" button at the bottom of the list.
3. Create/edit flow:
   - Clicking "Create Workspace" or "Edit" on an existing workspace opens an inline form (or a `PromptModal`/custom modal) with fields for:
     - Name (required, max 100 characters).
     - Root path (required, auto-generated from name: lowercase, spaces→hyphens, but user can override).
   - On submit, call the store's `createWorkspace` or `updateWorkspace` action.
   - Show validation errors inline (empty name, empty root path, duplicate name).
   - Show network/API errors via the existing `Toast` component.
4. Delete flow:
   - Clicking "Delete" on a workspace opens a `ConfirmModal` with a destructive confirmation: "Are you sure you want to delete workspace '{name}'? This will not delete notes on disk."
   - On confirm, call `deleteWorkspace(id)` from the store.
   - Show a toast notification on success.
   - If the deleted workspace was active, the store will auto-switch to the next workspace (handled by Goal 16e store logic).
5. Active workspace indicator:
   - The currently active workspace should be visually distinct in the list (bold text, "Active" badge, or subtle highlight).
   - Clicking a workspace in the list should set it as active via `setActiveWorkspace(id)`.
6. Register the `WorkspaceSection` in `FileTree.svelte` alongside the existing `AppearanceSection` registration.
7. Ensure keyboard navigation: Tab through workspace list items, Enter/Space to activate, focus management for modals.
8. Ensure theme support: all colors use CSS custom properties (`var(--color-*)`) consistent with the existing `AppearanceSection`.
9. Bump frontend version in `package.json`.

## Acceptance Criteria
- [x] The Settings modal shows a "Workspaces" section in the sidebar with a 📁 icon.
- [x] Clicking "Workspaces" in the sidebar displays a list of all workspaces.
- [x] Each workspace in the list shows its name, root path, and "Edit" and "Delete" buttons.
- [x] The currently active workspace is visually distinguished (e.g., "Active" badge or bold text).
- [x] Clicking a workspace in the list sets it as the active workspace.
- [x] Clicking "Create Workspace" opens an inline form or modal with Name and Root Path fields.
- [x] The Root Path field auto-populates from the name (lowercase, spaces→hyphens) but can be manually overridden.
- [x] Submitting a valid name and root path creates the workspace, refreshes the list, and shows a success toast.
- [x] Submitting an empty name shows an inline validation error.
- [x] Submitting a duplicate name shows an error (the API returns 409).
- [x] Clicking "Edit" on a workspace opens a pre-filled form with the current name and root path.
- [x] Editing and saving updates the workspace, refreshes the list, and shows a success toast.
- [x] Clicking "Delete" on a workspace opens a confirmation modal ("This will not delete notes on disk").
- [x] Confirming deletion removes the workspace from the list. If the deleted workspace was active, the next workspace becomes active.
- [x] The Workspaces section renders correctly in both light and dark themes.
- [x] Keyboard navigation works: Tab through list items, Enter/Space to interact, Escape to close modals.
- [x] All existing tests continue to pass (`npm test`).

## Out of Scope
- Workspace-specific settings (e.g., per-workspace theme) — future goal.
- Reordering workspaces via drag-and-drop.
- Workspace import/export.
- Notes or file counts per workspace in the list view.

## Notes
- The `AppearanceSection.svelte` component is the design reference for how settings sections should look and behave. Follow the same patterns for layout, spacing, error handling, and confirmation modals.
- The backend already supports full CRUD: `POST /workspaces` (create), `PUT /workspaces/:id` (update), `DELETE /workspaces/:id` (delete). Goal 16e adds the frontend API methods and store actions.
- The `ConfirmModal` component already exists at `frontend/src/components/ConfirmModal.svelte` and should be used for delete confirmations.
- The `Toast` component already exists at `frontend/src/components/Toast.svelte` for success/error notifications.
- When registering the section, use `registerSection({ id: 'workspaces', label: 'Workspaces', icon: '📁', component: () => import('@components/WorkspaceSection.svelte') })` following the lazy-load pattern used by `AppearanceSection`.