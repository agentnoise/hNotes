# File Tree Component Documentation

**Version**: 0.2.0 (Goal 2)
**Last Updated**: 2026-04-13

## Overview

The File Tree component provides a hierarchical, interactive view of the user's markdown notes and folders. It renders the full directory structure returned by `GET /api/v1/files` and supports create, rename, delete, and drag-and-drop operations.

## Architecture

### Components

| Component | File | Purpose |
|-----------|------|---------|
| `FileTree` | `src/components/FileTree.svelte` | Top-level container with header, new-item menu, and tree rendering |
| `FileTreeNode` | `src/components/FileTreeNode.svelte` | Recursive node component for each file/folder |

### Stores

| Store | File | Purpose |
|-------|------|---------|
| `fileTree` | `src/stores/fileTree.svelte.ts` | Tree data, loading/error state, expand/collapse, CRUD operations |
| `selectedNote` | `src/stores/selectedNote.svelte.ts` | Currently selected note path |

### Utilities

| Utility | File | Functions |
|---------|------|-----------|
| `format` | `src/utils/format.ts` | `formatFileSize()`, `formatRelativeTime()` |

## Component Details

### FileTree.svelte

The container component that:
- Fetches the tree on mount via `refreshTree()`
- Renders a header with "Notes" title, refresh button (🔄), and new-item button (➕)
- Shows loading, error, and empty states
- Iterates over root-level `FileNode[]` and renders `FileTreeNode` for each

**Props**: None (self-contained)

**Events**: None emitted (operations handled internally via stores)

### FileTreeNode.svelte

The recursive node component that:
- Displays folders with ▶/▼ expand/collapse arrows and 📁 icon
- Displays files with 📄 icon and `.md` extension stripped from name
- Shows file metadata (size and modified time) for files
- Highlights the currently selected note with blue background
- Supports inline rename on double-click or ✏️ button
- Supports delete via 🗑️ button or right-click context menu
- Supports HTML5 drag-and-drop for moving files between folders

**Props**:
- `node: FileNode` — the tree node to render
- `depth?: number` — indentation depth (default 0)

## Store API

### fileTree Store

```typescript
// State accessors
getTree(): FileNode[]
isLoading(): boolean
getError(): string | null
isExpanded(path: string): boolean

// Expand/collapse
toggleExpanded(path: string): void
expandPath(path: string): void
collapsePath(path: string): void

// Data operations
refreshTree(): Promise<void>
createNewNote(parentPath: string | null, name?: string): Promise<string | null>
createNewFolder(parentPath: string | null, name?: string): Promise<string | null>
deleteNode(path: string): Promise<string | null>
moveNode(oldPath: string, newPath: string): Promise<boolean>
```

### selectedNote Store

```typescript
getSelectedPath(): string | null
setSelectedPath(path: string | null): void
isSelected(path: string): boolean
clearSelection(): void
```

## Format Utilities

### formatFileSize(bytes: number | null | undefined): string

Converts byte counts to human-readable strings:
- `null`/`undefined`/`0` → `"—"`
- `512` → `"512 B"`
- `1536` → `"1.5 KB"`
- `1048576` → `"1.0 MB"`

### formatRelativeTime(epoch: number | null | undefined): string

Converts Unix epoch seconds to relative time:
- `null`/`undefined` → `"—"`
- < 60s → `"just now"`
- 60s-59min → `"N min ago"` / `"1 min ago"`
- 1-23hr → `"N hours ago"` / `"1 hour ago"`
- 1-6 days → `"N days ago"` / `"1 day ago"`
- 7-29 days → `"N weeks ago"` / `"1 week ago"`
- 30+ days → `"N months ago"` / `"1 month ago"`
- 365+ days → `"N years ago"` / `"1 year ago"`

## User Interactions

| Action | Trigger | Result |
|--------|---------|--------|
| Select note | Click file name | Highlights note, sets `selectedPath` |
| Expand/collapse folder | Click ▶/▼ arrow or folder name | Toggles folder visibility |
| Create note | Click ➕ → 📄 New Note | Creates `Untitled.md`, selects it |
| Create folder | Click ➕ → 📁 New Folder | Creates `New Folder/` |
| Rename | Double-click name or ✏️ button | Inline text input, Enter/Escape |
| Delete | 🗑️ button or right-click → Delete | Moves to trash, refreshes tree |
| Move (drag-drop) | Drag file/folder onto folder | Moves to target folder |

## Drag and Drop

Uses native HTML5 Drag and Drop API (not `svelte-dnd-action`):
- `dragstart`: Sets `text/plain` data to node path
- `dragover` on folders: Shows drop target highlight
- `drop` on folders: Calls `moveNode(sourcePath, targetPath/fileName)`
- Prevents dropping a folder into itself or its descendants
- Only folders accept drops (files are not drop targets)

## Context Menu

Right-clicking any node shows a context menu with:
- ✏️ Rename — enters inline rename mode
- 🗑️ Delete — moves to trash

Clicking the overlay closes the menu.

## Styling

- Tree sidebar: 240-320px width, `#fafafa` background, right border
- Indentation: `depth * 20 + 8` pixels per level
- Selected: `rgba(59, 130, 246, 0.15)` blue highlight
- Drag-over: `rgba(59, 130, 246, 0.25)` with dashed outline
- Hover actions appear on mouse enter with ✏️ and 🗑️ buttons

## Testing

**Test Coverage**: 106 total tests (70 new for Goal 2)

| Test File | Tests | Coverage |
|-----------|-------|----------|
| `src/utils/format.test.ts` | 30 | `formatFileSize`, `formatRelativeTime` |
| `src/stores/fileTree.test.ts` | 30 | Tree state, CRUD, expand/collapse, errors |
| `src/stores/selectedNote.test.ts` | 10 | Selection state, reset |

Store tests use mocked API client and reset store state between tests via `resetStore()`.

## API Endpoints Used

| Endpoint | Method | Store Function |
|----------|--------|---------------|
| `/api/v1/files` | GET | `refreshTree()` |
| `/api/v1/notes` | POST | `createNewNote()`, `createNewFolder()` |
| `/api/v1/notes/{path}` | DELETE | `deleteNode()` |
| `/api/v1/notes/move` | PUT | `moveNode()` |
