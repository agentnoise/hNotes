# Undo Toast After Delete — Feature Documentation

**Version**: v0.7.11 (initially — stable through v0.7.54)
**Date**: 2026-04-17  
**Goal**: Frontend Goal 8 (remaining P1 task)

## Overview

When a user deletes a note or folder via the file tree, a toast notification appears at the bottom-center of the screen with an "Undo" button. This provides a quick, reversible deletion workflow — the user can restore the deleted item immediately without navigating to the trash view.

## UX Decision: Confirm Dialog Kept

The `confirm()` dialog was **kept** in `FileTreeNode.handleDelete()`. Rationale:

1. **Accidental click prevention**: Even though deletion is reversible via trash, the confirm dialog prevents accidental clicks from disrupting the user's workflow.
2. **Intent confirmation**: The confirm dialog ensures the user consciously chose to delete, making the undo toast a convenient safety net rather than a replacement for confirmation.
3. **Consistent with existing behavior**: No change to the existing delete flow means no regression in user expectations.

## Components

### Toast Store (`src/stores/toast.svelte.ts`)

Reactive toast notification store using Svelte 5 runes.

**Exports:**

| Function | Description |
|----------|-------------|
| `getToast()` | Returns current `ToastData` or `null` |
| `showToast(message, onUndo?, autoDismissMs?)` | Shows a toast with optional undo callback. Default auto-dismiss: 5 seconds. |
| `dismissToast()` | Immediately dismisses the current toast |
| `handleUndo()` | Calls the `onUndo` callback; returns `true` on success, `false` on failure/no callback |
| `resetStore()` | Resets all state (for testing) |

**ToastData Interface:**

```typescript
interface ToastData {
  id: number;           // Unique instance ID
  message: string;     // Display message
  onUndo?: () => Promise<void>;  // Undo callback
  undoInProgress: boolean;      // Loading state during undo
  undoError: string | null;     // Error message if undo failed
}
```

**Behavior:**
- Only one toast at a time — new toast replaces previous
- Auto-dismiss timer resets when new toast is shown
- Auto-dismiss timer is cancelled immediately when undo starts (prevents race condition)
- Undo shows "Restoring…" during async operation, or "Retry" on error
- On undo success: toast dismisses immediately
- On undo failure: toast shows error message, user can retry via "Retry" button
- `resetStore()` clears timers and resets ID counter for test isolation

### Toast Component (`src/components/Toast.svelte`)

Fixed-position toast notification rendered at bottom-center of the screen.

**Features:**
- Slide-up animation on enter (CSS `@keyframes slide-up`)
- Dark background (#1f2937) with light text (#f9fafb)
- Blue "Undo" button (#3b82f6) with hover state (#2563eb)
- Dismiss button (✕) in top-right area
- Shows "Restoring…" text while undo is in progress (button disabled)
- Shows error message in red (#fca5a5) if undo fails
- Accessible: `role="status"` for screen reader announcement

**Integration:** Rendered in `App.svelte` as `<Toast />` inside the app layout div.

### FileTreeNode Integration (`src/components/FileTreeNode.svelte`)

```typescript
function handleDelete(): void {
  const itemName = node.is_dir ? node.name : displayName;
  if (!confirm(`Delete "${itemName}"? It will be moved to trash.`)) return;
  deleteNode(node.path).then((trashId) => {
    if (trashId) {
      showToast(`${itemName} deleted.`, async () => {
        await restoreItem(trashId);
      });
    }
  }).catch((err: unknown) => {
    console.error('Delete operation failed:', err);
  });
  contextMenu = null;
  showAddMenu = false;
}
```

**Key changes:**
1. `deleteNode()` return value (trash ID) is now captured
2. On successful delete, `showToast()` is called with the item name and an undo callback
3. The undo callback calls `restoreItem(trashId)` which restores the item from trash and refreshes the file tree
4. If `deleteNode()` returns `null` (error), no toast is shown

## Test Coverage

27 tests covering:
- Initial state (null toast)
- `showToast()`: message, undo callback, auto-dismiss timer (default 5s, custom timeout), replacing previous toast, ID incrementing
- `dismissToast()`: immediate dismiss, timer cancellation, no-op when no toast
- `handleUndo()`: callback invocation, dismiss on success, timer cancellation at start of undo (P2-014 fix), timer cancellation on success, returns false on no toast/no callback, undo progress state, error display, retry after error, toast replacement safety
- `resetStore()`: clears state, cancels timer, resets ID counter

### Toast Component Integration Tests (`src/components/Toast.test.ts`)

9 tests covering the delete-then-undo flow:
- Shows undo toast after successful delete with correct message
- No toast when deleteNode returns null (error case)
- Folder name displayed correctly in toast
- Auto-dismiss after 5 seconds
- New delete replaces previous toast
- Restore fails: error message shown in toast, undo can be retried
- Manual dismiss: immediate dismiss, dismissed toast cannot be undone

## File Changes

| File | Change |
|------|--------|
| `src/stores/toast.svelte.ts` | **NEW** — Reactive toast store |
| `src/stores/toast.test.ts` | **NEW** — 27 unit tests for toast store |
| `src/components/Toast.svelte` | **NEW** — Toast UI component |
| `src/components/Toast.test.ts` | **NEW** — 9 integration tests for delete-undo flow |
| `src/components/FileTreeNode.svelte` | **MODIFIED** — Added imports for `showToast` and `restoreItem`; modified `handleDelete()` to capture trash ID and show toast; added `.catch()` for error handling |
| `src/App.svelte` | **MODIFIED** — Added `Toast` component import and `<Toast />` in layout |
| `package.json` | **MODIFIED** — Version bump to 0.7.11 |

## Changelog

### v0.7.11 — Round 12 P2 Fixes

- **[P2-014]** Fixed auto-dismiss timer race condition in `handleUndo()`: timer is now cleared immediately at the start of the undo operation, preventing the toast from being dismissed mid-restore when the user clicks Undo near the end of the 5-second window.
- **[P2-015]** Added "Retry" button in error state: when undo fails, the action button now shows "Retry" instead of being hidden, making the retry capability visible to the user.
- **[P3-001]** Changed `role="alert"` to `role="status"` for correct semantics (removed redundant `aria-live="polite"`).
- **[P3-003]** Added `.catch()` handler to `handleDelete()` Promise chain in FileTreeNode.svelte to prevent unhandled rejection.
