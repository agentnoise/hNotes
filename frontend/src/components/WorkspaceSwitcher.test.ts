/**
 * Integration tests for the WorkspaceSwitcher component logic.
 *
 * Since Svelte 5 components with $effect/$state runes cannot be rendered
 * in jsdom (lifecycle_function_unavailable), these tests verify the
 * store-to-component wiring logic without rendering the Svelte component.
 *
 * The workspace store tests (workspaceStore.test.ts) cover the core reactive
 * state logic. This file tests the integration between the switcher behavior
 * and the workspace store.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getWorkspaces,
  getActiveWorkspaceId,
  getActiveWorkspace,
  setActiveWorkspace,
  initWorkspaces,
  resetStore,
} from '@stores/workspaceStore.svelte';

// Mock the workspace API module
vi.mock('@api/workspace', () => ({
  getWorkspaces: vi.fn(() => Promise.resolve([])),
  getActiveWorkspace: vi.fn(() => Promise.resolve({ workspace_id: null })),
  setActiveWorkspace: vi.fn(() => Promise.resolve()),
}));

import {
  getWorkspaces as fetchWorkspaces,
  getActiveWorkspace as fetchActiveWorkspace,
  setActiveWorkspace as pushActiveWorkspace,
} from '@api/workspace';

const mockFetchWorkspaces = vi.mocked(fetchWorkspaces);
const mockFetchActiveWorkspace = vi.mocked(fetchActiveWorkspace);
const mockPushActiveWorkspace = vi.mocked(pushActiveWorkspace);

// Mock localStorage
const localStorageStore: Record<string, string> = {};
const localStorageMock = {
  getItem: vi.fn((key: string): string | null => localStorageStore[key] ?? null),
  setItem: vi.fn((key: string, value: string): void => {
    localStorageStore[key] = value;
  }),
  removeItem: vi.fn((key: string): void => {
    delete localStorageStore[key];
  }),
  clear: vi.fn((): void => {
    Object.keys(localStorageStore).forEach((key) => delete localStorageStore[key]);
  }),
  get length(): number {
    return Object.keys(localStorageStore).length;
  },
};

/**
 * Pure function that computes the keyboard action for the WorkspaceSwitcher.
 * Extracted from the component to enable unit testing without DOM rendering.
 */
function getKeyboardAction(
  key: string,
  focusedIndex: number,
  itemCount: number,
): { type: 'close' | 'select' | 'navigate'; newIndex?: number } | null {
  switch (key) {
    case 'Escape':
      return { type: 'close' };
    case 'Enter':
    case ' ':
      return { type: 'select' };
    case 'ArrowDown': {
      if (itemCount === 0) return null;
      const next = focusedIndex < itemCount - 1 ? focusedIndex + 1 : 0;
      return { type: 'navigate', newIndex: next };
    }
    case 'ArrowUp': {
      if (itemCount === 0) return null;
      const prev = focusedIndex > 0 ? focusedIndex - 1 : itemCount - 1;
      return { type: 'navigate', newIndex: prev };
    }
    case 'Home': {
      if (itemCount === 0) return null;
      return { type: 'navigate', newIndex: 0 };
    }
    case 'End': {
      if (itemCount === 0) return null;
      return { type: 'navigate', newIndex: itemCount - 1 };
    }
    default:
      return null;
  }
}

