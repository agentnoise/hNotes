# WorkspaceSwitcher Quick-Create Shortcuts (Goal 16g)

## Overview

The WorkspaceSwitcher dropdown now includes two action shortcuts at the bottom, visually separated from the workspace list by a divider:

- **➕ Create workspace** — Opens the Settings modal to the Workspaces section and pre-opens the create form.
- **⚙️ Manage workspaces** — Opens the Settings modal to the Workspaces section.

These shortcuts provide a quick path from the workspace switcher dropdown to full workspace management without requiring users to discover the Settings modal independently.

## Component Changes

### WorkspaceSwitcher.svelte

Added two action items after the workspace list entries, separated by a `<li role="separator">` divider:

- **➕ Create workspace** button — calls `requestOpenSettings('workspaces', true)` which:
  - Opens the Settings modal (via reactive `$effect` in `FileTree.svelte`)
  - Switches to the Workspaces section
  - Sets `workspaceCreateRequested = true` in the settings store

- **⚙️ Manage workspaces** button — calls `requestOpenSettings('workspaces', false)` which:
  - Opens the Settings modal
  - Switches to the Workspaces section
  - Does not trigger create mode

Keyboard navigation was updated to account for the 2 additional focusable items. Total focusable items = `workspaces.length + 2`. Arrow keys, Home, and End wrap through all items including the action shortcuts.

### settings.svelte.ts (Store)

Added three new functions:

- `requestOpenSettings(sectionId, createMode?)` — Sets a pending request to open the Settings modal to a specific section. Also calls `setActiveSection(sectionId)` so the modal opens to the right section. When `createMode` is true and the section is 'workspaces', sets `workspaceCreateRequested = true`.
- `getOpenSettingsRequest()` — Returns the pending request object (or null).
- `consumeOpenSettingsRequest()` — Clears the pending request after it's been consumed by FileTree.
- `isWorkspaceCreateRequested()` — Returns whether the workspace create form should auto-open.
- `consumeWorkspaceCreateRequest()` — Clears the workspace create request flag.

### FileTree.svelte

Added an `$effect` that watches `getOpenSettingsRequest()`. When a request is detected, it:
1. Consumes the request via `consumeOpenSettingsRequest()`
2. Sets `settingsModalOpen = true` to open the modal

### WorkspaceSection.svelte

Added an `$effect` that watches `isWorkspaceCreateRequested()`. When true, it:
1. Consumes the request via `consumeWorkspaceCreateRequest()`
2. Calls `openCreateForm()` to pre-open the workspace creation form

## CSS Classes

| Class | Purpose |
|------|---------|
| `.workspace-dropdown-divider` | Separator line between workspace list and action items |
| `.workspace-action` | Action item button (create/manage) styling |
| `.workspace-action-icon` | Icon styling for the action item emoji |

## Accessibility

- Action items have `role="option"`, `tabindex="-1"`, and are keyboard-navigable via Arrow keys, Home, End, Enter, Space
- The divider has `role="separator"`
- Action items receive the same `:focus-visible` styling as workspace options
- The `.workspace-action--focused` class (via `.workspace-option--focused`) provides keyboard focus indication
