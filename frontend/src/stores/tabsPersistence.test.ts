import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  openTab,
  closeTab,
  switchTab,
  getOpenTabs,
  getActiveTab,
  isOpen,
  tabKind,
  TAB_TRASH,
  restoreTabs,
  persistTabs,
  resetStore,
} from './tabs.svelte';

let mockActiveWorkspaceId: string | null = 'ws-1';

vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspaceId: () => mockActiveWorkspaceId,
}));

vi.mock('@api/workspace', () => ({
  updateWorkspace: vi.fn().mockResolvedValue({ id: 'ws-1', name: 'Test', root_path: '/tmp', settings: {}, open_tabs: null, active_tab: null, created_at: 0 }),
}));

beforeEach(() => {
  resetStore();
  mockActiveWorkspaceId = 'ws-1';
  vi.clearAllTimers();
  vi.useFakeTimers();
});

describe('tabs persistence', () => {
  describe('restoreTabs', () => {
    it('restores tabs from workspace data', () => {
      restoreTabs(['notes/a.md', 'notes/b.md'], 'notes/b.md');
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md']);
      expect(getActiveTab()).toBe('notes/b.md');
    });

    it('restores empty state from null tabs', () => {
      openTab('notes/a.md');
      restoreTabs(null, null);
      expect(getOpenTabs()).toEqual([]);
      expect(getActiveTab()).toBeNull();
    });

    it('restores empty state from undefined tabs', () => {
      openTab('notes/a.md');
      restoreTabs(undefined, undefined);
      expect(getOpenTabs()).toEqual([]);
      expect(getActiveTab()).toBeNull();
    });

    it('defaults activeTab to rightmost tab when active not in list', () => {
      restoreTabs(['notes/a.md', 'notes/b.md'], 'notes/c.md');
      expect(getActiveTab()).toBe('notes/b.md');
    });

    it('defaults activeTab to rightmost tab when active is null', () => {
      restoreTabs(['notes/a.md', 'notes/b.md'], null);
      expect(getActiveTab()).toBe('notes/b.md');
    });

    it('filters out stale tabs using existingPaths', () => {
      const existing = new Set(['notes/a.md', 'notes/b.md']);
      restoreTabs(['notes/a.md', 'notes/stale.md', 'notes/b.md'], 'notes/b.md', existing);
      expect(getOpenTabs()).toEqual(['notes/a.md', 'notes/b.md']);
    });

    it('always keeps TAB_TRASH even if not in existingPaths', () => {
      const existing = new Set(['notes/a.md']);
      restoreTabs([TAB_TRASH, 'notes/a.md'], TAB_TRASH, existing);
      expect(getOpenTabs()).toEqual([TAB_TRASH, 'notes/a.md']);
      expect(getActiveTab()).toBe(TAB_TRASH);
    });

    it('adjusts activeTab when it was a stale tab', () => {
      const existing = new Set(['notes/a.md']);
      restoreTabs(['notes/a.md', 'notes/stale.md'], 'notes/stale.md', existing);
      expect(getOpenTabs()).toEqual(['notes/a.md']);
      expect(getActiveTab()).toBe('notes/a.md');
    });

    it('handles all tabs being stale', () => {
      const existing = new Set<string>();
      restoreTabs(['notes/stale.md'], 'notes/stale.md', existing);
      expect(getOpenTabs()).toEqual([]);
      expect(getActiveTab()).toBeNull();
    });

    it('restores mixed type tabs', () => {
      restoreTabs(['notes/a.md', 'projects/db.hnotesdb', TAB_TRASH], 'notes/a.md');
      expect(getOpenTabs().length).toBe(3);
      expect(getActiveTab()).toBe('notes/a.md');
    });
  });

  describe('debounced persistence', () => {
    it('openTab schedules persistence', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      openTab('notes/a.md');
      expect(updateWorkspace).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(updateWorkspace).toHaveBeenCalledTimes(1);
    });

    it('closeTab schedules persistence', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      openTab('notes/a.md');
      vi.advanceTimersByTime(500);
      vi.clearAllMocks();
      closeTab('notes/a.md');
      expect(updateWorkspace).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(updateWorkspace).toHaveBeenCalledTimes(1);
    });

    it('switchTab schedules persistence', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      openTab('notes/a.md');
      openTab('notes/b.md');
      vi.advanceTimersByTime(500);
      vi.clearAllMocks();
      switchTab('notes/a.md');
      vi.advanceTimersByTime(500);
      expect(updateWorkspace).toHaveBeenCalledTimes(1);
    });

    it('rapid tab changes debounce to single write', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      vi.clearAllMocks();
      openTab('notes/a.md');
      openTab('notes/b.md');
      openTab('notes/c.md');
      await vi.advanceTimersByTimeAsync(500);
      expect(updateWorkspace).toHaveBeenCalledTimes(1);
    });
  });

  describe('stale tab cleanup on load', () => {
    it('stale tabs are removed from openTabs', () => {
      const existing = new Set(['notes/exists.md']);
      restoreTabs(['notes/exists.md', 'notes/deleted.md'], 'notes/exists.md', existing);
      expect(getOpenTabs()).toEqual(['notes/exists.md']);
      expect(isOpen('notes/deleted.md')).toBe(false);
    });

    it('TAB_TRASH survives stale filtering', () => {
      const existing = new Set<string>();
      restoreTabs([TAB_TRASH], TAB_TRASH, existing);
      expect(getOpenTabs()).toEqual([TAB_TRASH]);
    });
  });

  describe('tab cleanup on file deletion', () => {
    it('closing a tab after deletion removes it from openTabs', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      closeTab('notes/a.md');
      expect(isOpen('notes/a.md')).toBe(false);
      expect(getOpenTabs()).toEqual(['notes/b.md']);
    });
  });

  describe('workspace switch tab behavior', () => {
    it('restoring tabs for a new workspace replaces old tabs', () => {
      openTab('notes/a.md');
      openTab('notes/b.md');
      restoreTabs(['notes/c.md', 'notes/d.md'], 'notes/d.md');
      expect(getOpenTabs()).toEqual(['notes/c.md', 'notes/d.md']);
      expect(getActiveTab()).toBe('notes/d.md');
    });

    it('restoring null tabs clears all state for workspace without tabs', () => {
      openTab('notes/a.md');
      restoreTabs(null, null);
      expect(getOpenTabs()).toEqual([]);
      expect(getActiveTab()).toBeNull();
    });
  });
});