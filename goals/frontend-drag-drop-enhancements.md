---
goal_id: frontend-drag-drop-enhancements
phase: Full
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [frontend-import-export]
requirements_refs:
  - requirements.md#19-drag-and-drop-enhancements
---

# Goal: Frontend — Drag-and-Drop Enhancements

## Objective

Improve the file tree internal drag-and-drop experience with drop position indicators (before/after/inside), auto-expand on hover, invalid drop rejection, and drag preview customization. External file drop and baseline drag-and-drop are already working from the `frontend-import-export` goal — this goal adds the polish that makes internal drag-and-drop feel native.

## Already Shipped (from frontend-import-export)

- ✅ `draggable="true"` on tree nodes
- ✅ `handleDragStart` sets `text/plain` data and `effectAllowed = 'move'`
- ✅ `handleDragOver` on folders with `.drag-over` (blue) and `.drag-over-external` (green) CSS classes
- ✅ `handleDragLeave` clears highlight
- ✅ `handleDrop` moves items via `moveNode()` for internal drag, `startImport()` for external drag
- ✅ Invalid drop prevention: parent onto descendant blocked, self-drop blocked, same-folder no-op
- ✅ External file drop onto FileTree container with "Drop files to import" overlay
- ✅ CSS custom properties: `--color-drag-over`, `--color-drag-active`, `--color-drag-external`, `--color-drag-external-border` (both themes)

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Drop position | Mouse Y relative to target row: top 25% = before, bottom 25% = after, middle 50% = inside (folders only) | Standard UX pattern (VS Code, Finder) |
| Drop indicators | CSS pseudo-element lines (before/after) + background highlight (inside) | Lightweight, no extra DOM elements |
| Auto-expand delay | 500ms hover before expanding a collapsed folder | Standard UX pattern (Finder, VS Code) |
| Invalid drop highlight | Red outline/background on target | Immediate visual feedback for disallowed operations |
| Drag preview | Custom drag image via `DataTransfer.setDragImage()` showing just the node name | Cleaner than browser default (whole row screenshot) |

## Tasks

1. **Add drop position computation to `FileTreeNode.svelte`**:
   - In `handleDragOver`, compute whether the cursor is in the top 25%, middle 50%, or bottom 25% of the node row
   - For files: only before/after (no inside — files can't receive drops)
   - For folders: before/after/inside depending on cursor position
   - Track position in a `$state` variable: `dropPosition: 'before' | 'after' | 'inside' | null`

2. **Add CSS classes and styles for drop position indicators** in `FileTreeNode.svelte` `<style>` block and `theme.css`:
   - `.drag-before` — 2px blue line above the node row (use `::before` pseudo-element with `box-shadow` or `border-top`)
   - `.drag-after` — 2px blue line below the node row (use `::after` pseudo-element with `box-shadow` or `border-bottom`)
   - `.drag-inside` — blue background tint on folder (reuse existing `--color-drag-over`)
   - `.drag-invalid` — red outline/background using `--color-danger` tokens
   - Add dark theme overrides for any new `--color-drag-*` tokens to `theme.css`

3. **Update `handleDragOver` to set position-aware CSS classes**:
   - Apply `.drag-before`, `.drag-after`, or `.drag-inside` class to the `.tree-node` element based on `dropPosition`
   - For invalid drop targets (parent onto descendant), apply `.drag-invalid` class
   - Keep existing `.drag-over` / `.drag-over-external` behavior for external drops

4. **Add auto-expand on hover**:
   - When `handleDragOver` fires on a collapsed folder, start a 500ms `setTimeout`
   - On timer fire, toggle the folder expanded via `toggleExpanded(node.path)`
   - Cancel the timer on `handleDragLeave` or `handleDrop`
   - Reset the timer if the drag moves to a different node

5. **Add invalid drop visual feedback**:
   - In `handleDragOver`, check if the source path is an ancestor of the target (already done in `handleDrop`)
   - If invalid: apply `.drag-invalid` class, set `dropEffect = 'none'`
   - Clear on `handleDragLeave`

6. **Customize drag preview image**:
   - In `handleDragStart`, create a small off-screen element with just the node name
   - Call `e.dataTransfer.setDragImage(element, 0, 0)` with the custom element
   - Remove the element after setting the drag image

7. **Write tests**:
   - `dropPosition` computation: test top 25% = before, middle = inside (folder) / before (file), bottom 25% = after
   - Invalid drop detection: test that parent paths produce `.drag-invalid`
   - Auto-expand timer: test that timer starts/cancels/fires correctly (use `vi.useFakeTimers()`)
   - Add tests to `fileTree.test.ts` or new `fileTreeDrag.test.ts`

8. **Bump version** in `package.json`.

## Acceptance Criteria

- [ ] Dragging a note/folder over another node shows a blue line above the target when cursor is in the top 25% (`.drag-before`)
- [ ] Dragging a note/folder over another node shows a blue line below the target when cursor is in the bottom 25% (`.drag-after`)
- [ ] Dragging a note/folder over a folder shows a blue background when cursor is in the middle 50% (`.drag-inside`)
- [ ] Dragging a note over a file does NOT show `.drag-inside` (only `.drag-before`/`.drag-after`)
- [ ] Dragging over a collapsed folder for 500ms auto-expands it
- [ ] Moving the drag away before 500ms cancels the auto-expand timer
- [ ] Dropping a parent onto its descendant shows a red `.drag-invalid` indicator and the drop is rejected
- [ ] Dropping an item onto itself shows a red `.drag-invalid` indicator and nothing happens
- [ ] The drag preview image shows only the node name, not the entire row
- [ ] External file drag still shows the green `.drag-over-external` indicator and "Drop files to import" overlay
- [ ] Dropping on a folder still moves the item into that folder (existing behavior preserved)
- [ ] All existing tests (1311+) continue to pass
- [ ] Dark theme has matching overrides for any new CSS custom properties

## Out of Scope

- Cross-workspace drag-and-drop (items can only be moved within the same workspace)
- Drag-and-drop between browser tabs
- Touch/mobile drag interactions (desktop only for now)
- Reordering within a folder via before/after position (backend only supports move-into-folder, not reorder — before/after indicators show where the item will end up as a sibling, but the backend `moveNode` resolves the name collision)
- Multi-select drag (selected items move as a batch) — deferred to future goal

## Notes

- The backend `PUT /api/v1/notes/move` endpoint moves a note/folder to a new path. It does NOT support positional reordering — the file system determines order (alphabetical). The before/after indicators help users understand which folder the item will land in as a sibling, not precise ordering.
- The `--color-drag-over` and `--color-drag-active` tokens already exist in `theme.css`. New tokens should follow the same pattern.
- Use `var(--color-interactive)` or `var(--color-primary)` for the blue drop indicator lines to stay theme-consistent.
- Use `var(--color-danger)` / `var(--color-danger-ghost)` for the red invalid-drop indicator.