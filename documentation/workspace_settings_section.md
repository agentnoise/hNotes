# Workspace Settings Section

**Feature**: Goal 16f — Frontend Workspace Settings Section  
**Version**: v0.7.46  
**Component**: `WorkspaceSection.svelte`

## Overview

The Workspace Section is a settings section within the Settings modal that provides full workspace management: list, create, edit, and delete workspaces.

## Component API

### `WorkspaceSection.svelte`

No props — reads from and writes to the workspace store directly.

**Store Dependencies:**
- `@stores/workspaceStore.svelte` — `getWorkspaces`, `getActiveWorkspaceId`, `setActiveWorkspace`, `createWorkspace`, `updateWorkspace`, `deleteWorkspace`
- `@stores/toast.svelte` — `showToast` for success/error notifications

**Components Used:**
- `ConfirmModal.svelte` — for delete confirmation (destructive action)

## Features

### Workspace List
- Displays all workspaces with name, root path, and "Active" badge
- Clicking a workspace sets it as active (triggers tree reload + note clear)
- Keyboard accessible: Enter/Space to activate, Tab to navigate
- Edit (✏️) and Delete (🗑️) buttons per workspace

### Create Workspace
- "+ Create Workspace" button at the bottom of the list
- Opens inline form with Name and Root Path fields
- Root path auto-populates from name (lowercase, spaces→hyphens, special chars stripped)
- Root path can be manually overridden
- Validates: name required (max 100 chars), root path required, duplicate names rejected
- Creates workspace without setting it as active (per goal spec)

### Edit Workspace
- Clicking Edit on a workspace pre-fills the form with current name and root path
- Saves via `updateWorkspace()` store action
- If the updated workspace is active, triggers a tree reload

### Delete Workspace
- Clicking Delete opens a ConfirmModal: "Are you sure you want to delete workspace '{name}'? This will not delete notes on disk."
- On confirm, calls `deleteWorkspace()` from the store
- If the deleted workspace was active, the store auto-falls back to the first remaining workspace
- Success/error shown via toast notification

### Theme Support
- All colors use CSS custom properties (`var(--color-*)` consistent with AppearanceSection)

## Section Registration

Registered in `FileTree.svelte` during mount:

```typescript
registerSection({
  id: 'workspaces',
  label: 'Workspaces',
  icon: '📁',
  component: () => import('@components/WorkspaceSection.svelte'),
});
```

## Auto-Population Logic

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