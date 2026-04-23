# Cursor Position Preservation

**Version**: 0.6.3 (frontend)
**Date**: 2026-04-16
**Status**: Implemented, P1 blockers fixed

## Overview

The cursor position preservation feature ensures that when a user navigates away from a note and later returns, their cursor (text selection) position is restored to where they left off. This works alongside the existing scroll position preservation feature to provide a seamless note-switching experience.

## Problem

When switching between notes in the hnotes editor, the TipTap editor is destroyed and recreated. Without cursor preservation, the cursor always resets to position 0 (beginning of document) when returning to a previously viewed note, even if the user was editing mid-document.

## Solution

### Storage Layer (router.svelte.ts)

A `cursorPositions` Map (parallel to the existing `scrollPositions` Map) stores the TipTap document offset for each note path:

```typescript
const cursorPositions = new Map<string, number>();
```

Three exported functions manage the cursor position store:

| Function | Signature | Description |
|----------|-----------|-------------|
| `saveCursorPosition` | `(path: string, position: number): void` | Stores cursor position for a note path |
| `getCursorPosition` | `(path: string): number \| undefined` | Retrieves saved cursor position, or `undefined` if none saved |
| `clearCursorPosition` | `(path: string): void` | Removes saved cursor position for a note path |

`resetStore()` clears both `scrollPositions` and `cursorPositions` Maps.

### Saving Cursor Position (NoteEditor.svelte)

Cursor position is saved at three points:

1. **On content changes** (P1-002 fix): The `handleContentChange()` function saves `editor.state.selection.from` whenever the editor content changes. This ensures cursor position is updated on every keystroke, not just on scroll events. This is the primary mechanism for keeping cursor position current.

2. **On scroll events** (continuous): The `handleScroll()` function saves `editor.state.selection.from` alongside scroll position whenever the editor content area is scrolled. This provides an additional update path.

3. **Before note switch** (P1-001 fix): When `selectedPath` changes, the `$effect` that calls `switchNote()` now saves the cursor position *before* calling `switchNote()`. This is critical because `switchNote()` synchronously clears `editingPath`, so any save attempt after `switchNote()` would fail (the old P1-001 bug).

### Restoring Cursor Position (NoteEditor.svelte)

When a new editor is created, cursor restoration happens inside a `requestAnimationFrame` callback with a specific ordering:

```
1. newEditor.commands.focus()              — Focus the editor (without 'start' arg to avoid scroll-to-top)
2. newEditor.commands.setTextSelection()    — Set cursor to saved position (clamped to docSize - 1)
3. scrollTop = savedScrollPosition          — Restore scroll position LAST (overrides any cursor-induced scroll)
```

**Ordering is critical**: `scrollTop` must be set *after* `setTextSelection()` because cursor positioning can cause the browser to scroll the cursor into view, which would override a previously set scroll position.

**Clamping**: The saved cursor position is clamped to `docSize - 1` to handle cases where the document has changed since the position was saved (e.g., content was deleted by another client).

## Key Design Decisions

### Why `editor.state.selection.from` instead of absolute coordinates?

TipTap uses ProseMirror's document model where positions are integer offsets into the document content. This is more stable than DOM-based coordinates (which change with rendering) and works correctly across editor recreations as long as the document content hasn't changed.

### Why save on content changes AND scroll events?

Saving only on scroll events (the original implementation) risks losing the position if the user types without scrolling — common for short notes or notes where the cursor stays visible within the viewport. The content-change save (P1-002 fix) ensures the cursor position is always up-to-date on every keystroke.

### Why save before `switchNote()` instead of in a separate `$effect`?

Svelte 5 `$effect` blocks execute in dependency order, but multiple `$effect` blocks reacting to the same signal (`selectedPath`) may execute in an unpredictable sequence. The original implementation had a separate `$effect` (#2) that tried to save cursor position before destroying the editor, but `switchNote()` in `$effect` #1 had already cleared `editingPath` to `null`, making the save condition (`editor && editingPath`) always fail. Moving the cursor save into `$effect` #1 before the `switchNote()` call (P1-001 fix) guarantees the save happens while `editingPath` still holds the correct value.

### Why separate Maps for scroll and cursor positions?

Scroll and cursor positions are independent concerns:
- Clearing scroll position shouldn't clear cursor position (and vice versa)
- They use different coordinate systems (pixel offset vs document offset)
- Testing independence is verified in the test suite

## P1 Blocker Fixes (v0.6.3)

### P1-001: Before-destroy cursor save was dead code

**Problem**: The `$effect` that called `switchNote()` (synchronously clearing `editingPath`) ran before the `$effect` that tried to save cursor position. Since `editingPath` was already `null` by the time the second `$effect` executed, `editor && editingPath` always evaluated to `false`, and cursor position was never saved before note switches.

**Fix**: Moved the cursor save into `$effect` #1, *before* the `switchNote()` call. This guarantees the save executes while `editingPath` still references the current note.

### P1-002: No cursor save on content change

**Problem**: Cursor position was only updated on scroll events via `handleScroll()`. If a user typed without scrolling (common for short notes or notes where the cursor stays visible), the saved cursor position stayed stale. Combined with P1-001 (the before-destroy fallback was dead code), there was no mitigation for this gap.

**Fix**: Added `saveCursorPosition(editingPath, editor.state.selection.from)` to `handleContentChange()`, ensuring cursor position is updated on every keystroke.

## Files Modified

| File | Change |
|------|--------|
| `src/stores/router.svelte.ts` | Added `cursorPositions` Map, `saveCursorPosition`, `getCursorPosition`, `clearCursorPosition` functions; updated `resetStore()` to clear cursor positions |
| `src/components/NoteEditor.svelte` | Added cursor save in `handleContentChange()` (P1-002); moved cursor save before `switchNote()` in `$effect` #1 (P1-001); removed dead cursor save from `$effect` #2; added cursor restore in editor creation effect with `focus() → setTextSelection() → scrollTop` ordering |
| `src/stores/router.test.ts` | Added 6 cursor position tests + 2 P1 pattern tests; updated `resetStore` test to verify cursor positions cleared |

## Test Coverage

8 tests in `router.test.ts` under the `cursor position preservation` describe block:

1. **saves and retrieves cursor positions** — Basic save/get roundtrip
2. **returns undefined for unsaved positions** — No false positives for unknown paths
3. **overwrites previous position** — Re-saving updates the stored value
4. **clears a specific cursor position** — `clearCursorPosition()` works
5. **clears all cursor positions on resetStore** — `resetStore()` clears the entire Map
6. **independent from scroll positions** — Clearing scroll position doesn't affect cursor position
7. **saves cursor position before switching notes (P1-001 pattern)** — Verifies cursor positions for different notes are stored independently
8. **updates cursor position on content change without scrolling (P1-002 pattern)** — Verifies cursor position can be updated multiple times without scroll events

Additionally, the `resetStore` integration test verifies that cursor positions are cleared alongside scroll positions and routing state.

## Limitations

- Cursor position is a ProseMirror document offset; if the document content changes between save and restore (e.g., another user edited the note), the cursor may land at an unexpected position. The clamping logic prevents out-of-bounds errors but doesn't guarantee semantic correctness.
- Cursor position is only preserved within a single browser session (stored in memory, not persisted to localStorage or the server).

## Related Features

- **Scroll Position Preservation** — Saves/restores the editor's scroll offset. Implemented alongside cursor preservation in the same `requestAnimationFrame` callback.
- **Auto-save with OCC** — Saves note content with optimistic concurrency control. Cursor preservation is orthogonal to content saving.