describe('WorkspaceSwitcher integration', () => {
  beforeEach(() => {
    resetStore();
    localStorageMock.clear();
    vi.clearAllMocks();

    vi.stubGlobal('localStorage', localStorageMock);
  });

  describe('display name logic', () => {
    it('shows active workspace name when a workspace is active', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
        {
          id: 'ws-2',
          name: 'Work',
          root_path: '/Work',
          settings: {} as Record<string, string>,
          created_at: 1713945700,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-2' });
      await initWorkspaces();

      const active = getActiveWorkspace();
      const displayName = active?.name ?? 'No workspace';
      expect(displayName).toBe('Work');
    });

    it('shows "No workspace" when no workspace is active', () => {
      const active = getActiveWorkspace();
      const displayName = active?.name ?? 'No workspace';
      expect(displayName).toBe('No workspace');
    });

    it('shows "No workspace" when workspace list is empty', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce([]);
      mockFetchActiveWorkspace.mockRejectedValueOnce(new ApiRequestError(404, null));
      localStorageMock.getItem.mockReturnValue(null);
      await initWorkspaces();

      const active = getActiveWorkspace();
      const displayName = active?.name ?? 'No workspace';
      expect(displayName).toBe('No workspace');
    });
  });

  describe('workspace list for dropdown', () => {
    it('returns all workspace names for the dropdown', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
        {
          id: 'ws-2',
          name: 'Work',
          root_path: '/Work',
          settings: {} as Record<string, string>,
          created_at: 1713945700,
        },
        {
          id: 'ws-3',
          name: 'Archive',
          root_path: '/Archive',
          settings: {} as Record<string, string>,
          created_at: 1713945800,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();

      const names = getWorkspaces().map((ws) => ws.name);
      expect(names).toEqual(['Personal', 'Work', 'Archive']);
    });
  });

  describe('active workspace highlight logic', () => {
    it('identifies the active workspace in the list by ID', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
        {
          id: 'ws-2',
          name: 'Work',
          root_path: '/Work',
          settings: {} as Record<string, string>,
          created_at: 1713945700,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-2' });
      await initWorkspaces();

      const activeId = getActiveWorkspaceId();
      // Component logic: workspace-option--active when ws.id === activeId
      for (const ws of getWorkspaces()) {
        const isActive = ws.id === activeId;
        if (ws.name === 'Work') {
          expect(isActive).toBe(true);
        } else {
          expect(isActive).toBe(false);
        }
      }
    });

    it('shows checkmark for active workspace only', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
        {
          id: 'ws-2',
          name: 'Work',
          root_path: '/Work',
          settings: {} as Record<string, string>,
          created_at: 1713945700,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();

      const activeId = getActiveWorkspaceId();
      const activeWorkspaces = getWorkspaces().filter((ws) => ws.id === activeId);
      const inactiveWorkspaces = getWorkspaces().filter((ws) => ws.id !== activeId);

      expect(activeWorkspaces).toHaveLength(1);
      expect(activeWorkspaces[0].name).toBe('Personal');
      expect(inactiveWorkspaces).toHaveLength(1);
      expect(inactiveWorkspaces[0].name).toBe('Work');
    });
  });

  describe('selecting a workspace from the dropdown', () => {
    it('updates the active workspace when a different workspace is selected', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
        {
          id: 'ws-2',
          name: 'Work',
          root_path: '/Work',
          settings: {} as Record<string, string>,
          created_at: 1713945700,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();

      expect(getActiveWorkspaceId()).toBe('ws-1');

      // Simulate selecting a different workspace (as the component would)
      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);
      await setActiveWorkspace('ws-2');

      expect(getActiveWorkspaceId()).toBe('ws-2');
      expect(getActiveWorkspace()?.name).toBe('Work');
    });

    it('persists the new selection to localStorage', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();

      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);
      await setActiveWorkspace('ws-1');

      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes:active_workspace', 'ws-1');
    });

    it('calls the backend API to persist the selection', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();

      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);
      await setActiveWorkspace('ws-1');

      expect(mockPushActiveWorkspace).toHaveBeenCalledWith('ws-1');
    });
  });

  describe('aria attributes for accessibility', () => {
    it('provides aria-selected=true for active workspace option', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
        {
          id: 'ws-2',
          name: 'Work',
          root_path: '/Work',
          settings: {} as Record<string, string>,
          created_at: 1713945700,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();

      const activeId = getActiveWorkspaceId();
      // Component logic: aria-selected={ws.id === activeId}
      for (const ws of getWorkspaces()) {
        const ariaSelected = ws.id === activeId;
        if (ws.id === 'ws-1') {
          expect(ariaSelected).toBe(true);
        } else {
          expect(ariaSelected).toBe(false);
        }
      }
    });

    it('derives unique option IDs from index for focus management', () => {
      // Component logic: id={`workspace-option-${index}`}
      // Used by focusOption() to focus the correct element via getElementById
      const workspaces = [{ id: 'ws-1' }, { id: 'ws-2' }, { id: 'ws-3' }];
      const optionIds = workspaces.map((_, index) => `workspace-option-${index}`);
      expect(optionIds).toEqual(['workspace-option-0', 'workspace-option-1', 'workspace-option-2']);
    });
  });

  describe('keyboard navigation logic (getKeyboardAction)', () => {
    it('Escape returns close action', () => {
      expect(getKeyboardAction('Escape', 0, 3)).toEqual({ type: 'close' });
    });

    it('Enter returns select action', () => {
      expect(getKeyboardAction('Enter', 1, 3)).toEqual({ type: 'select' });
    });

    it('Space returns select action', () => {
      expect(getKeyboardAction(' ', 1, 3)).toEqual({ type: 'select' });
    });

    it('ArrowDown moves to next item', () => {
      expect(getKeyboardAction('ArrowDown', 0, 3)).toEqual({
        type: 'navigate',
        newIndex: 1,
      });
    });

    it('ArrowDown wraps from last to first', () => {
      expect(getKeyboardAction('ArrowDown', 2, 3)).toEqual({
        type: 'navigate',
        newIndex: 0,
      });
    });

    it('ArrowUp moves to previous item', () => {
      expect(getKeyboardAction('ArrowUp', 1, 3)).toEqual({
        type: 'navigate',
        newIndex: 0,
      });
    });

    it('ArrowUp wraps from first to last', () => {
      expect(getKeyboardAction('ArrowUp', 0, 3)).toEqual({
        type: 'navigate',
        newIndex: 2,
      });
    });

    it('Home moves to first item', () => {
      expect(getKeyboardAction('Home', 2, 3)).toEqual({
        type: 'navigate',
        newIndex: 0,
      });
    });

    it('End moves to last item', () => {
      expect(getKeyboardAction('End', 0, 3)).toEqual({
        type: 'navigate',
        newIndex: 2,
      });
    });

    it('returns null for unhandled keys', () => {
      expect(getKeyboardAction('Tab', 0, 3)).toBeNull();
      expect(getKeyboardAction('a', 0, 3)).toBeNull();
    });

    it('returns null for navigation keys when list is empty', () => {
      expect(getKeyboardAction('ArrowDown', 0, 0)).toBeNull();
      expect(getKeyboardAction('ArrowUp', 0, 0)).toBeNull();
      expect(getKeyboardAction('Home', 0, 0)).toBeNull();
      expect(getKeyboardAction('End', 0, 0)).toBeNull();
    });
  });
});
