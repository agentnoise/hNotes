import { describe, it, expect, beforeEach } from 'vitest';
import {
  MAX_TABS,
  TAB_TRASH,
  TAB_TODAY,
  isVirtualTab,
  restoreTabs,
  keepTab,
  getPreviewTab,
  isPreviewTab,
  getOpenTabs,
  getActiveTab,
  isOpen,
  openTab,
  getLastOpened,
  closeTab,
  closeTabsUnder,
  renameTabs,
  switchTab,
  tabName,
  pageTitle,
  tabKind,
  tabForRoute,
  resetStore,
} from './tabs.svelte';
import type { RouteState } from './tabs.svelte';

beforeEach(() => {
  resetStore();
});

describe('tabs store', () => {
  describe('renameTabs / closeTabsUnder', () => {
    it('follows a moved file, keeping order, active and preview', () => {
      openTab('a.md');
      openTab('b.md', { preview: true });
      renameTabs('b.md', 'Archive/b.md');
      expect(getOpenTabs()).toEqual(['a.md', 'Archive/b.md']);
      expect(getActiveTab()).toBe('Archive/b.md');
      expect(getPreviewTab()).toBe('Archive/b.md');
    });

    it('follows everything in a renamed folder, its page included', () => {
      openTab('Box/.Box.md');
      openTab('Box/sub/x.md');
      openTab('Boxes/y.md');
      renameTabs('Box', 'Walnut');
      expect(getOpenTabs()).toEqual(['Walnut/.Walnut.md', 'Walnut/sub/x.md', 'Boxes/y.md']);
    });

    it('closes the tabs in a deleted folder only', () => {
      openTab('Boxes/y.md');
      openTab('Box/x.md');
      openTab('Box/z.md');
      closeTabsUnder('Box');
      expect(getOpenTabs()).toEqual(['Boxes/y.md']);
      expect(getActiveTab()).toBe('Boxes/y.md');
    });
  });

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

    it('with duplicate path keeps it in place and makes it active', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // Re-open 'a' — should stay in place, just become active
      openTab('notes/a.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md', 'notes/c.md']);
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

    it('re-opening existing tab at max does not evict or reorder', () => {
      // Open 10 tabs
      for (let i = 0; i < 10; i++) {
        openTab(`notes/note${i}.md`);
      }
      // Re-open note0 — should stay in place, no eviction needed
      openTab('notes/note0.md');
      expect(getOpenTabs()).toHaveLength(10);
      expect(getOpenTabs()[0]).toBe('notes/note0.md');
      expect(getActiveTab()).toBe('notes/note0.md');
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

  it('says what was opened last, anew each time', () => {
    openTab('a.md');
    const first = getLastOpened();
    openTab('a.md');
    expect(getLastOpened()).toEqual({ path: 'a.md' });
    expect(getLastOpened()).not.toBe(first);
  });

  describe('closeTab', () => {
    it('closing active tab switches to right neighbor', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // c is active; switch to b
      switchTab('notes/b.md');
      expect(getActiveTab()).toBe('notes/b.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md', 'notes/c.md']);
      closeTab('notes/b.md');
      // b was at index 1; after removal, right neighbor is c at index 1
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
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/c.md']);
    });

    it('closing a tab that is not open does nothing', () => {
      openTab('notes/a.md');
      closeTab('notes/nonexistent.md');
      expect(getOpenTabs()).toEqual(['notes/a.md']);
      expect(getActiveTab()).toBe('notes/a.md');
    });
  });

  describe('switchTab', () => {
    it('makes an existing tab active without reordering', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      // a is at left; switch to it
      switchTab('notes/a.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md', 'notes/c.md']);
      expect(getActiveTab()).toBe('notes/a.md');
    });

    it('with unknown path opens it as a new tab', () => {
      openTab('notes/a.md');
      switchTab('notes/b.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md']);
      expect(getActiveTab()).toBe('notes/b.md');
    });

    it('switching to the already active tab is a no-op', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      // b is already active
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

    it('extracts name from .wnote path', () => {
      expect(tabName('projects/meeting.wnote')).toBe('meeting');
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

    it('truncates long .wnote names', () => {
      const longName = 'z'.repeat(26);
      expect(tabName(`${longName}.wnote`)).toBe('z'.repeat(24) + '…');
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

    it('returns writtenNote for .wnote paths', () => {
      expect(tabKind('projects/meeting.wnote')).toBe('writtenNote');
    });

    it('returns pdf for .pdf paths', () => {
      expect(tabKind('research/paper.pdf')).toBe('pdf');
      expect(tabKind('UPPER.PDF')).toBe('pdf');
    });

    it('returns trash for the trash sentinel', () => {
      expect(tabKind(TAB_TRASH)).toBe('trash');
    });

    it('treats other file types as plugin files, names without one as notes', () => {
      expect(tabKind('file.txt')).toBe('pluginFile');
      expect(tabKind('folder/untitled')).toBe('note');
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
describe('tabForRoute', () => {
  const base: RouteState = {
    view: 'notes',
    notePath: null,
    databasePath: null,
    whiteboardPath: null,
    writtenNotePath: null,
    pdfPath: null,
    pluginFilePath: null,
  };

  it('maps a note URL to the note tab, validated against the workspace', () => {
    expect(tabForRoute({ ...base, notePath: 'Projects/Trinity 6.2/Trinity 6.2.md' })).toEqual({
      tab: 'Projects/Trinity 6.2/Trinity 6.2.md',
      validate: true,
    });
  });

  it('returns null for the root URL', () => {
    expect(tabForRoute(base)).toBeNull();
  });

  it('maps trash to the trash tab without validation (virtual tab)', () => {
    expect(tabForRoute({ ...base, view: 'trash' })).toEqual({ tab: TAB_TRASH, validate: false });
  });

  it('adds the .hnotesdb extension back for databases', () => {
    const route = { ...base, view: 'database' as const, databasePath: 'Projects/Task' };
    expect(tabForRoute(route)).toEqual({ tab: 'Projects/Task.hnotesdb', validate: true });
    expect(tabKind(tabForRoute(route)!.tab)).toBe('database');
  });

  it('maps whiteboards, written notes and PDFs to their file tabs', () => {
    expect(tabForRoute({ ...base, view: 'whiteboard', whiteboardPath: 'a/b.whiteboard' }))
      .toEqual({ tab: 'a/b.whiteboard', validate: true });
    expect(tabForRoute({ ...base, view: 'writtenNote', writtenNotePath: 'a/n.wnote' }))
      .toEqual({ tab: 'a/n.wnote', validate: true });
    expect(tabForRoute({ ...base, view: 'pdf', pdfPath: 'a/paper.pdf' }))
      .toEqual({ tab: 'a/paper.pdf', validate: true });
  });

  it('maps /files/ to a plugin file tab; other file types are plugin files', () => {
    expect(tabForRoute({ ...base, view: 'pluginFile', pluginFilePath: 'prints/base.stl' }))
      .toEqual({ tab: 'prints/base.stl', validate: true });
    expect(tabKind('prints/base.stl')).toBe('pluginFile');
    expect(tabKind('prints/Plate.3MF')).toBe('pluginFile');
    expect(tabKind('notes/a.md')).toBe('note');
    expect(tabForRoute({ ...base, view: 'pluginFile' })).toBeNull();
  });

  it('returns null when a typed view is missing its path', () => {
    expect(tabForRoute({ ...base, view: 'database' })).toBeNull();
    expect(tabForRoute({ ...base, view: 'pdf' })).toBeNull();
  });
});

describe('Today tab', () => {
  beforeEach(() => resetStore());

  it('is a virtual tab named Today', () => {
    expect(TAB_TODAY).toBe('__today__');
    expect(tabKind(TAB_TODAY)).toBe('today');
    expect(tabName(TAB_TODAY)).toBe('Today');
    expect(isVirtualTab(TAB_TODAY)).toBe(true);
    expect(isVirtualTab(TAB_TRASH)).toBe(true);
    expect(isVirtualTab('a.md')).toBe(false);
  });

  it('maps the /today route to the Today tab without validation', () => {
    const base: RouteState = {
      view: 'today',
      notePath: null,
      databasePath: null,
      whiteboardPath: null,
      writtenNotePath: null,
      pdfPath: null,
      pluginFilePath: null,
    };
    expect(tabForRoute(base)).toEqual({ tab: TAB_TODAY, validate: false });
  });

  it('survives restore even though it is not a file', () => {
    restoreTabs([TAB_TODAY, 'gone.md', 'a.md'], TAB_TODAY, new Set(['a.md']));
    expect(getOpenTabs()).toEqual([TAB_TODAY, 'a.md']);
    expect(getActiveTab()).toBe(TAB_TODAY);
  });
});

describe('preview tab', () => {
  beforeEach(() => resetStore());

  it('a preview open replaces the previous preview tab in place', () => {
    openTab('a.md');
    openTab('b.md', { preview: true });
    openTab('c.md');
    openTab('d.md', { preview: true });
    expect(getOpenTabs()).toEqual(['a.md', 'd.md', 'c.md']);
    expect(getActiveTab()).toBe('d.md');
    expect(getPreviewTab()).toBe('d.md');
    expect(isPreviewTab('d.md')).toBe(true);
  });

  it('switching to an open tab with a preview click changes nothing', () => {
    openTab('a.md');
    openTab('b.md', { preview: true });
    openTab('a.md', { preview: true });
    expect(getOpenTabs()).toEqual(['a.md', 'b.md']);
    expect(getActiveTab()).toBe('a.md');
    expect(getPreviewTab()).toBe('b.md');
  });

  it('keepTab makes the preview a normal tab, so the next preview adds a tab', () => {
    openTab('a.md', { preview: true });
    keepTab('a.md');
    expect(getPreviewTab()).toBeNull();
    openTab('b.md', { preview: true });
    expect(getOpenTabs()).toEqual(['a.md', 'b.md']);
    keepTab('other.md');
    expect(getPreviewTab()).toBe('b.md');
    keepTab(null);
    expect(getPreviewTab()).toBe('b.md');
  });

  it('a plain open of the preview tab keeps it', () => {
    openTab('a.md', { preview: true });
    openTab('a.md');
    expect(getPreviewTab()).toBeNull();
  });

  it('a plain open of a new path leaves the preview tab as it is', () => {
    openTab('a.md', { preview: true });
    openTab('b.md');
    expect(getOpenTabs()).toEqual(['a.md', 'b.md']);
    expect(getPreviewTab()).toBe('a.md');
  });

  it('closing the preview tab clears it', () => {
    openTab('a.md', { preview: true });
    closeTab('a.md');
    openTab('b.md', { preview: true });
    expect(getOpenTabs()).toEqual(['b.md']);
    expect(getPreviewTab()).toBe('b.md');
  });

  it('restored tabs are all normal tabs', () => {
    openTab('a.md', { preview: true });
    restoreTabs(['x.md', 'y.md'], 'y.md');
    expect(getPreviewTab()).toBeNull();
    openTab('z.md', { preview: true });
    expect(getOpenTabs()).toEqual(['x.md', 'y.md', 'z.md']);
  });
});

describe('pageTitle', () => {
  it('is the whole name, where a tab shows the start of it', () => {
    const path = 'Learning/A name that is longer than any tab.md';
    expect(pageTitle(path)).toBe('A name that is longer than any tab');
    expect(tabName(path)).toBe('A name that is longer th…');
  });
});
