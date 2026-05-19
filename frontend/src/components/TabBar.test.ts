/**
 * TabBar component tests.
 *
 * Since Svelte 5 components with $effect/$state runes cannot be rendered
 * in jsdom (lifecycle_function_unavailable), these tests verify the
 * store-to-component wiring logic without rendering the Svelte component.
 *
 * The tabs store tests (tabs.test.ts) cover the core reactive
 * state logic. This file tests the component-specific concerns:
 * tab name display, kind/icon mapping, and close/switch behavior.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  openTab,
  closeTab,
  switchTab,
  getOpenTabs,
  getActiveTab,
  isOpen,
  tabName,
  tabKind,
  TAB_TRASH,
  resetStore,
} from '@stores/tabs.svelte';

beforeEach(() => {
  resetStore();
});

const KIND_ICONS: Record<string, string> = {
  note: '📄',
  database: '🗃️',
  whiteboard: '🎨',
  diagram: '🔀',
  trash: '🗑️',
};

describe('TabBar component logic', () => {
  describe('tabKind', () => {
    it('identifies notes by .md extension', () => {
      expect(tabKind('notes/hello.md')).toBe('note');
      expect(tabKind('folder/my note.md')).toBe('note');
    });

    it('identifies databases by .hnotesdb extension', () => {
      expect(tabKind('projects/tracker.hnotesdb')).toBe('database');
    });

    it('identifies whiteboards by .whiteboard extension', () => {
      expect(tabKind('projects/ideas.whiteboard')).toBe('whiteboard');
    });

    it('identifies diagrams by .diagram extension', () => {
      expect(tabKind('projects/flow.diagram')).toBe('diagram');
    });

    it('identifies trash by sentinel path', () => {
      expect(tabKind(TAB_TRASH)).toBe('trash');
    });

    it('defaults to note for unknown extensions', () => {
      expect(tabKind('unknown.txt')).toBe('note');
    });

    it('is case-insensitive for extensions', () => {
      expect(tabKind('notes/hello.MD')).toBe('note');
      expect(tabKind('projects/tracker.HNotesDB')).toBe('database');
      expect(tabKind('projects/flow.Diagram')).toBe('diagram');
      expect(tabKind('projects/ideas.Whiteboard')).toBe('whiteboard');
    });
  });

  describe('KIND_ICONS mapping', () => {
    it('maps note to 📄', () => {
      expect(KIND_ICONS[tabKind('notes/hello.md')]).toBe('📄');
    });

    it('maps database to 🗃️', () => {
      expect(KIND_ICONS[tabKind('projects/tracker.hnotesdb')]).toBe('🗃️');
    });

    it('maps whiteboard to 🎨', () => {
      expect(KIND_ICONS[tabKind('projects/ideas.whiteboard')]).toBe('🎨');
    });

    it('maps diagram to 🔀', () => {
      expect(KIND_ICONS[tabKind('projects/flow.diagram')]).toBe('🔀');
    });

    it('maps trash to 🗑️', () => {
      expect(KIND_ICONS[tabKind(TAB_TRASH)]).toBe('🗑️');
    });
  });

  describe('tabName display', () => {
    it('shows note name without .md extension', () => {
      expect(tabName('notes/hello.md')).toBe('hello');
    });

    it('shows database name without .hnotesdb extension', () => {
      expect(tabName('projects/tracker.hnotesdb')).toBe('tracker');
    });

    it('shows whiteboard name without .whiteboard extension', () => {
      expect(tabName('projects/ideas.whiteboard')).toBe('ideas');
    });

    it('shows diagram name without .diagram extension', () => {
      expect(tabName('projects/flow.diagram')).toBe('flow');
    });

    it('shows trash name for trash sentinel', () => {
      expect(tabName(TAB_TRASH)).toBe('Trash');
    });

    it('truncates long names at 24 chars', () => {
      const longName = 'a'.repeat(30) + '.md';
      expect(tabName(longName)).toBe('a'.repeat(24) + '…');
    });

    it('does not truncate names under 24 chars', () => {
      expect(tabName('short.md')).toBe('short');
    });

    it('handles deeply nested paths', () => {
      expect(tabName('a/b/c/my note.md')).toBe('my note');
    });
  });

  describe('closeTab integration', () => {
    it('closing active tab switches to right neighbor', () => {
      openTab('notes/first.md');
      openTab('notes/second.md');
      openTab('notes/third.md');
      closeTab('notes/second.md');
      expect(getActiveTab()).toBe('notes/third.md');
    });

    it('closing active tab with no right neighbor switches to left', () => {
      openTab('notes/first.md');
      openTab('notes/second.md');
      closeTab('notes/second.md');
      expect(getActiveTab()).toBe('notes/first.md');
    });

    it('closing last tab sets activeTab to null', () => {
      openTab('notes/only.md');
      closeTab('notes/only.md');
      expect(getActiveTab()).toBeNull();
    });

    it('closing background tab leaves active unchanged', () => {
      openTab('notes/first.md');
      openTab('notes/second.md');
      closeTab('notes/first.md');
      expect(getActiveTab()).toBe('notes/second.md');
    });
  });

  describe('switchTab integration', () => {
    it('switching tab makes it active', () => {
      openTab('notes/first.md');
      openTab('notes/second.md');
      switchTab('notes/first.md');
      expect(getActiveTab()).toBe('notes/first.md');
    });

    it('switching to unknown tab opens it', () => {
      switchTab('notes/new.md');
      expect(getActiveTab()).toBe('notes/new.md');
      expect(isOpen('notes/new.md')).toBe(true);
    });
  });

  describe('empty state', () => {
    it('openTabs is empty initially', () => {
      expect(getOpenTabs()).toEqual([]);
      expect(getActiveTab()).toBeNull();
    });
  });

  describe('trash tab', () => {
    it('can open trash as a tab', () => {
      openTab(TAB_TRASH);
      expect(getActiveTab()).toBe(TAB_TRASH);
      expect(getOpenTabs()).toContain(TAB_TRASH);
    });

    it('can close trash tab', () => {
      openTab(TAB_TRASH);
      closeTab(TAB_TRASH);
      expect(getActiveTab()).toBeNull();
      expect(getOpenTabs()).toEqual([]);
    });
  });

  describe('10-tab limit', () => {
    it('evicts leftmost tab when limit is reached', () => {
      for (let i = 1; i <= 10; i++) {
        openTab(`notes/note${i}.md`);
      }
      expect(getOpenTabs().length).toBe(10);
      openTab('notes/overflow.md');
      expect(getOpenTabs().length).toBe(10);
      expect(isOpen('notes/note1.md')).toBe(false);
      expect(isOpen('notes/overflow.md')).toBe(true);
    });
  });
});