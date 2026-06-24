/**
 * Tests for the pendingScroll store (§53 Phase 2a-bis).
 *
 * The store is the one-shot bridge between QueryEmbed's "go to source"
 * affordance (set on row click when a `line_number` column is present) and
 * NoteEditor's post-load cursor placement. These tests cover the
 * set / consume / non-matching-path / reset semantics without rendering
 * any Svelte component (the component wiring is covered by QueryEmbed's
 * own logic tests).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  setPendingScroll,
  consumePendingScroll,
  getPendingScroll,
  resetStore,
} from '@stores/pendingScroll.svelte';

describe('pendingScroll store', () => {
  beforeEach(() => {
    resetStore();
  });

  it('starts empty', () => {
    expect(getPendingScroll()).toBeNull();
  });

  it('stores the most recent path + line', () => {
    setPendingScroll('notes/foo.md', 12);
    expect(getPendingScroll()).toEqual({ path: 'notes/foo.md', line: 12 });
  });

  it('overwrites a prior pending target', () => {
    setPendingScroll('notes/a.md', 3);
    setPendingScroll('notes/b.md', 7);
    expect(getPendingScroll()).toEqual({ path: 'notes/b.md', line: 7 });
  });

  it('consumePendingScroll returns the line and clears when path matches', () => {
    setPendingScroll('notes/foo.md', 42);
    expect(consumePendingScroll('notes/foo.md')).toBe(42);
    expect(getPendingScroll()).toBeNull();
  });

  it('consumePendingScroll returns undefined when path does not match', () => {
    setPendingScroll('notes/foo.md', 42);
    expect(consumePendingScroll('notes/other.md')).toBeUndefined();
    // The non-matching entry is left intact for its own note.
    expect(getPendingScroll()).toEqual({ path: 'notes/foo.md', line: 42 });
  });

  it('consumePendingScroll returns undefined when nothing is pending', () => {
    expect(consumePendingScroll('notes/whatever.md')).toBeUndefined();
  });

  it('consumePendingScroll only fires once per set', () => {
    setPendingScroll('notes/foo.md', 5);
    expect(consumePendingScroll('notes/foo.md')).toBe(5);
    expect(consumePendingScroll('notes/foo.md')).toBeUndefined();
  });

  it('resetStore clears the pending target', () => {
    setPendingScroll('notes/foo.md', 9);
    resetStore();
    expect(getPendingScroll()).toBeNull();
    expect(consumePendingScroll('notes/foo.md')).toBeUndefined();
  });
});