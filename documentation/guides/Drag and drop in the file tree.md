# Drag-and-Drop Enhancements (Frontend)

## Overview

Enhanced the file tree drag-and-drop experience with drop position indicators (before/after/inside), auto-expand on hover, invalid drop rejection, and custom drag preview. External file drop with green overlay and "Drop files to import" remains unchanged.

**Added in**: v0.10.37

---

## Drop Position Indicators

When dragging a note or folder over another tree node, visual indicators appear based on the cursor position within the target row:

| Cursor Position | Target Type | Indicator       | CSS Class      |
| --------------- | ----------- | --------------- | -------------- |
| Top 25%         | Any         | Blue line above | `.drag-before` |
| Bottom 25%      | Folder      | Blue line below | `.drag-after`  |
| Bottom 25%      | File        | Blue line below | `.drag-after`  |
| Middle 50%      | Folder      | Blue background | `.drag-inside` |
| Top 50%         | File        | Blue line above | `.drag-before` |
| Bottom 50%      | File        | Blue line below | `.drag-after`  |

Files cannot receive "inside" drops — only before/after indicators are shown.

### Drop Position Semantics

- **Inside** (`drop-inside`): Item will be moved into the target folder as a child.
- **Before** (`drag-before`): Item will be placed as a sibling above the target. The actual target path is the target's parent folder.
- **After** (`drag-after`): Item will be placed as a sibling below the target. The actual target path is the target's parent folder.

> **Note**: The backend `PUT /api/v1/notes/move` endpoint moves a note/folder to a new path but does NOT support positional reordering. The file system determines alphabetical order. Before/after indicators help users understand which folder the item will land in as a sibling.

## Auto-Expand on Hover

When dragging over a collapsed folder for 500ms, the folder auto-expands to reveal its children. The timer is cancelled on `dragleave` or `drop`, so moving the cursor away before 500ms cancels the expansion.

## Invalid Drop Feedback

When attempting to drop a parent folder onto its own descendant, or dropping an item onto itself, a red `.drag-invalid` indicator appears:

- Red background tint: `var(--color-drag-invalid-bg)`
- Red border: `var(--color-drag-invalid-border)`
- `dropEffect` is set to `'none'`

The drop is rejected — no move operation occurs.

## Custom Drag Preview

The `handleDragStart` function creates a custom drag preview image showing just the node name (e.g., "My Note" instead of the entire row screenshot). This uses `e.dataTransfer.setDragImage()` with a temporary off-screen DOM element that is removed after the next animation frame.

## Shared Drag Source State

### Store: `fileTree.svelte.ts`

Two new exports support the drag state:

- `getDragSourcePath(): string | null` — returns the path of the currently-dragged node (set during `dragstart`, cleared on `dragend`)
- `setDragSourcePath(path: string | null): void` — sets/clears the drag source path

**Why a store variable?** The HTML5 Drag and Drop API restricts `dataTransfer.getData()` during `dragover` events for security reasons. The shared store variable allows any `FileTreeNode` instance to determine the drag source during `dragover`, enabling invalid-drop detection (parent→descendant, self-drop).

## CSS Custom Properties

### New Properties (light theme / dark theme)

| Property                      | Light Theme               | Dark Theme                  | Purpose                                                       |
| ----------------------------- | ------------------------- | --------------------------- | ------------------------------------------------------------- |
| `--color-drag-indicator`      | `#3b82f6`                 | `#818cf8`                   | Color of before/after drop indicator lines and inside-outline |
| `--color-drag-invalid-bg`     | `rgba(239, 68, 68, 0.15)` | `rgba(248, 113, 113, 0.15)` | Background tint for invalid drop targets                      |
| `--color-drag-invalid-border` | `#dc2626`                 | `#f87171`                   | Border color for invalid drop targets                         |

### Existing Properties (unchanged)

| Property                       | Purpose                                                    |
| ------------------------------ | ---------------------------------------------------------- |
| `--color-drag-over`            | Background tint for "inside" drop indicator (blue)         |
| `--color-drag-active`          | Formerly used for `.drag-over`; retained for compatibility |
| `--color-drag-external`        | Green background tint for external file drops              |
| `--color-drag-external-border` | Green dashed border for external file drops                |

## Component: `FileTreeNode.svelte`

### New `$state` Variables

| Variable          | Type                                      | Purpose                                                            |
| ----------------- | ----------------------------------------- | ------------------------------------------------------------------ |
| `dropPosition`    | `'before' \| 'after' \| 'inside' \| null` | Computed drop position based on cursor Y                           |
| `isInvalidDrop`   | `boolean`                                 | Whether current drop target is invalid (parent→descendant or self) |
| `autoExpandTimer` | `ReturnType<typeof setTimeout> \| null`   | Timer handle for auto-expand on hover                              |

### Modified Event Handlers

| Handler           | Changes                                                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handleDragStart` | Sets `setDragSourcePath()` in fileTree store; creates custom drag preview                                                                          |
| `handleDragOver`  | Computes `dropPosition` from cursor Y ratio; detects invalid drops via `getDragSourcePath()`; manages `autoExpandTimer` for 500ms folder expansion |
| `handleDragLeave` | Clears `dropPosition`, `isInvalidDrop`, `autoExpandTimer`                                                                                          |
| `handleDrop`      | Uses `dropPosition` to compute target path (inside folder vs. sibling); clears all drag state and auto-expand timer                                |
| `handleDragEnd`   | Clears `setDragSourcePath(null)` and all drag state                                                                                                |

### CSS Classes

| Class                 | Selector                                   | Visual                               |
| --------------------- | ------------------------------------------ | ------------------------------------ |
| `.drag-before`        | `.tree-node.drag-before .node-row::before` | 2px blue line above row              |
| `.drag-after`         | `.tree-node.drag-after .node-row::after`   | 2px blue line below row              |
| `.drag-inside`        | `.tree-node.drag-inside .node-row`         | Blue background + solid blue outline |
| `.drag-invalid`       | `.tree-node.drag-invalid .node-row`        | Red background + solid red outline   |
| `.drag-over-external` | `.tree-node.drag-over-external .node-row`  | Green dashed outline (unchanged)     |

---

## Tests

### `src/stores/fileTree.test.ts` — Drag Source Path Store

- `getDragSourcePath()` returns `null` after reset
- `setDragSourcePath()` stores a path
- `setDragSourcePath(null)` clears the path
- Overwriting previous value works
- `resetStore()` clears the drag source path

### `src/components/fileTreeDrag.test.ts` — Drop Position & Invalid Drop

**Drop position computation** (`computeDropPosition`):

- Top 25% → `'before'`, middle 50% → `'inside'`, bottom 25% → `'after'` for folders
- Top 50% → `'before'`, bottom 50% → `'after'` for files (never `'inside'`)
- Boundary conditions at 0.25, 0.5, 0.75
- Clamping for ratios < 0 and > 1

**Invalid drop detection** (`isInvalidDrop`):

- Self-drop is invalid
- Parent→descendant is invalid
- Child→parent is valid
- Sibling drops are valid
- Unrelated paths are valid
- `null` source path is not invalid

**Auto-expand timer** (using `vi.useFakeTimers()`):

- Folder expands after 500ms timer fires
- Clearing timeout before 500ms cancels expansion
- Moving to a different folder cancels first timer but allows second
