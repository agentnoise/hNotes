import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  isSidebarCollapsed,
  toggleSidebar,
  collapseSidebar,
  expandSidebar,
  restoreSidebarState,
  flushSidebarState,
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

  describe('persistence with debouncing', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('debounces rapid toggles into a single API call', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      const { getActiveWorkspace } = await import('@stores/workspaceStore.svelte');
      vi.mocked(getActiveWorkspace).mockReturnValue({ id: 'ws-1', settings: {} } as any);

      toggleSidebar();
      toggleSidebar();
      expect(updateWorkspace).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(600);

      expect(updateWorkspace).toHaveBeenCalledTimes(1);
      vi.mocked(getActiveWorkspace).mockReturnValue(null);
    });

    it('flushSidebarState persists immediately and cancels debounce', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      const { getActiveWorkspace } = await import('@stores/workspaceStore.svelte');
      vi.mocked(getActiveWorkspace).mockReturnValue({ id: 'ws-2', settings: {} } as any);

      collapseSidebar();
      expect(updateWorkspace).not.toHaveBeenCalled();

      await flushSidebarState();

      expect(updateWorkspace).toHaveBeenCalledWith('ws-2', {
        settings: { sidebar_collapsed: 'true' },
      });

      await vi.advanceTimersByTimeAsync(600);
      expect(updateWorkspace).toHaveBeenCalledTimes(1);
      vi.mocked(getActiveWorkspace).mockReturnValue(null);
    });
  });

  describe('flushSidebarState', () => {
    it('persists immediately without debounce', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      const { getActiveWorkspace } = await import('@stores/workspaceStore.svelte');
      vi.mocked(getActiveWorkspace).mockReturnValue({ id: 'ws-3', settings: {} } as any);

      collapseSidebar();
      await flushSidebarState();

      expect(updateWorkspace).toHaveBeenCalledWith('ws-3', {
        settings: { sidebar_collapsed: 'true' },
      });
      vi.mocked(getActiveWorkspace).mockReturnValue(null);
    });

    it('skips persisting when no active workspace', async () => {
      const { updateWorkspace } = await import('@api/workspace');
      const { getActiveWorkspace } = await import('@stores/workspaceStore.svelte');
      vi.mocked(getActiveWorkspace).mockReturnValue(null);

      collapseSidebar();
      await flushSidebarState();

      expect(updateWorkspace).not.toHaveBeenCalled();
    });
  });
});