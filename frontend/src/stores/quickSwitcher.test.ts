/**
 * Unit tests for the §65 quick-switcher store — the pure note-flattening and
 * fuzzy-ranking helpers plus the open/close state.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { FileNode } from '@app-types/index';
import {
  flattenNotes,
  rankNotes,
  isSwitcherOpen,
  openSwitcher,
  closeSwitcher,
  toggleSwitcher,
  resetStore,
  type NoteEntry,
} from './quickSwitcher.svelte';

function file(path: string): FileNode {
  return { name: path.split('/').pop() ?? path, path, is_dir: false, children: null };
}
function dir(path: string, children: FileNode[]): FileNode {
  return { name: path.split('/').pop() ?? path, path, is_dir: true, children };
}

describe('quickSwitcher store', () => {
  beforeEach(() => resetStore());

  describe('flattenNotes', () => {
    it('collects leaf files depth-first and skips directories', () => {
      const tree: FileNode[] = [
        file('Inbox.md'),
        dir('Projects', [file('Projects/Alpha.md'), dir('Projects/Sub', [file('Projects/Sub/Deep.md')])]),
      ];
      const flat = flattenNotes(tree);
      expect(flat.map((n) => n.path)).toEqual([
        'Inbox.md',
        'Projects/Alpha.md',
        'Projects/Sub/Deep.md',
      ]);
    });

    it('handles empty and childless directory nodes', () => {
      expect(flattenNotes([])).toEqual([]);
      expect(flattenNotes([dir('Empty', [])])).toEqual([]);
    });
  });

  describe('rankNotes', () => {
    const notes: NoteEntry[] = [
      { path: 'Meeting Notes.md', name: 'Meeting Notes.md' },
      { path: 'Projects/Alpha.md', name: 'Alpha.md' },
      { path: 'Projects/Meeting.md', name: 'Meeting.md' },
      { path: 'Archive/old-meeting-log.md', name: 'old-meeting-log.md' },
    ];

    it('returns the recent set (capped order) for an empty query', () => {
      const recent = [notes[1], notes[0]];
      expect(rankNotes('', notes, recent)).toEqual(recent);
      expect(rankNotes('   ', notes, recent)).toEqual(recent);
    });

    it('ranks basename-prefix hits above a mid-name/substring hit', () => {
      const ranked = rankNotes('meeting', notes, []);
      expect(ranked).toHaveLength(3);
      // Both basename-prefix hits rank above "old-meeting-log" (mid-name).
      expect(ranked.slice(0, 2).map((n) => n.name).sort()).toEqual([
        'Meeting Notes.md',
        'Meeting.md',
      ]);
      expect(ranked[2].path).toBe('Archive/old-meeting-log.md');
    });

    it('matches on the path, not just the basename', () => {
      const ranked = rankNotes('projects', notes, []);
      const paths = ranked.map((n) => n.path);
      expect(paths).toContain('Projects/Alpha.md');
      expect(paths).toContain('Projects/Meeting.md');
      expect(paths).not.toContain('Meeting Notes.md');
    });

    it('supports fuzzy subsequence matches on the basename', () => {
      // "aph" is a subsequence of "alpha.md" but not a contiguous substring.
      const ranked = rankNotes('aph', notes, []);
      expect(ranked.map((n) => n.path)).toEqual(['Projects/Alpha.md']);
    });

    it('requires every whitespace-separated term to match', () => {
      expect(rankNotes('meeting zzzz', notes, [])).toEqual([]);
    });

    it('is case-insensitive', () => {
      expect(rankNotes('ALPHA', notes, []).map((n) => n.path)).toContain('Projects/Alpha.md');
    });
  });

  describe('open state', () => {
    it('opens, closes, and toggles', () => {
      expect(isSwitcherOpen()).toBe(false);
      openSwitcher();
      expect(isSwitcherOpen()).toBe(true);
      closeSwitcher();
      expect(isSwitcherOpen()).toBe(false);
      toggleSwitcher();
      expect(isSwitcherOpen()).toBe(true);
      toggleSwitcher();
      expect(isSwitcherOpen()).toBe(false);
    });

    it('resetStore closes the switcher', () => {
      openSwitcher();
      resetStore();
      expect(isSwitcherOpen()).toBe(false);
    });
  });
});
