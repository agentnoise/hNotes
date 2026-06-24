/**
 * QueryEmbed "go to source" logic tests (§53 Phase 2a).
 *
 * Svelte 5 components with `$effect`/`$state` can't be rendered in jsdom
 * (lifecycle_function_unavailable), so these tests verify the column
 * resolution + open-row wiring logic that QueryEmbed.svelte uses, without
 * mounting the component. The logic is mirrored here as pure functions to
 * keep the coverage faithful to the component's behaviour:
 *
 *   - a notes-source result exposes a hidden `_path` column → clickable rows
 *   - a database-source result exposes a visible `path` column → clickable rows
 *   - a `line_number` column paired with `path` sets a pending scroll target
 *   - case-insensitive matching on `path` / `line_number` (not `_path`)
 *
 * The real openRow in QueryEmbed calls `openTab(path)` and, when a line is
 * present, `setPendingScroll(path, line)`. These tests assert both effects
 * against the real stores.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { DbQueryColumn, UnifiedQueryResponse } from '@app-types/index';
import {
  openTab,
  getActiveTab,
  resetStore as resetTabsStore,
} from '@stores/tabs.svelte';
import {
  setPendingScroll,
  consumePendingScroll,
  getPendingScroll,
  resetStore as resetPendingScrollStore,
} from '@stores/pendingScroll.svelte';

/** Case-insensitive column lookup — mirrors QueryEmbed.colIndexCI. */
function colIndexCI(columns: DbQueryColumn[], name: string): number {
  const lower = name.toLowerCase();
  return columns.findIndex((c) => c.name.toLowerCase() === lower);
}

/** Exact column lookup — mirrors QueryEmbed.colIndex. */
function colIndex(columns: DbQueryColumn[], name: string): number {
  return columns.findIndex((c) => c.name === name);
}

/** Mirrors QueryEmbed.hasPath: true when either hidden `_path` or visible
 *  `path` is present. */
function hasPath(columns: DbQueryColumn[]): boolean {
  return colIndex(columns, '_path') >= 0 || colIndexCI(columns, 'path') >= 0;
}

/** Mirrors QueryEmbed.rowPath + openRow: resolve the path, set the pending
 *  scroll when a line is present, then openTab. */
function openRow(columns: DbQueryColumn[], row: unknown[]): void {
  const pathIdx = colIndex(columns, '_path');
  const visiblePathIdx = colIndexCI(columns, 'path');
  const lineIdx = colIndexCI(columns, 'line_number');
  let path = '';
  if (pathIdx >= 0 && typeof row[pathIdx] === 'string' && row[pathIdx]) {
    path = row[pathIdx] as string;
  } else if (visiblePathIdx >= 0 && typeof row[visiblePathIdx] === 'string' && row[visiblePathIdx]) {
    path = row[visiblePathIdx] as string;
  }
  if (!path) return;
  if (lineIdx >= 0) {
    const lineVal = row[lineIdx];
    const line = typeof lineVal === 'number' ? lineVal : parseInt(String(lineVal), 10);
    if (Number.isFinite(line) && line > 0) {
      setPendingScroll(path, line);
    }
  }
  openTab(path);
}

function makeResponse(columns: DbQueryColumn[], rows: unknown[][], source: 'notes' | 'database'): UnifiedQueryResponse {
  return {
    columns,
    rows,
    editable: false,
    injected_row_id: false,
    sources: [],
    skipped: [],
    source,
  };
}

