import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Workspace } from '@app-types/index';
import {
  getWorkspaces,
  getActiveWorkspaceId,
  getActiveWorkspace,
  isLoading,
  isInitialized,
  initWorkspaces,
  setActiveWorkspace,
  resetStore,
} from './workspaceStore.svelte';

// Mock the workspace API module
vi.mock('@api/workspace', () => ({
  getWorkspaces: vi.fn(() => Promise.resolve([])),
  getActiveWorkspace: vi.fn(() => Promise.resolve({ workspace_id: null })),
  setActiveWorkspace: vi.fn(() => Promise.resolve()),
}));

// Mock the file tree store (workspace store calls loadTree + setCurrentRootPath)
vi.mock('@stores/fileTree.svelte', () => ({
  loadTree: vi.fn(() => Promise.resolve()),
  setCurrentRootPath: vi.fn(),
}));

// Mock the selectedNote store (workspace store calls clearSelection)
vi.mock('@stores/selectedNote.svelte', () => ({
  setSelectedPath: vi.fn(),
  getSelectedPath: vi.fn(() => null),
  isSelected: vi.fn(() => false),
  clearSelection: vi.fn(),
  resetStore: vi.fn(),
}));

// Mock the note viewer store (workspace store calls setWorkspaceRoot)
vi.mock('@stores/noteViewer.svelte', () => ({
  setWorkspaceRoot: vi.fn(),
}));

// Mock the note editor store (workspace store calls setWorkspaceRoot)
vi.mock('@stores/noteEditor.svelte', () => ({
  setWorkspaceRoot: vi.fn(),
}));

import {
  getWorkspaces as fetchWorkspaces,
  getActiveWorkspace as fetchActiveWorkspace,
  setActiveWorkspace as pushActiveWorkspace,
} from '@api/workspace';

import { loadTree, setCurrentRootPath } from '@stores/fileTree.svelte';
import { clearSelection } from '@stores/selectedNote.svelte';
import { setWorkspaceRoot as setViewerWorkspaceRoot } from '@stores/noteViewer.svelte';
import { setWorkspaceRoot as setEditorWorkspaceRoot } from '@stores/noteEditor.svelte';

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

