# Multi-Select File Tree (Frontend)

## Overview

The multi-select feature allows users to select multiple notes and folders in the file tree using standard desktop conventions (Ctrl/Cmd+Click for toggle, Shift+Click for range). When multiple items are selected, a floating action bar appears at the bottom of the file tree offering bulk operations: Move to Trash and Move to….

**Added in**: v0.7.50

---

## Architecture

### Store: `multiSelect.svelte.ts`

Manages the multi-selection state independently from single-note selection (`selectedNote.svelte.ts`). Uses a `SvelteSet<string>` for reactive set tracking.

**Exports**:
- `isMultiSelected(path)` — check if a path is in the multi-selection
- `addToSelection(path)` — add a path
- `removeFromSelection(path)` — remove a path
- `toggleInSelection(path)` — toggle a path in/out
- `clearMultiSelection()` — clear all selections and reset anchor
- `getMultiSelectedPaths()` — return all selected paths as array
- `getMultiSelectionCount()` — return the count of selected items
- `setLastClickedPath(path)` / `getLastClickedPath()` — anchor for Shift+Click range
- `flattenTree(nodes, isExpandedFn)` — depth-first flatten of visible tree paths
- `selectRange(flatPaths, from, to)` — select range between two paths
- `selectAll(paths)` — select all given paths
- `resetMultiSelect()` — reset store (for testing)

### Component: `MultiSelectActionBar.svelte`

Rendered at the bottom of the file tree panel (position: sticky) when selection count > 0. Shows:
- Item count ("3 items selected")
- Trash button — calls `batchTrash` API
- Move button — opens a simple modal for destination path, calls `batchMove` API
- Clear button (✕) — clears the selection

On partial batch failure, a toast notification reports the failure count.

### API: `client.ts` Additions

- `batchTrash(paths, root?)` → `POST /api/v1/batch/trash`
- `batchMove(paths, destination, root?)` → `POST /api/v1/batch/move`

Both return `{ succeeded: string[], failed: BatchFailure[] }`.

### Types: `index.ts` Additions

```typescript
interface BatchFailure {
  path: string;
  error: string;
}

interface BatchTrashResponse {
  succeeded: string[];
  failed: BatchFailure[];
}

interface BatchMoveResponse {
  succeeded: string[];
  failed: BatchFailure[];
}
```

---

## Interaction Model

### Click Handling in FileTreeNode

The `handleClick` function processes three cases:

1. **Ctrl/Cmd+Click**: Toggles the clicked item in/out of the multi-selection. Sets the anchor path.

2. **Shift+Click**: Clears any existing multi-selection, then selects all items between the last-clicked anchor and the clicked item in depth-first visible order. If no anchor exists, falls back to selecting just the clicked item. Sets the anchor path.

3. **Plain click**: Clears any existing multi-selection, sets the anchor path, and performs the normal action (open note or toggle folder).

### Keyboard and Empty Space

- **Escape key**: Clears the multi-selection. Registered in `FileTree.svelte` via a global keydown listener.
- **Empty space click**: Clicking the tree-content background (not on a node) clears the multi-selection. Registered in `FileTree.svelte`.

### Visual Styling

Multi-selected items get:
- Background: `var(--color-surface-multi-selected)` — indigo-tinted highlight
- Left border accent: 3px solid `var(--color-primary)` with negative margin to avoid layout shift

---

## CSS Custom Properties

| Property | Light | Dark |
|---|---|---|
| `--color-surface-multi-selected` | `rgba(99, 102, 241, 0.12)` | `rgba(129, 140, 248, 0.18)` |

Defined in all three theme sections (`:root`, `[data-theme="light"]`, `[data-theme="dark"]`).

---

## Design Decisions

1. **Separate from single-note selection**: Multi-selection state is independent. The editor continues showing whatever note was last opened. This matches how file managers (Explorer, Finder) work.
2. **Visible items only for range selection**: `flattenTree` only includes items whose parent folders are expanded. Collapsed items cannot be Shift+Click selected.
3. **Anchor always updated**: Every click (including plain clicks) updates `lastClickedPath`, so Shift+Click always has a valid anchor point.
4. **Best effort with error feedback**: Batch operations process all items and report partial failures via toast, consistent with the backend's best-effort model.
5. **Sticky action bar**: The action bar uses `position: sticky; bottom: 0` so it stays visible even when the tree is scrolled.
