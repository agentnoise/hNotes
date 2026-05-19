import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  isSidebarCollapsed,
  toggleSidebar,
  collapseSidebar,
  expandSidebar,
  restoreSidebarState,
  resetStore,
} from './sidebar.svelte';

vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspace: vi.fn().mockReturnValue(null),
}));

vi.mock('@api/workspace', () => ({
  updateWorkspace: vi.fn().mockResolvedValue({}),
}));

describe('sidebar store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  describe('initial state', () => {
    it('starts expanded (not collapsed)', () => {
      expect(isSidebarCollapsed()).toBe(false);
    });
  });

  describe('toggleSidebar', () => {
    it('toggles from expanded to collapsed', () => {
      toggleSidebar();
      expect(isSidebarCollapsed()).toBe(true);
    });

    it('toggles from collapsed to expanded', () => {
      toggleSidebar();
      toggleSidebar();
      expect(isSidebarCollapsed()).toBe(false);
    });
  });

  describe('collapseSidebar', () => {
    it('collapses the sidebar', () => {
      collapseSidebar();
      expect(isSidebarCollapsed()).toBe(true);
    });

    it('is a no-op when already collapsed', () => {
      collapseSidebar();
      collapseSidebar();
      expect(isSidebarCollapsed()).toBe(true);
    });
  });

  describe('expandSidebar', () => {
    it('expands the sidebar', () => {
      collapseSidebar();
      expandSidebar();
      expect(isSidebarCollapsed()).toBe(false);
    });

    it('is a no-op when already expanded', () => {
      expandSidebar();
      expect(isSidebarCollapsed()).toBe(false);
    });
  });

  describe('restoreSidebarState', () => {
    it('restores collapsed state from true', () => {
      restoreSidebarState(true);
      expect(isSidebarCollapsed()).toBe(true);
    });

    it('restores expanded state from false', () => {
      collapseSidebar();
      restoreSidebarState(false);
      expect(isSidebarCollapsed()).toBe(false);
    });

    it('defaults to expanded from null', () => {
      collapseSidebar();
      restoreSidebarState(null);
      expect(isSidebarCollapsed()).toBe(false);
    });

    it('defaults to expanded from undefined', () => {
      collapseSidebar();
      restoreSidebarState(undefined);
      expect(isSidebarCollapsed()).toBe(false);
    });
  });

  describe('resetStore', () => {
    it('resets to expanded', () => {
      collapseSidebar();
      resetStore();
      expect(isSidebarCollapsed()).toBe(false);
    });
  });

  describe('persistence', () => {
    it('calls API to persist when toggling', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      const { getActiveWorkspace } = await import('@stores/workspaceStore.svelte');
      vi.mocked(getActiveWorkspace).mockReturnValue({ id: 'ws-1', settings: {} } as any);
      toggleSidebar();
      await vi.waitFor(() => {
        expect(updateWorkspace).toHaveBeenCalledWith('ws-1', {
          settings: { sidebar_collapsed: 'true' },
        });
      });
      vi.mocked(getActiveWorkspace).mockReturnValue(null);
    });

    it('skips persisting when no active workspace', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      const { getActiveWorkspace } = await import('@stores/workspaceStore.svelte');
      vi.mocked(getActiveWorkspace).mockReturnValue(null);
      toggleSidebar();
      await new Promise((r) => setTimeout(r, 50));
      expect(updateWorkspace).not.toHaveBeenCalled();
    });
  });
});