describe('workspaceStore', () => {
  const sampleWorkspaces: Workspace[] = [
    {
      id: 'ws-1',
      name: 'Personal',
      root_path: '/Documents',
      settings: { theme: 'dark' } as Record<string, string>,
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

  beforeEach(() => {
    resetStore();
    localStorageMock.clear();
    vi.clearAllMocks();

    vi.stubGlobal('localStorage', localStorageMock);
  });

  describe('initial state', () => {
    it('returns empty workspace list before initialization', () => {
      expect(getWorkspaces()).toEqual([]);
    });

    it('returns null active workspace ID before initialization', () => {
      expect(getActiveWorkspaceId()).toBeNull();
    });

    it('returns null active workspace object before initialization', () => {
      expect(getActiveWorkspace()).toBeNull();
    });

    it('returns false for loading before initialization', () => {
      expect(isLoading()).toBe(false);
    });

    it('returns false for initialized before initialization', () => {
      expect(isInitialized()).toBe(false);
    });
  });

  describe('initWorkspaces', () => {
    it('loads workspaces from the backend', async () => {
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });

      await initWorkspaces();

      expect(getWorkspaces()).toEqual(sampleWorkspaces);
      expect(isInitialized()).toBe(true);
    });

    it('sets active workspace from backend preference', async () => {
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-2' });

      await initWorkspaces();

      expect(getActiveWorkspaceId()).toBe('ws-2');
    });

    it('persists backend preference to localStorage', async () => {
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });

      await initWorkspaces();

      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes:active_workspace', 'ws-1');
    });

    it('falls back to localStorage when backend returns 404', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockRejectedValueOnce(new ApiRequestError(404, null));

      // Pre-set localStorage
      localStorageMock.getItem
        .mockReturnValueOnce(
          'hnotes:active_workspace' in localStorageStore
            ? localStorageStore['hnotes:active_workspace']
            : 'ws-2',
        )
        .mockReturnValue('ws-2');
      localStorageStore['hnotes:active_workspace'] = 'ws-2';

      await initWorkspaces();

      expect(getActiveWorkspaceId()).toBe('ws-2');
      // Should also push the localStorage value to the backend
      expect(mockPushActiveWorkspace).toHaveBeenCalledWith('ws-2');
    });

    it('falls back to first workspace when no backend preference and no localStorage', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockRejectedValueOnce(new ApiRequestError(404, null));
      // localStorage returns null for the key
      localStorageMock.getItem.mockReturnValue(null);

      await initWorkspaces();

      expect(getActiveWorkspaceId()).toBe('ws-1');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes:active_workspace', 'ws-1');
      expect(mockPushActiveWorkspace).toHaveBeenCalledWith('ws-1');
    });

    it('sets no active workspace when list is empty and no backend/localStorage value', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce([]);
      mockFetchActiveWorkspace.mockRejectedValueOnce(new ApiRequestError(404, null));
      localStorageMock.getItem.mockReturnValue(null);

      await initWorkspaces();

      expect(getActiveWorkspaceId()).toBeNull();
    });

    it('does not re-initialize on second call', async () => {
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });

      await initWorkspaces();
      const callCount = mockFetchWorkspaces.mock.calls.length;

      await initWorkspaces();
      expect(mockFetchWorkspaces.mock.calls.length).toBe(callCount);
    });

    it('handles non-404 backend errors gracefully and falls back to localStorage', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockRejectedValueOnce(
        new ApiRequestError(500, { error: 'Server error' }),
      );
      localStorageStore['hnotes:active_workspace'] = 'ws-2';
      localStorageMock.getItem.mockReturnValue('ws-2');

      await initWorkspaces();

      expect(getActiveWorkspaceId()).toBe('ws-2');
    });

    it('handles non-404 backend errors with localStorage fallback to first workspace', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockRejectedValueOnce(
        new ApiRequestError(500, { error: 'Server error' }),
      );
      localStorageMock.getItem.mockReturnValue(null);

      await initWorkspaces();

      expect(getActiveWorkspaceId()).toBe('ws-1');
    });
  });

  describe('localStorage validation (P1-032)', () => {
    it('falls back to first workspace when localStorage ID is not in fetched list', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockRejectedValueOnce(new ApiRequestError(404, null));
      // localStorage has a stale ID that doesn't exist in the workspace list
      localStorageStore['hnotes:active_workspace'] = 'ws-deleted';
      localStorageMock.getItem.mockReturnValue('ws-deleted');

      await initWorkspaces();

      // Should fall through to first workspace, not use the stale ID
      expect(getActiveWorkspaceId()).toBe('ws-1');
      expect(getActiveWorkspace()?.name).toBe('Personal');
    });

    it('does not push stale localStorage ID to backend', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockRejectedValueOnce(new ApiRequestError(404, null));
      localStorageStore['hnotes:active_workspace'] = 'ws-deleted';
      localStorageMock.getItem.mockReturnValue('ws-deleted');

      await initWorkspaces();

      // Should push the valid fallback (ws-1), not the stale ID
      expect(mockPushActiveWorkspace).not.toHaveBeenCalledWith('ws-deleted');
      expect(mockPushActiveWorkspace).toHaveBeenCalledWith('ws-1');
    });
  });

  describe('initWorkspaces failure allows retry (P2-037)', () => {
    it('allows retry when fetchWorkspaces rejects', async () => {
      mockFetchWorkspaces.mockRejectedValueOnce(new Error('Network error'));

      await initWorkspaces();

      // initialized should remain false, allowing retry
      expect(isInitialized()).toBe(false);
      expect(getWorkspaces()).toEqual([]);

      // Retry should work
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });

      await initWorkspaces();

      expect(isInitialized()).toBe(true);
      expect(getActiveWorkspaceId()).toBe('ws-1');
    });
  });

  describe('getActiveWorkspace', () => {
    it('returns the workspace object for the active ID', async () => {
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

      expect(getActiveWorkspace()).toEqual(workspaces[1]);
    });

    it('returns null when no workspace is active', () => {
      expect(getActiveWorkspace()).toBeNull();
    });
  });

  describe('setActiveWorkspace', () => {
    it('updates the active workspace ID in state', async () => {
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

      expect(getActiveWorkspaceId()).toBe('ws-1');
    });

    it('persists active workspace to localStorage', async () => {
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

    it('calls backend API to persist active workspace', async () => {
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

    it('still updates state even if backend call fails', async () => {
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

      mockPushActiveWorkspace.mockRejectedValueOnce(new Error('Network error'));
      await setActiveWorkspace('ws-1');

      // State should still be updated despite backend failure
      expect(getActiveWorkspaceId()).toBe('ws-1');
    });

    it('rejects unknown workspace IDs (P2-035)', async () => {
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

      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await setActiveWorkspace('ws-nonexistent');
      consoleWarnSpy.mockRestore();

      // Should NOT change the active workspace ID
      expect(getActiveWorkspaceId()).toBe('ws-1');
      // Should NOT call the backend API with an invalid ID
      expect(mockPushActiveWorkspace).not.toHaveBeenCalledWith('ws-nonexistent');
      // Should NOT persist invalid ID to localStorage
      expect(localStorageMock.setItem).not.toHaveBeenCalledWith(
        'hnotes:active_workspace',
        'ws-nonexistent',
      );
    });
  });

  describe('resetStore', () => {
    it('resets all state to defaults', async () => {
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

      expect(getActiveWorkspaceId()).toBe('ws-1');
      expect(getWorkspaces()).toEqual(workspaces);

      resetStore();

      expect(getActiveWorkspaceId()).toBeNull();
      expect(getWorkspaces()).toEqual([]);
      expect(isLoading()).toBe(false);
      expect(isInitialized()).toBe(false);
    });

    it('allows re-initialization after reset', async () => {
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

      resetStore();

      mockFetchWorkspaces.mockResolvedValueOnce([
        {
          id: 'ws-2',
          name: 'Work',
          root_path: '/Work',
          settings: {} as Record<string, string>,
          created_at: 1713945700,
        },
      ]);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-2' });

      await initWorkspaces();
      expect(getActiveWorkspaceId()).toBe('ws-2');
      expect(getWorkspaces()).toHaveLength(1);
    });
  });

  // ============================================================
  // Workspace integration (Goal 16c)
  // ============================================================

  describe('workspace integration', () => {
    it('setActiveWorkspace triggers tree reload with workspace root', async () => {
      const workspaces: Workspace[] = [
        {
          id: 'ws-personal',
          name: 'Personal',
          root_path: '/Documents',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
        {
          id: 'ws-work',
          name: 'Work',
          root_path: '/Work',
          settings: {} as Record<string, string>,
          created_at: 1713945700,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-personal' });
      await initWorkspaces();

      // Clear mocks from init
      vi.clearAllMocks();
      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);

      await setActiveWorkspace('ws-work');

      expect(loadTree).toHaveBeenCalledWith('Work');
    });

    it('setActiveWorkspace clears note selection', async () => {
      const workspaces: Workspace[] = [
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

      vi.clearAllMocks();
      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);

      await setActiveWorkspace('ws-2');

      expect(clearSelection).toHaveBeenCalled();
    });

    it('setActiveWorkspace sets workspace root in file tree, note viewer, and note editor', async () => {
      const workspaces: Workspace[] = [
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

      vi.clearAllMocks();
      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);

      await setActiveWorkspace('ws-1');

      expect(setCurrentRootPath).toHaveBeenCalledWith('Documents');
      expect(setViewerWorkspaceRoot).toHaveBeenCalledWith('Documents');
      expect(setEditorWorkspaceRoot).toHaveBeenCalledWith('Documents');
    });

    it('initWorkspaces calls loadTree with workspace root after determining active workspace', async () => {
      const workspaces: Workspace[] = [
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

      expect(loadTree).toHaveBeenCalledWith('Documents');
      expect(clearSelection).toHaveBeenCalled();
      expect(setCurrentRootPath).toHaveBeenCalledWith('Documents');
    });

    it('initWorkspaces with no workspaces sets root path to empty and loads global tree', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce([]);
      mockFetchActiveWorkspace.mockRejectedValueOnce(new ApiRequestError(404, null));

      await initWorkspaces();

      expect(setCurrentRootPath).toHaveBeenCalledWith('');
      expect(setViewerWorkspaceRoot).toHaveBeenCalledWith('');
      expect(setEditorWorkspaceRoot).toHaveBeenCalledWith('');
      expect(loadTree).toHaveBeenCalledWith(undefined);
    });

    it('setActiveWorkspace strips leading slashes from root_path', async () => {
      const workspaces: Workspace[] = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents/Notes',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();

      // initWorkspaces already calls these; clear and test setActiveWorkspace
      vi.clearAllMocks();
      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);

      await setActiveWorkspace('ws-1');

      expect(setCurrentRootPath).toHaveBeenCalledWith('Documents/Notes');
    });
  });
});
