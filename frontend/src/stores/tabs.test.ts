import { describe, it, expect, beforeEach } from 'vitest';
import {
  MAX_TABS,
  TAB_TRASH,
  getOpenTabs,
  getActiveTab,
  isOpen,
  openTab,
  closeTab,
  switchTab,
  tabName,
  tabKind,
  resetStore,
} from './tabs.svelte';

beforeEach(() => {
  resetStore();
});

describe('tabs store', () => {
  describe('initial state', () => {
    it('starts with no open tabs', () => {
      expect(getOpenTabs()).toEqual([]);
    });

    it('starts with no active tab', () => {
      expect(getActiveTab()).toBeNull();
    });

    it('isOpen returns false for any path initially', () => {
      expect(isOpen('notes/test.md')).toBe(false);
    });
  });

  describe('openTab', () => {
    it('adds a tab to the right end and makes it active', () => {
      openTab('notes/first.md');
      expect(getOpenTabs()).toEqual(['notes/first.md']);
      expect(getActiveTab()).toBe('notes/first.md');
    });

    it('adds multiple tabs in order', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md', 'notes/c.md']);
      expect(getActiveTab()).toBe('notes/c.md');
    });

    it('with duplicate path moves it to the right end (MRU reorder)', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // Re-open 'a' — should move to the right end
      openTab('notes/a.md');
      expect(getOpenTabs()).toEqual(['notes/b.md', 'notes/c.md', 'notes/a.md']);
      expect(getActiveTab()).toBe('notes/a.md');
    });

    it('enforces 10-tab limit by evicting leftmost tab', () => {
      const tabs: string[] = [];
      for (let i = 0; i < 10; i++) {
        openTab(`notes/note${i}.md`);
        tabs.push(`notes/note${i}.md`);
      }
      expect(getOpenTabs()).toEqual(tabs);
      expect(getActiveTab()).toBe('notes/note9.md');

      // Open an 11th tab — should evict note0 (leftmost)
      openTab('notes/extra.md');
      expect(getOpenTabs()).toHaveLength(10);
      expect(getOpenTabs()[0]).toBe('notes/note1.md');
      expect(getOpenTabs()[9]).toBe('notes/extra.md');
      expect(getActiveTab()).toBe('notes/extra.md');
    });

    it('enforces limit correctly when re-opening existing tab that causes other tabs to shift', () => {
      // Open 10 tabs
      for (let i = 0; i < 10; i++) {
        openTab(`notes/note${i}.md`);
      }
      // Re-open note0 — should move it from leftmost to rightmost, no eviction needed
      openTab('notes/note0.md');
      expect(getOpenTabs()).toHaveLength(10);
      expect(getOpenTabs()[9]).toBe('notes/note0.md');
      // note1 through note9 remain, note0 moved to end
      expect(getOpenTabs()[0]).toBe('notes/note1.md');
    });

    it('evicts leftmost when max tabs reached and new tab is added', () => {
      for (let i = 0; i < MAX_TABS; i++) {
        openTab(`notes/item${i}.md`);
      }
      // All 10 are filled; open a new unique tab
      openTab('notes/newone.md');
      expect(getOpenTabs()).toHaveLength(MAX_TABS);
      expect(getOpenTabs().includes('notes/item0.md')).toBe(false);
      expect(getActiveTab()).toBe('notes/newone.md');
    });
  });

  describe('closeTab', () => {
    it('closing active tab switches to right neighbor', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // Active is c, close b's neighbor logic: let's make b active then close it
      switchTab('notes/b.md');
      expect(getActiveTab()).toBe('notes/b.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/c.md', 'notes/b.md']);
      closeTab('notes/b.md');
      // Right neighbor in the list after removal: was c at index 2, after removal
      // tabs are [a, c], so b was at index 2, now index 2 doesn't exist,
      // so it falls back to left neighbor (c at index 1 after removal? no)
      // Let me think: before close, openTabs = [a, c, b], activeTab = b
      // idx of b = 2. After splice, openTabs = [a, c]. idx=2 >= length=2,
      // so falls back to openTabs[1] = c
      expect(getActiveTab()).toBe('notes/c.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/c.md']);
    });

    it('closing active tab with no right neighbor switches to left neighbor', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // c is active and is the rightmost. Close c.
      closeTab('notes/c.md');
      // No right neighbor, falls back to left neighbor — b
      expect(getActiveTab()).toBe('notes/b.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md']);
    });

    it('closing the last tab sets activeTab to null', () => {
      openTab('notes/only.md');
      expect(getActiveTab()).toBe('notes/only.md');
      closeTab('notes/only.md');
      expect(getOpenTabs()).toEqual([]);
      expect(getActiveTab()).toBeNull();
    });

    it('closing background tab leaves activeTab unchanged', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // c is active; close a (background tab)
      closeTab('notes/a.md');
      expect(getActiveTab()).toBe('notes/c.md');
      expect(getOpenTabs()).toEqual(['notes/b.md', 'notes/c.md']);
    });

    it('closing middle background tab leaves activeTab unchanged', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // a is active; close b (background middle tab)
      switchTab('notes/a.md');
      closeTab('notes/b.md');
      expect(getActiveTab()).toBe('notes/a.md');
      expect(getOpenTabs()).toEqual(['notes/c.md', 'notes/a.md']);
    });

    it('closing a tab that is not open does nothing', () => {
      openTab('notes/a.md');
      closeTab('notes/nonexistent.md');
      expect(getOpenTabs()).toEqual(['notes/a.md']);
      expect(getActiveTab()).toBe('notes/a.md');
    });
  });

  describe('switchTab', () => {
    it('moves an existing tab to the right end and makes it active', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // a is at left; switch to it
      switchTab('notes/a.md');
      expect(getOpenTabs()).toEqual(['notes/b.md', 'notes/c.md', 'notes/a.md']);
      expect(getActiveTab()).toBe('notes/a.md');
    });

    it('with unknown path opens it as a new tab', () => {
      openTab('notes/a.md');
      switchTab('notes/b.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md']);
      expect(getActiveTab()).toBe('notes/b.md');
    });

    it('switching to the already active tab keeps it at the right end', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      // b is already active and at right end
      switchTab('notes/b.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md']);
      expect(getActiveTab()).toBe('notes/b.md');
    });
  });

  describe('isOpen', () => {
    it('returns true for an open tab', () => {
      openTab('notes/test.md');
      expect(isOpen('notes/test.md')).toBe(true);
    });

    it('returns false for a tab that was closed', () => {
      openTab('notes/test.md');
      closeTab('notes/test.md');
      expect(isOpen('notes/test.md')).toBe(false);
    });

    it('returns false for a tab that was never opened', () => {
      expect(isOpen('notes/never.md')).toBe(false);
    });
  });

  describe('tabName', () => {
    it('extracts name from .md path', () => {
      expect(tabName('notes/my-note.md')).toBe('my-note');
    });

    it('extracts name from nested .md path', () => {
      expect(tabName('folder/subfolder/deep-note.md')).toBe('deep-note');
    });

    it('extracts name from .hnotesdb path', () => {
      expect(tabName('projects/tracker.hnotesdb')).toBe('tracker');
    });

    it('extracts name from .whiteboard path', () => {
      expect(tabName('projects/ideas.whiteboard')).toBe('ideas');
    });

    it('extracts name from .diagram path', () => {
      expect(tabName('projects/flow.diagram')).toBe('flow');
    });

    it('extracts name from path without folder', () => {
      expect(tabName('readme.md')).toBe('readme');
    });

    it('truncates long names with ellipsis at 24 chars', () => {
      const longName = 'a'.repeat(30);
      expect(tabName(`${longName}.md`)).toBe('a'.repeat(24) + '…');
    });

    it('does not truncate names at exactly 24 chars', () => {
      const name24 = 'b'.repeat(24);
      expect(tabName(`${name24}.md`)).toBe(name24);
    });

    it('truncates long .hnotesdb names', () => {
      const longName = 'x'.repeat(30);
      expect(tabName(`${longName}.hnotesdb`)).toBe('x'.repeat(24) + '…');
    });

    it('truncates long .whiteboard names', () => {
      const longName = 'y'.repeat(28);
      expect(tabName(`${longName}.whiteboard`)).toBe('y'.repeat(24) + '…');
    });

    it('truncates long .diagram names', () => {
      const longName = 'z'.repeat(26);
      expect(tabName(`${longName}.diagram`)).toBe('z'.repeat(24) + '…');
    });

    it('handles path with no extension gracefully', () => {
      expect(tabName('folder/mynote')).toBe('mynote');
    });
  });

  describe('resetStore', () => {
    it('clears all tab state', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      resetStore();
      expect(getOpenTabs()).toEqual([]);
      expect(getActiveTab()).toBeNull();
      expect(isOpen('notes/a.md')).toBe(false);
    });
  });

  describe('openTab after closeTab allows reopening', () => {
    it('can reopen a closed tab', () => {
      openTab('notes/a.md');
      closeTab('notes/a.md');
      expect(getOpenTabs()).toEqual([]);
      expect(getActiveTab()).toBeNull();

      openTab('notes/a.md');
      expect(getOpenTabs()).toEqual(['notes/a.md']);
      expect(getActiveTab()).toBe('notes/a.md');
    });

    it('reopened tab appears at right end', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      closeTab('notes/a.md');
      // Only b remains
      openTab('notes/a.md');
      // a should be at the right end
      expect(getOpenTabs()).toEqual(['notes/b.md', 'notes/a.md']);
      expect(getActiveTab()).toBe('notes/a.md');
    });
  });

  describe('tabKind', () => {
    it('returns note for .md paths', () => {
      expect(tabKind('notes/hello.md')).toBe('note');
    });

    it('returns database for .hnotesdb paths', () => {
      expect(tabKind('projects/tracker.hnotesdb')).toBe('database');
    });

    it('returns whiteboard for .whiteboard paths', () => {
      expect(tabKind('projects/ideas.whiteboard')).toBe('whiteboard');
    });

    it('returns diagram for .diagram paths', () => {
      expect(tabKind('projects/flow.diagram')).toBe('diagram');
    });

    it('returns trash for the trash sentinel', () => {
      expect(tabKind(TAB_TRASH)).toBe('trash');
    });

    it('defaults to note for unknown extensions', () => {
      expect(tabKind('file.txt')).toBe('note');
    });
  });

  describe('trash tab', () => {
    it('TAB_TRASH sentinel is "__trash__"', () => {
      expect(TAB_TRASH).toBe('__trash__');
    });

    it('can open and close trash tab', () => {
      openTab(TAB_TRASH);
      expect(getActiveTab()).toBe(TAB_TRASH);
      expect(isOpen(TAB_TRASH)).toBe(true);
      closeTab(TAB_TRASH);
      expect(getActiveTab()).toBeNull();
    });
  });
});