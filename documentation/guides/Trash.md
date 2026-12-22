# Trash Management UI — v0.7.9

## Overview

The Trash Management UI provides a dedicated view for browsing, restoring, and permanently deleting trashed notes and folders. Accessible from the sidebar via a toggle button, the trash view integrates with the browser's URL-based routing (`/trash`).

## Components

### TrashView.svelte

Main component for the trash view. Displays a list of deleted items with restore and empty-trash capabilities.

**Location**: `frontend/src/components/TrashView.svelte`

**Features**:
- Lists all trashed items showing `original_path`, `is_dir` (file/folder icon), and `deleted_at` (relative time)
- Per-item "Restore" button — restores to original location via `POST /api/v1/trash/restore`
- Optional custom restore path — click 📂 to reveal a text input for specifying a `target_path`
- "Empty Trash" button with confirmation dialog — permanently deletes all items via `DELETE /api/v1/trash/empty`
- Empty state with icon and helpful message when trash is empty
- Refresh button to re-fetch trash contents
- Success/error feedback for restore and empty operations

**Props**: None (reads from trash store)

### App.svelte (Updated)

Added sidebar navigation toggle between Notes and Trash views.

**New Elements**:
- Sidebar split into `sidebar-top` (FileTree) and `sidebar-bottom` (navigation toggle)
- Navigation button shows "🗑️ Trash" when in notes view, "📝 Notes" when in trash view
- Active state styling with blue highlight
- Content area conditionally renders `TrashView` when `currentView === 'trash'`

## Stores

### trash.svelte.ts

Reactive store managing trash view state using Svelte 5 runes.

**Location**: `frontend/src/stores/trash.svelte.ts`

**State**:
- `items` — `TrashEntry[]` list of trashed items
- `loading` — boolean, true during API fetch
- `error` — `string | null`, last error message
- `restoring` — boolean, true during restore operation
- `emptying` — boolean, true during empty-trash operation

**Exported Functions**:
| Function | Signature | Description |
|----------|-----------|-------------|
| `getItems()` | `() => TrashEntry[]` | Get current trash items list |
| `isLoading()` | `() => boolean` | Get loading state |
| `getError()` | `() => string  null` | Get error state |
| `isRestoring()` | `() => boolean` | Get restoring state |
| `isEmptying()` | `() => boolean` | Get emptying state |
| `fetchTrash()` | `() => Promise<void>` | Fetch trash items from API |
| `restoreItem(trashId, targetPath?)` | `(string, string?) => Promise<string  null>` | Restore item; returns restored path or null on failure |
| `emptyAllTrash()` | `() => Promise<boolean>` | Empty trash; returns true on success |
| `resetStore()` | `() => void` | Reset all state (for testing) |

**Side Effects**:
- `restoreItem()` calls `fileTree.refreshTree()` after successful restore so the file tree reflects restored items immediately
- `emptyAllTrash()` does NOT refresh the file tree (items are permanently deleted)

## Router Updates

### router.svelte.ts (Updated)

Added `/trash` route support with `AppView` type.

**New Exports**:
| Export | Type | Description |
|--------|------|-------------|
| `AppView` | `'notes'  'trash'` | Current view type |
| `getCurrentView()` | `() => AppView` | Get current view from router |
| `navigateToTrash()` | `() => void` | Navigate to `/trash` URL |
| `navigateToNotes()` | `() => void` | Navigate to root `/` (notes view) |

**URL Patterns**:
- `/trash` → trash view (currentPath = null, currentView = 'trash')
- `/notes/:path*` → notes view (currentPath = path, currentView = 'notes')
- `/` → root/empty state (currentPath = null, currentView = 'notes')

**Deep Link Support**: Navigating directly to `/trash` in the browser will correctly show the trash view.

**Popstate Handling**: Browser back/forward correctly switches between trash and notes views.

## API Endpoints Used

| Endpoint | Method | Description |
|----------|--------|-------------|
| `GET /api/v1/trash` | GET | List all trashed items |
| `POST /api/v1/trash/restore` | POST | Restore item (body: `{ trash_id, target_path? }`) |
| `DELETE /api/v1/trash/empty` | DELETE | Permanently delete all trash contents |

## Types

```typescript
interface TrashEntry {
  id: string;
  original_path: string;
  is_dir: boolean;
  deleted_at: string; // ISO 8601 timestamp
}

interface RestoreRequest {
  trash_id: string;
  target_path?: string; // Optional custom restore location
}

interface RestoreResponse {
  path: string; // Actual restored path
}
```

## Tests

### trash.test.ts

27 tests covering the trash store:

- **Initial state** (5 tests): empty items, not loading, no error, not restoring, not emptying
- **fetchTrash** (5 tests): loads from API, sets loading, handles errors, clears errors, replaces items
- **restoreItem** (8 tests): correct API call, target_path support, removes from list, refreshes tree, returns path, failure handling, restoring state
- **emptyAllTrash** (7 tests): calls API, clears items, returns true/false, error handling, emptying state, does NOT refresh tree
- **resetStore** (1 test): resets all state

### router.test.ts (Updated)

7 new tests for trash route support:

- `getCurrentView()` starts as 'notes'
- `navigateToTrash()` navigates to `/trash`
- `navigateToTrash()` skips pushState if already at trash
- `navigateToTrash()` clears currentPath
- `navigateToNotes()` navigates to root from trash
- `initRouter` parses `/trash` URL and sets view
- popstate updates view on trash navigation
- popstate updates view from trash to notes
- `resetStore` resets currentView to 'notes'

## Verification

- `npx svelte-check` — 0 errors (10 pre-existing warnings in other components)
- `npx vitest run` — 515 tests passing (23 test files)
- Version: **0.7.9**

---

*Last updated: 2026-04-17*
