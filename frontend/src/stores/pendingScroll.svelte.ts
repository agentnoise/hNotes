/**
 * pendingScroll — a one-shot "open this note and scroll to this line" target
 * set by §53 Phase 2a's generic "go to source" affordance in `QueryEmbed.svelte`.
 *
 * The flow: a `query` result row carries a visible `path` column (and an
 * optional `line_number` column). Clicking the row calls `openTab(path)` and,
 * when a line is present, `setPendingScroll(path, line)` here. `NoteEditor`
 * consumes it after the doc loads — mapping the 1-based markdown line → a
 * TipTap/ProseMirror document position and placing the cursor there.
 *
 * Single-consumption: `consumePendingScroll(path)` returns and clears the
 * stored line if it matches the just-loaded path; non-matching entries are
 * left untouched so a stale pending scroll from a previous tab switch can't
 * hijack a different note. `resetStore()` clears it for test isolation.
 */

interface PendingScroll {
  path: string;
  line: number;
}

let pending: PendingScroll | null = $state(null);

/**
 * Record a pending scroll-to-line for a note path. Overwrites any prior
 * pending target — only the most recent click matters.
 */
export function setPendingScroll(path: string, line: number): void {
  pending = { path, line };
}

/**
 * Read (and clear) the pending scroll for the given path. Returns the 1-based
 * line number when the stored path matches, else `undefined`. Non-matching
 * entries are not consumed — they belong to a different note that may still
 * be loaded later.
 */
export function consumePendingScroll(path: string): number | undefined {
  if (pending && pending.path === path) {
    const line = pending.line;
    pending = null;
    return line;
  }
  return undefined;
}

/** Peek without consuming (diagnostics / tests). */
export function getPendingScroll(): PendingScroll | null {
  return pending;
}

/** Reset (test isolation). */
export function resetStore(): void {
  pending = null;
}