---
goal_id: frontend-workspace-switcher-render
phase: Middle
priority: P1
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [goal-16b-frontend-workspace-switcher]
requirements_refs:
  - requirements.md#7-workspaces
---

# Fix: Render WorkspaceSwitcher in FileTree Header

## Objective
The `WorkspaceSwitcher.svelte` component was implemented as part of Goal 16b but was never imported or rendered in the UI. The workspace dropdown to select or create a workspace is completely absent from the screen. This goal adds the WorkspaceSwitcher to the FileTree header so users can switch workspaces.

## Tasks
1. Import `WorkspaceSwitcher` from `@components/WorkspaceSwitcher.svelte` in `FileTree.svelte`.
2. Replace the static `<span class="tree-title">Notes</span>` text in the tree header with the `<WorkspaceSwitcher />` component, so the active workspace name appears in the header and the dropdown allows switching.
3. Verify that clicking the switcher opens the dropdown, selecting a workspace changes the active workspace (triggers tree reload), and keyboard navigation works (arrow keys, Enter, Escape).
4. Verify that the workspace switcher renders correctly in both light and dark themes (uses CSS custom properties that are already theme-aware).
5. Check that the existing `ThemeToggle`, `⚙️ Settings`, `🔄 Refresh`, and `➕ New` buttons in the tree header remain functional and well-positioned alongside the workspace switcher.

## Acceptance Criteria
- [ ] The `<WorkspaceSwitcher>` component is visible in the FileTree header area at the top of the sidebar.
- [ ] The active workspace name is displayed where "Notes" title text previously appeared.
- [ ] Clicking the workspace name opens a dropdown listing all available workspaces.
- [ ] Selecting a workspace in the dropdown closes the dropdown, updates the displayed workspace name, and triggers a file tree reload scoped to the new workspace root.
- [ ] The currently active workspace is visually highlighted (checkmark + bold) in the dropdown.
- [ ] Keyboard navigation works: ArrowUp/ArrowDown move focus, Enter/Space selects, Escape closes the dropdown.
- [ ] The ThemeToggle, Settings, Refresh, and New buttons in the tree header remain visible and functional alongside the workspace switcher.
- [ ] All existing tests continue to pass (`npm test`).

## Out of Scope
- Creating, renaming, or deleting workspaces (covered by Goals 16e, 16f, 16g).
- Workspace-specific theme or settings application on switch (future goal).
- Changes to backend workspace API endpoints.
- Changes to the workspace store logic (already correctly implemented).

## Notes
- The `WorkspaceSwitcher.svelte` component is fully implemented and tested — it just needs to be mounted in the UI.
- Per Goal 16b Task 4, the switcher should appear "in the FileTree header (top of the tree panel, above the create button)".
- The `"Notes"` static text in `.tree-title` should be replaced by the switcher, which shows the active workspace name instead.
- The workspace store (`workspaceStore.svelte.ts`) and `initWorkspaces()` in `App.svelte` are already correctly wired up — adding the component to the template is the only code change needed.