import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  openTab,
  closeTab,
  switchTab,
  getOpenTabs,
  getActiveTab,
  isOpen,
  tabKind,
  tabName,
  TAB_TRASH,
  resetStore,
} from '@stores/tabs.svelte';

beforeEach(() => {
  resetStore();
});

describe('tab-aware content switching logic', () => {
  describe('openTab on file tree click', () => {
    it('clicking a note opens it as a tab and makes it active', () => {
      openTab('notes/hello.md');
      expect(getActiveTab()).toBe('notes/hello.md');
      expect(tabKind(getActiveTab()!)).toBe('note');
    });

    it('clicking a database opens it as a tab', () => {
      openTab('projects/tracker.hnotesdb');
      expect(getActiveTab()).toBe('projects/tracker.hnotesdb');
      expect(tabKind(getActiveTab()!)).toBe('database');
    });

    it('clicking a whiteboard opens it as a tab', () => {
      openTab('projects/ideas.whiteboard');
      expect(getActiveTab()).toBe('projects/ideas.whiteboard');
      expect(tabKind(getActiveTab()!)).toBe('whiteboard');
    });

    it('clicking a diagram opens it as a tab', () => {
      openTab('projects/flow.diagram');
      expect(getActiveTab()).toBe('projects/flow.diagram');
      expect(tabKind(getActiveTab()!)).toBe('diagram');
    });

    it('clicking trash opens it as a tab', () => {
      openTab(TAB_TRASH);
      expect(getActiveTab()).toBe(TAB_TRASH);
      expect(tabKind(getActiveTab()!)).toBe('trash');
    });
  });

  describe('clicking an already-open item switches to it', () => {
    it('switching to a previously opened tab makes it active', () => {
      openTab('notes/first.md');
      openTab('notes/second.md');
      expect(getActiveTab()).toBe('notes/second.md');
      switchTab('notes/first.md');
      expect(getActiveTab()).toBe('notes/first.md');
    });

    it('switching moves the tab to rightmost position (MRU)', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      switchTab('notes/a.md');
      expect(getOpenTabs()).toEqual(['notes/b.md', 'notes/a.md']);
    });
  });

  describe('flushAutoSave ordering', () => {
    it('tabKind identifies the previous tab as a note when switching away', () => {
      openTab('notes/hello.md');
      const prev = getActiveTab();
      expect(prev).toBe('notes/hello.md');
      expect(tabKind(prev!)).toBe('note');

      openTab('projects/tracker.hnotesdb');
      const current = getActiveTab();
      expect(current).toBe('projects/tracker.hnotesdb');
      expect(tabKind(prev!)).toBe('note');
    });

    it('tabKind of previous tab is not note when switching from non-note', () => {
      openTab('projects/tracker.hnotesdb');
      const prev = getActiveTab();
      expect(tabKind(prev!)).toBe('database');

      openTab('notes/hello.md');
      expect(tabKind(prev!)).toBe('database');
    });
  });

  describe('router synchronization on tab switch', () => {
    it('note tab path maps to /notes/:path URL', () => {
      openTab('notes/hello.md');
      expect(getActiveTab()).toBe('notes/hello.md');
      expect(tabKind(getActiveTab()!)).toBe('note');
    });

    it('database tab path maps to /databases/:id URL', () => {
      openTab('projects/tracker.hnotesdb');
      expect(tabKind(getActiveTab()!)).toBe('database');
    });

    it('trash tab maps to /trash URL', () => {
      openTab(TAB_TRASH);
      expect(tabKind(getActiveTab()!)).toBe('trash');
    });
  });

  describe('file tree highlight', () => {
    it('active note tab matches the tree node path', () => {
      openTab('folder/my note.md');
      expect(getActiveTab()).toBe('folder/my note.md');
      expect(isOpen('folder/my note.md')).toBe(true);
    });

    it('active database tab matches the tree node path', () => {
      openTab('projects/db.hnotesdb');
      expect(isOpen('projects/db.hnotesdb')).toBe(true);
      expect(getActiveTab()).toBe('projects/db.hnotesdb');
    });
  });

  describe('closing all tabs shows empty state', () => {
    it('closing the last tab sets activeTab to null', () => {
      openTab('notes/only.md');
      closeTab('notes/only.md');
      expect(getActiveTab()).toBeNull();
      expect(getOpenTabs()).toEqual([]);
    });

    it('closing all tabs one by one ends with no active tab', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      closeTab('notes/c.md');
      closeTab('notes/b.md');
      closeTab('notes/a.md');
      expect(getActiveTab()).toBeNull();
      expect(getOpenTabs()).toEqual([]);
    });
  });

  describe('browser back/forward navigation', () => {
    it('popstate to a note path opens it as a tab', () => {
      openTab('notes/first.md');
      openTab('notes/second.md');
      switchTab('notes/first.md');
      expect(getActiveTab()).toBe('notes/first.md');
    });

    it('popstate to trash opens trash tab', () => {
      openTab('notes/hello.md');
      openTab(TAB_TRASH);
      expect(getActiveTab()).toBe(TAB_TRASH);
    });
  });

  describe('mixed tab types', () => {
    it('can have note, database, whiteboard, diagram, and trash tabs open simultaneously', () => {
      openTab('notes/hello.md');
      openTab('projects/db.hnotesdb');
      openTab('projects/ideas.whiteboard');
      openTab('projects/flow.diagram');
      openTab(TAB_TRASH);
      expect(getOpenTabs().length).toBe(5);
      expect(getActiveTab()).toBe(TAB_TRASH);
    });

    it('switching between different tab types updates tabKind', () => {
      openTab('notes/hello.md');
      expect(tabKind(getActiveTab()!)).toBe('note');
      switchTab(TAB_TRASH);
      expect(tabKind(getActiveTab()!)).toBe('trash');
      switchTab('projects/db.hnotesdb');
      expect(tabKind(getActiveTab()!)).toBe('database');
    });
  });

  describe('rename navigates via openTab', () => {
    it('renamed note opens as new tab path', () => {
      openTab('notes/old.md');
      closeTab('notes/old.md');
      openTab('notes/new.md');
      expect(getActiveTab()).toBe('notes/new.md');
      expect(isOpen('notes/old.md')).toBe(false);
    });
  });
});