describe('QueryEmbed go-to-source logic', () => {
  beforeEach(() => {
    resetTabsStore();
    resetPendingScrollStore();
  });

  describe('hasPath detection', () => {
    it('detects notes-source hidden _path column', () => {
      const cols: DbQueryColumn[] = [
        { name: '_path', col_id: null, type: null, options: [] },
        { name: 'name', col_id: null, type: null, options: [] },
      ];
      expect(hasPath(cols)).toBe(true);
    });

    it('detects database-source visible path column', () => {
      const cols: DbQueryColumn[] = [
        { name: 'text', col_id: null, type: null, options: [] },
        { name: 'path', col_id: null, type: null, options: [] },
        { name: 'line_number', col_id: null, type: null, options: [] },
      ];
      expect(hasPath(cols)).toBe(true);
    });

    it('returns false when neither handle is present', () => {
      const cols: DbQueryColumn[] = [
        { name: 'text', col_id: null, type: null, options: [] },
        { name: 'done', col_id: null, type: null, options: [] },
      ];
      expect(hasPath(cols)).toBe(false);
    });

    it('matches visible path case-insensitively', () => {
      const cols: DbQueryColumn[] = [
        { name: 'TEXT', col_id: null, type: null, options: [] },
        { name: 'Path', col_id: null, type: null, options: [] },
      ];
      expect(hasPath(cols)).toBe(true);
    });
  });

  describe('notes-source openRow (hidden _path)', () => {
    it('opens the note via openTab', () => {
      const res = makeResponse(
        [
          { name: '_path', col_id: null, type: null, options: [] },
          { name: 'name', col_id: null, type: null, options: [] },
        ],
        [['notes/hello.md', 'Hello']],
        'notes',
      );
      openRow(res.columns, res.rows[0]);
      expect(getActiveTab()).toBe('notes/hello.md');
      // No line_number column → no pending scroll.
      expect(getPendingScroll()).toBeNull();
    });
  });

  describe('database-source openRow (visible path)', () => {
    it('opens the source note via openTab', () => {
      const res = makeResponse(
        [
          { name: 'text', col_id: null, type: null, options: [] },
          { name: 'path', col_id: null, type: null, options: [] },
          { name: 'line_number', col_id: null, type: null, options: [] },
        ],
        [['write spec', 'tasks/todo.md', 14]],
        'database',
      );
      openRow(res.columns, res.rows[0]);
      expect(getActiveTab()).toBe('tasks/todo.md');
    });

    it('sets a pending scroll target when line_number is present', () => {
      const res = makeResponse(
        [
          { name: 'text', col_id: null, type: null, options: [] },
          { name: 'path', col_id: null, type: null, options: [] },
          { name: 'line_number', col_id: null, type: null, options: [] },
        ],
        [['write spec', 'tasks/todo.md', 14]],
        'database',
      );
      openRow(res.columns, res.rows[0]);
      expect(getPendingScroll()).toEqual({ path: 'tasks/todo.md', line: 14 });
    });

    it('does not set a pending scroll when line_number is absent', () => {
      const res = makeResponse(
        [
          { name: 'text', col_id: null, type: null, options: [] },
          { name: 'path', col_id: null, type: null, options: [] },
        ],
        [['write spec', 'tasks/todo.md']],
        'database',
      );
      openRow(res.columns, res.rows[0]);
      expect(getActiveTab()).toBe('tasks/todo.md');
      expect(getPendingScroll()).toBeNull();
    });

    it('coerces stringified line numbers', () => {
      const res = makeResponse(
        [
          { name: 'text', col_id: null, type: null, options: [] },
          { name: 'path', col_id: null, type: null, options: [] },
          { name: 'line_number', col_id: null, type: null, options: [] },
        ],
        [['write spec', 'tasks/todo.md', '23']],
        'database',
      );
      openRow(res.columns, res.rows[0]);
      expect(getPendingScroll()).toEqual({ path: 'tasks/todo.md', line: 23 });
    });

    it('ignores invalid / non-positive line numbers', () => {
      const res = makeResponse(
        [
          { name: 'text', col_id: null, type: null, options: [] },
          { name: 'path', col_id: null, type: null, options: [] },
          { name: 'line_number', col_id: null, type: null, options: [] },
        ],
        [['write spec', 'tasks/todo.md', 0]],
        'database',
      );
      openRow(res.columns, res.rows[0]);
      expect(getActiveTab()).toBe('tasks/todo.md');
      expect(getPendingScroll()).toBeNull();
    });

    it('does nothing when path is empty', () => {
      const res = makeResponse(
        [
          { name: 'text', col_id: null, type: null, options: [] },
          { name: 'path', col_id: null, type: null, options: [] },
          { name: 'line_number', col_id: null, type: null, options: [] },
        ],
        [['write spec', '', 14]],
        'database',
      );
      const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
      openRow(res.columns, res.rows[0]);
      expect(getActiveTab()).toBeNull();
      expect(getPendingScroll()).toBeNull();
      spy.mockRestore();
    });
  });

  describe('consumePendingScroll end-to-end', () => {
    it('QueryEmbed-side set is consumable from NoteEditor side', () => {
      const res = makeResponse(
        [
          { name: 'text', col_id: null, type: null, options: [] },
          { name: 'path', col_id: null, type: null, options: [] },
          { name: 'line_number', col_id: null, type: null, options: [] },
        ],
        [['write spec', 'tasks/todo.md', 31]],
        'database',
      );
      openRow(res.columns, res.rows[0]);
      // NoteEditor consumes after the doc loads for the matching path.
      expect(consumePendingScroll('tasks/todo.md')).toBe(31);
      // Second consume is a no-op (one-shot).
      expect(consumePendingScroll('tasks/todo.md')).toBeUndefined();
    });
  });
});