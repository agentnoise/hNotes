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
  createWorkspace,
  updateWorkspace,
  deleteWorkspace,
  syncActiveWorkspaceSettings,
  resetStore,
} from './workspaceStore.svelte';

// Mock the workspace API module
vi.mock('@api/workspace', () => ({
  getWorkspaces: vi.fn(() => Promise.resolve([])),
  getActiveWorkspace: vi.fn(() => Promise.resolve({ workspace_id: null })),
  setActiveWorkspace: vi.fn(() => Promise.resolve()),
  createWorkspace: vi.fn(() => Promise.resolve({})),
  updateWorkspace: vi.fn(() => Promise.resolve({})),
  deleteWorkspace: vi.fn(() => Promise.resolve()),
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

// Mock the tags store (workspace store calls setWorkspaceRoot + refreshTags)
vi.mock('@stores/tags.svelte', () => ({
  setWorkspaceRoot: vi.fn(),
  refreshTags: vi.fn(() => Promise.resolve()),
}));

// Mock the database store (workspace store calls setWorkspaceRoot)
vi.mock('@stores/database.svelte', () => ({
  setWorkspaceRoot: vi.fn(),
}));

// Mock the templates store (workspace store calls setWorkspaceRoot + fetchTemplates)
vi.mock('@stores/templates.svelte', () => ({
  setWorkspaceRoot: vi.fn(),
  fetchTemplates: vi.fn(() => Promise.resolve()),
}));

import {
  getWorkspaces as fetchWorkspaces,
  getActiveWorkspace as fetchActiveWorkspace,
  setActiveWorkspace as pushActiveWorkspace,
  createWorkspace as apiCreateWorkspace,
  updateWorkspace as apiUpdateWorkspace,
  deleteWorkspace as apiDeleteWorkspace,
} from '@api/workspace';

import { loadTree, setCurrentRootPath } from '@stores/fileTree.svelte';
import { clearSelection } from '@stores/selectedNote.svelte';
import { setWorkspaceRoot as setViewerWorkspaceRoot } from '@stores/noteViewer.svelte';
import { setWorkspaceRoot as setEditorWorkspaceRoot } from '@stores/noteEditor.svelte';
// Tags store: setWorkspaceRoot and refreshTags are mocked above via vi.mock;
// imported for type-safe reference in assertions below.
import { setWorkspaceRoot as setTagsWorkspaceRoot, refreshTags } from '@stores/tags.svelte';
// refreshTags is mocked via vi.mock; the explicit import above provides
// the type-safe reference for assertions. The mock module is defined earlier.

const mockFetchWorkspaces = vi.mocked(fetchWorkspaces);
const mockFetchActiveWorkspace = vi.mocked(fetchActiveWorkspace);
const mockPushActiveWorkspace = vi.mocked(pushActiveWorkspace);
const mockApiCreateWorkspace = vi.mocked(apiCreateWorkspace);
const mockApiUpdateWorkspace = vi.mocked(apiUpdateWorkspace);
const mockApiDeleteWorkspace = vi.mocked(apiDeleteWorkspace);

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
    it('a concurrent call waits for the in-flight init instead of returning early', async () => {
      // Regression: App's auth effect could call initWorkspaces() a second time
      // while the first was awaiting the active-workspace fetch. The second
      // call saw `initialized` and returned true before any workspace was
      // applied, so the deep link was reconciled against an empty tree.
      let resolveActive!: (v: { workspace_id: string }) => void;
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockReturnValueOnce(
        new Promise((r) => { resolveActive = r; }),
      );

      const first = initWorkspaces();
      await Promise.resolve(); await Promise.resolve(); // let the list fetch settle
      let secondDone = false;
      const second = initWorkspaces().then((ok) => { secondDone = true; return ok; });
      await Promise.resolve(); await Promise.resolve();
      expect(secondDone).toBe(false);
      expect(getActiveWorkspaceId()).toBeNull();

      resolveActive({ workspace_id: 'ws-2' });
      expect(await second).toBe(true);
      expect(getActiveWorkspaceId()).toBe('ws-2');
      expect(await first).toBe(true);
      expect(mockFetchWorkspaces).toHaveBeenCalledTimes(1);
    });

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

      expect(loadTree).toHaveBeenCalledWith('/Work');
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

      expect(setCurrentRootPath).toHaveBeenCalledWith('/Documents');
      expect(setViewerWorkspaceRoot).toHaveBeenCalledWith('/Documents');
      expect(setEditorWorkspaceRoot).toHaveBeenCalledWith('/Documents');
      expect(setTagsWorkspaceRoot).toHaveBeenCalledWith('/Documents');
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

      expect(loadTree).toHaveBeenCalledWith('/Documents');
      expect(clearSelection).toHaveBeenCalled();
      expect(setCurrentRootPath).toHaveBeenCalledWith('/Documents');
    });

    it('initWorkspaces with no workspaces sets root path to empty and loads empty tree', async () => {
      const { ApiRequestError } = await import('@api/client');
      mockFetchWorkspaces.mockResolvedValueOnce([]);
      mockFetchActiveWorkspace.mockRejectedValueOnce(new ApiRequestError(404, null));

      await initWorkspaces();

      expect(setCurrentRootPath).toHaveBeenCalledWith('');
      expect(setViewerWorkspaceRoot).toHaveBeenCalledWith('');
      expect(setEditorWorkspaceRoot).toHaveBeenCalledWith('');
      expect(setTagsWorkspaceRoot).toHaveBeenCalledWith('');
      // Zero-workspace state: loadTree called with no args to clear tree
      expect(loadTree).toHaveBeenCalledWith();
    });

    it('setActiveWorkspace preserves absolute root_path including leading slash', async () => {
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

      expect(setCurrentRootPath).toHaveBeenCalledWith('/Documents/Notes');
    });
    // Phase 2C: Zero-workspace state — initWorkspaces with empty list

    it('zero-workspace init: activeWorkspaceId is null and loadTree called to clear tree', async () => {
      mockFetchWorkspaces.mockResolvedValueOnce([]);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: null });

      await initWorkspaces();

      expect(getActiveWorkspaceId()).toBeNull();
      expect(getActiveWorkspace()).toBeNull();
      // Tree should be cleared via loadTree() with no args
      expect(loadTree).toHaveBeenCalledWith();
    });

    // Phase 2C: Raw absolute root_path preserved (no slash-stripping)

    it('applyWorkspaceChange passes raw root_path with leading slash to all stores', async () => {
      const workspaces: Workspace[] = [
        {
          id: 'ws-1',
          name: 'My Notes',
          root_path: '/home/user/MyNotes',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
      ];
      mockFetchWorkspaces.mockResolvedValueOnce(workspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });

      await initWorkspaces();

      // All downstream stores should receive the raw absolute path
      expect(setCurrentRootPath).toHaveBeenCalledWith('/home/user/MyNotes');
      expect(setViewerWorkspaceRoot).toHaveBeenCalledWith('/home/user/MyNotes');
      expect(setEditorWorkspaceRoot).toHaveBeenCalledWith('/home/user/MyNotes');
      expect(setTagsWorkspaceRoot).toHaveBeenCalledWith('/home/user/MyNotes');
      expect(loadTree).toHaveBeenCalledWith('/home/user/MyNotes');
    });

    // Phase 2C: applyWorkspaceChange(null) does not load tree

    it('applyWorkspaceChange with null workspace clears tree without loading tags', async () => {
      // First, init with one workspace to get a real applyWorkspaceChange call
      mockFetchWorkspaces.mockResolvedValueOnce([
        {
          id: 'ws-1',
          name: 'Temp',
          root_path: '/tmp',
          settings: {} as Record<string, string>,
          created_at: 1713945600,
        },
      ]);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();

      // Clear mocks to isolate the deleteWorkspace → applyWorkspaceChange(null) path
      vi.clearAllMocks();

      // Set up: delete the last workspace
      mockApiDeleteWorkspace.mockResolvedValueOnce(undefined);
      mockFetchWorkspaces.mockResolvedValueOnce([]);

      await deleteWorkspace('ws-1');

      // applyWorkspaceChange(null) should:
      // 1. Set all roots to empty string
      expect(setCurrentRootPath).toHaveBeenCalledWith('');
      expect(setViewerWorkspaceRoot).toHaveBeenCalledWith('');
      expect(setEditorWorkspaceRoot).toHaveBeenCalledWith('');
      expect(setTagsWorkspaceRoot).toHaveBeenCalledWith('');
      // 2. Clear selection
      expect(clearSelection).toHaveBeenCalled();
      // 3. Call loadTree() to clear the tree (but NOT refreshTags)
      expect(loadTree).toHaveBeenCalledWith();
      expect(refreshTags).not.toHaveBeenCalled();
    });
  });

  // ============================================================
  // Workspace CRUD store actions (Goal 16e)
  // ============================================================

  describe('createWorkspace', () => {
    it('calls API, refreshes list, and sets new workspace as active by default', async () => {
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

      // Reset mocks to clear stale mockResolvedValueOnce queues from prior tests
      vi.resetAllMocks();
      // Re-establish default mock implementations after reset
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const newWorkspace: Workspace = {
        id: 'ws-2',
        name: 'Work',
        root_path: '/Work',
        settings: {} as Record<string, string>,
        created_at: 1713945800,
      };
      const refreshedWorkspaces: Workspace[] = [workspaces[0], newWorkspace];

      mockApiCreateWorkspace.mockResolvedValueOnce(newWorkspace);
      // After create, refresh returns the full list including the new workspace
      mockFetchWorkspaces.mockResolvedValueOnce(refreshedWorkspaces);

      const result = await createWorkspace('Work', '/Work');

      expect(mockApiCreateWorkspace).toHaveBeenCalledWith('Work', '/Work', {
        settings: undefined,
        initialize: true,
      });
      expect(result).toEqual(newWorkspace);
      expect(getActiveWorkspaceId()).toBe('ws-2');
      // Should have reloaded the tree for the new workspace
      expect(loadTree).toHaveBeenCalledWith('/Work');
    });

    it('calls API with settings when provided', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const newWorkspace: Workspace = {
        id: 'ws-2',
        name: 'Work',
        root_path: '/Work',
        settings: { theme: 'dark' } as Record<string, string>,
        created_at: 1713945800,
      };

      mockApiCreateWorkspace.mockResolvedValueOnce(newWorkspace);
      mockFetchWorkspaces.mockResolvedValueOnce([workspaces[0], newWorkspace]);

      await createWorkspace('Work', '/Work', { settings: { theme: 'dark' } });

      expect(mockApiCreateWorkspace).toHaveBeenCalledWith('Work', '/Work', {
        settings: { theme: 'dark' },
        initialize: true,
      });
    });

    it('with setActive=false, creates workspace without switching active', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const newWorkspace: Workspace = {
        id: 'ws-2',
        name: 'Work',
        root_path: '/Work',
        settings: {} as Record<string, string>,
        created_at: 1713945800,
      };

      mockApiCreateWorkspace.mockResolvedValueOnce(newWorkspace);
      mockFetchWorkspaces.mockResolvedValueOnce([workspaces[0], newWorkspace]);

      const result = await createWorkspace('Work', '/Work', { setActive: false });

      expect(result).toEqual(newWorkspace);
      // Active workspace should NOT change
      expect(getActiveWorkspaceId()).toBe('ws-1');
      // Should NOT call pushActiveWorkspace
      expect(mockPushActiveWorkspace).not.toHaveBeenCalled();
      // Should NOT reload tree (active workspace didn't change)
      expect(loadTree).not.toHaveBeenCalled();
    });

    it('finds new workspace in refreshed list by name', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const newWorkspace: Workspace = {
        id: 'ws-new-id',
        name: 'My Project',
        root_path: '/project',
        settings: {} as Record<string, string>,
        created_at: 1713945900,
      };

      mockApiCreateWorkspace.mockResolvedValueOnce(newWorkspace);
      mockFetchWorkspaces.mockResolvedValueOnce([workspaces[0], newWorkspace]);

      await createWorkspace('My Project', '/project');

      // Verify list was refreshed and new workspace is present
      const allWorkspaces = getWorkspaces();
      const found = allWorkspaces.find((ws) => ws.name === 'My Project');
      expect(found).toBeDefined();
      expect(found!.id).toBe('ws-new-id');
    });
  });

  describe('updateWorkspace', () => {
    it('calls API, refreshes list, and reloads tree when updating active workspace', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const updatedWorkspace: Workspace = {
        id: 'ws-1',
        name: 'Personal Renamed',
        root_path: '/Personal',
        settings: {} as Record<string, string>,
        created_at: 1713945600,
      };

      mockApiUpdateWorkspace.mockResolvedValueOnce(updatedWorkspace);
      mockFetchWorkspaces.mockResolvedValueOnce([updatedWorkspace]);

      const result = await updateWorkspace('ws-1', { name: 'Personal Renamed', root_path: '/Personal' });

      expect(mockApiUpdateWorkspace).toHaveBeenCalledWith('ws-1', {
        name: 'Personal Renamed',
        root_path: '/Personal',
      });
      expect(result).toEqual(updatedWorkspace);
      // Should reload tree since ws-1 is active and its root_path changed
      expect(loadTree).toHaveBeenCalledWith('/Personal');
      expect(setCurrentRootPath).toHaveBeenCalledWith('/Personal');
    });

    it('refreshes list but does not reload tree when updating inactive workspace', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const updatedWorkspace: Workspace = {
        id: 'ws-2',
        name: 'Work Renamed',
        root_path: '/WorkNew',
        settings: {} as Record<string, string>,
        created_at: 1713945700,
      };

      mockApiUpdateWorkspace.mockResolvedValueOnce(updatedWorkspace);
      mockFetchWorkspaces.mockResolvedValueOnce([workspaces[0], updatedWorkspace]);

      await updateWorkspace('ws-2', { name: 'Work Renamed' });

      expect(mockApiUpdateWorkspace).toHaveBeenCalledWith('ws-2', { name: 'Work Renamed' });
      // Active workspace should remain ws-1
      expect(getActiveWorkspaceId()).toBe('ws-1');
      // Should NOT reload tree since ws-2 is not active
      expect(loadTree).not.toHaveBeenCalled();
    });

    it('surfaces API errors as rejected promises', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const { ApiRequestError } = await import('@api/client');
      mockApiUpdateWorkspace.mockRejectedValueOnce(new ApiRequestError(404, { error: 'Workspace not found' }));

      await expect(updateWorkspace('ws-missing', { name: 'X' })).rejects.toThrow(ApiRequestError);
    });
  });

  describe('deleteWorkspace', () => {
    it('calls API, refreshes list, and falls back to first remaining workspace when deleting active', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      // After deletion, only ws-2 remains
      const remainingWorkspaces: Workspace[] = [workspaces[1]];
      mockApiDeleteWorkspace.mockResolvedValueOnce(undefined);
      mockFetchWorkspaces.mockResolvedValueOnce(remainingWorkspaces);

      await deleteWorkspace('ws-1');

      expect(mockApiDeleteWorkspace).toHaveBeenCalledWith('ws-1');
      // Should fall back to ws-2 as the new active workspace
      expect(getActiveWorkspaceId()).toBe('ws-2');
      // Should reload tree for the new active workspace
      expect(loadTree).toHaveBeenCalledWith('/Work');
    });

    it('sets active to null when deleting the last workspace', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      mockApiDeleteWorkspace.mockResolvedValueOnce(undefined);
      // After deletion, no workspaces remain
      mockFetchWorkspaces.mockResolvedValueOnce([]);

      await deleteWorkspace('ws-1');

      expect(mockApiDeleteWorkspace).toHaveBeenCalledWith('ws-1');
      // No remaining workspaces — active should be null
      expect(getActiveWorkspaceId()).toBeNull();
    });

    it('does not change active workspace or reload tree when deleting inactive workspace', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const remainingWorkspaces: Workspace[] = [workspaces[0]];
      mockApiDeleteWorkspace.mockResolvedValueOnce(undefined);
      mockFetchWorkspaces.mockResolvedValueOnce(remainingWorkspaces);

      await deleteWorkspace('ws-2');

      expect(mockApiDeleteWorkspace).toHaveBeenCalledWith('ws-2');
      // Active workspace should still be ws-1
      expect(getActiveWorkspaceId()).toBe('ws-1');
      // Should NOT reload tree since active workspace didn't change
      expect(loadTree).not.toHaveBeenCalled();
    });

    it('surfaces API errors as rejected promises', async () => {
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

      vi.resetAllMocks();
      mockPushActiveWorkspace.mockResolvedValue(undefined);

      const { ApiRequestError } = await import('@api/client');
      mockApiDeleteWorkspace.mockRejectedValueOnce(new ApiRequestError(404, { error: 'Workspace not found' }));

      await expect(deleteWorkspace('ws-missing')).rejects.toThrow(ApiRequestError);
    });
  });

  describe('syncActiveWorkspaceSettings', () => {
    async function initWithActive(): Promise<void> {
      mockFetchWorkspaces.mockResolvedValueOnce(sampleWorkspaces);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: 'ws-1' });
      await initWorkspaces();
    }

    it('replaces the active workspace settings in the in-memory list', async () => {
      await initWithActive();
      expect(getActiveWorkspace()?.settings).toEqual({ theme: 'dark' });

      // Ignore unrelated init-time API traffic (sidebar flush in
      // applyWorkspaceChange); assert only what sync itself does.
      mockApiUpdateWorkspace.mockClear();
      syncActiveWorkspaceSettings({ theme_mode: 'midnight-mint', theme_id: '' });

      expect(getActiveWorkspace()?.settings).toEqual({
        theme_mode: 'midnight-mint',
        theme_id: '',
      });
      // Pure local cache update — the caller owns the backend write.
      expect(mockApiUpdateWorkspace).not.toHaveBeenCalled();
    });

    it('only touches the active workspace, leaving others untouched', async () => {
      await initWithActive();

      syncActiveWorkspaceSettings({ theme_mode: 'dark' });

      const ws2 = getWorkspaces().find((w) => w.id === 'ws-2');
      expect(ws2?.settings).toEqual({});
    });

    it('is a no-op when there is no active workspace', () => {
      expect(getActiveWorkspace()).toBeNull();
      expect(() => syncActiveWorkspaceSettings({ theme_mode: 'dark' })).not.toThrow();
      expect(getActiveWorkspace()).toBeNull();
    });
  });
});
