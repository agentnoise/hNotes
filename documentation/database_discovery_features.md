# Database Discovery Features (Phase 4)

> **Version**: 0.11.2
> **Goal**: frontend-databases (Phase 4: UX Fixes — Discoverability)

## Overview

Phase 4 addresses three critical UX issues that make databases impossible to find after creation:

1. **No `/database` slash command** — users couldn't create databases from the editor
2. **No database listing in sidebar** — once created, databases were invisible
3. **No folder-level database creation** — the "New Database" option only appeared in the root "+" menu

## New Components

### `stores/createDatabaseModal.svelte.ts`

Global store that manages the CreateDatabaseModal's open/close state and an optional `afterCreateCallback` that receives the created `DatabaseSchema`.

**Exports:**

- `getIsOpen(): boolean` — whether the modal is currently open
- `openCreateDatabaseModal(callback?)` — opens the modal with an optional callback
- `closeCreateDatabaseModal()` — closes the modal
- `confirmCreateDatabase(name, columns?)` — creates the database via the store, calls the callback, then closes
- `resetStore()` — resets state for testing

**Callback pattern**: The `afterCreateCallback` is called with the created `DatabaseSchema` after successful creation. This allows different callers to perform post-creation actions:

- Slash command: inserts a `[[database-name]]` wikilink and navigates
- FileTree "+" menu: refreshes the databases list
- Folder add-menu: updates the folder's overview note frontmatter

### `stores/databasesList.svelte.ts`

Store that manages the list of all databases for the sidebar. Calls `listDatabases()` API on mount and provides a `refreshDatabases()` function.

**Exports:**

- `getDatabases(): DatabaseSchema[]` — sorted alphabetically by name
- `getIsLoading(): boolean`
- `getError(): string | null`
- `loadDatabases(root?)` — fetches databases from the API
- `refreshDatabases()` — reloads the list silently
- `setWorkspaceRoot(root)` — sets the workspace root for API scoping
- `resetStore()` — resets state for testing

### `components/DatabasesList.svelte`

Collapsible sidebar panel listing all databases by name. Clicking a database navigates to `/databases/:id`. Has a "+ New Database" button that opens the CreateDatabaseModal via the global store.

**Styling**: Matches TagsPanel pattern — collapsible header with chevron, count badge, list items with emoji prefix.

### `components/database/CreateDatabaseModal.svelte`

Updated to use the global `createDatabaseModal` store instead of local props. The modal now gets its `isOpen` state from `getIsOpen()` and its `onClose/onSubmit` from `closeCreateDatabaseModal`/`confirmCreateDatabase`. Supports column definition editing before creation.

## Slash Command: `/database`

Added a new slash command item in `slashCommandItems.ts`:

- **id**: `database`
- **label**: "New Database"
- **description**: "Create a database and insert a link"
- **icon**: 🗃️
- **action**: Deletes the `/database` trigger text, opens the CreateDatabaseModal, and after creation:
  1. Inserts `[[database-name]]` wikilink at the cursor position
  2. Navigates to the new database view via `navigateToDatabase(schema.id)`
  3. Refreshes the databases sidebar list

## FileTree Changes

- Removed local `showNewDatabasePrompt` state and PromptModal
- Replaced with `openCreateDatabaseModal()` from the global store
- The "+" menu's "🗃️ New Database" button now uses the store callback to refresh the databases list after creation

## FileTreeNode Changes

- Added "🗃️ New Database" option in the folder add-menu dropdown (after "New Note" and "New Folder")
- The handler opens `openCreateDatabaseModal()` with a callback that:
  - Refreshes the databases list
  - If the folder has an overview note, adds `database: <schema.id>` to its frontmatter using `setFrontmatterKey()`

## App.svelte Changes

- Added `DatabasesList` component in sidebar between FileTree and TagsPanel
- Added `CreateDatabaseModal` component at the top level (uses the global store)

## Workspace Integration

The `workspaceStore.svelte.ts` now calls `setWorkspaceRoot` on the databasesList store and triggers `loadDatabases()` when the workspace changes, keeping the sidebar list in sync.

## Tests

- `createDatabaseModal.test.ts`: 10 tests covering open/close, callback invocation, error handling, column passing
- `databasesList.test.ts`: 10 tests covering load, refresh, error states, workspace scoping
- `slashCommandItems.test.ts`: Updated to expect 16 commands and include the `database` id
