---
goal_id: goal-16g-frontend-workspace-switcher-create-shortcut
phase: Middle
priority: P3
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [goal-16b-frontend-workspace-switcher, goal-16f-frontend-workspace-settings-section]
requirements_refs:
  - requirements.md#7-workspaces
---

# Goal 16g: WorkspaceSwitcher Quick-Create Shortcut

## Objective
Add a "Create workspace" / "Manage workspaces" option at the bottom of the WorkspaceSwitcher dropdown. "Create workspace" opens the Settings modal with the Workspaces section active (and the create form open). "Manage workspaces" opens the Settings modal with the Workspaces section active. This gives users a quick path from the dropdown to full workspace management without needing to discover the settings modal on their own.

## Tasks
1. Update `WorkspaceSwitcher.svelte` to add two items at the bottom of the workspace dropdown list, visually separated from the workspace items by a divider:
   - "➕ Create workspace" — opens the Settings modal with the Workspaces section active and pre-opens the create form.
   - "⚙️ Manage workspaces" — opens the Settings modal with the Workspaces section active.
2. Expose a function (via settings store or a shared callback) to open the Settings modal to a specific section. Pass this from `FileTree.svelte` → `WorkspaceSwitcher.svelte` as a prop or via store.
3. Use a CSS border-top or similar to visually separate these actions from the workspace list items above.
4. Ensure keyboard navigation reaches these items (Tab, ArrowDown from the last workspace item).
5. Bump frontend version in `package.json`.

## Acceptance Criteria
- [x] The WorkspaceSwitcher dropdown shows a divider after the workspace list, followed by "➕ Create workspace" and "⚙️ Manage workspaces" items.
- [x] Clicking "➕ Create workspace" closes the dropdown and opens the Settings modal with the Workspaces section visible and the create form open.
- [x] Clicking "⚙️ Manage workspaces" closes the dropdown and opens the Settings modal with the Workspaces section visible.
- [x] The action items are keyboard accessible (Tab or Arrow keys reach them, Enter/Space activates).
- [x] The action items are visually distinct from workspace name items (different style or font, separated by a divider).
- [x] The workspace list and active workspace switching continue to work without regression.
- [x] All existing tests continue to pass (`npm test`).

## Out of Scope
- Full workspace creation or editing UI in the dropdown (this is just a shortcut to the Settings section).
- Deleting workspaces from the dropdown (use the Settings section instead).
- Backend changes.

## Notes
- This goal depends on Goal 16f (WorkspaceSection in Settings) because the shortcut needs to open the Settings modal to the Workspaces section with a specific state (create form open vs. just showing the section).
- The `SettingsModal` component accepts an `isOpen` prop and `onClose` callback. The settings store's `registerSection` and `setActiveSection` can be used to switch to the Workspaces section.
- Consider adding a `openSettingsWithSection(sectionId, createMode?)` helper to the settings store or as a callback prop to coordinate between the WorkspaceSwitcher and the Settings modal.