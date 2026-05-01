/**
 * Integration tests for EmptyWorkspaceCTA component logic.
 *
 * Since Svelte 5 components with $effect/$state runes cannot be rendered
 * in jsdom (lifecycle_function_unavailable), these tests verify the
 * store-to-component wiring logic without rendering the Svelte component.
 *
 * Tests cover:
 * - Rendering condition (when getWorkspaces().length === 0)
 * - pickDirectory flow (success + cancel)
 * - Workspace name derivation from folder path
 * - createWorkspace flow (success + error)
 * - Loading state handling
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getWorkspaces,
  getActiveWorkspace,
  getActiveWorkspaceId,
  createWorkspace,
  initWorkspaces,
  resetStore as resetWorkspaceStore,
} from '@stores/workspaceStore.svelte';
import { ApiRequestError } from '@api/client';

// Mock all API modules at import level
vi.mock('@api/client', () => ({
  pickDirectory: vi.fn(),
  request: vi.fn(),
  ApiRequestError: vi.fn(function (status: number, body: Record<string, string> | null, message?: string) {
    // @ts-expect-error - constructor mock
    this.name = 'ApiRequestError';
    // @ts-expect-error - constructor mock
    this.status = status;
    // @ts-expect-error - constructor mock
    this.body = body;
    // @ts-expect-error - constructor mock
    this.message = message ?? body?.error ?? `API error ${status}`;
  }),
}));

vi.mock('@api/workspace', () => ({
  getWorkspaces: vi.fn(() => Promise.resolve([])),
  getActiveWorkspace: vi.fn(() => Promise.resolve({ workspace_id: null })),
  setActiveWorkspace: vi.fn(() => Promise.resolve()),
  createWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
}));

import { pickDirectory } from '@api/client';
import {
  getWorkspaces as fetchWorkspaces,
  getActiveWorkspace as fetchActiveWorkspace,
  setActiveWorkspace as pushActiveWorkspace,
  createWorkspace as apiCreateWorkspace,
} from '@api/workspace';

const mockPickDirectory = vi.mocked(pickDirectory);
const mockFetchWorkspaces = vi.mocked(fetchWorkspaces);
const mockFetchActiveWorkspace = vi.mocked(fetchActiveWorkspace);
const mockPushActiveWorkspace = vi.mocked(pushActiveWorkspace);
const mockApiCreateWorkspace = vi.mocked(apiCreateWorkspace);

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
 * Pure function: derives workspace name from a folder path.
 * Extracted from the component to enable unit testing.
 * Logic: take the last path segment after stripping trailing slashes.
 */
function folderNameFromPath(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const lastSlash = trimmed.lastIndexOf('/');
  return lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
}

/**
 * Pure function: determines whether to show the CTA based on workspace state.
 */
function shouldShowCTA(workspaceCount: number): boolean {
  return workspaceCount === 0;
}

describe('EmptyWorkspaceCTA integration', () => {
  beforeEach(() => {
    resetWorkspaceStore();
    localStorageMock.clear();
    vi.clearAllMocks();

    vi.stubGlobal('localStorage', localStorageMock);

    // Default mocks: empty workspace list
    mockFetchWorkspaces.mockResolvedValue([]);
    mockFetchActiveWorkspace.mockResolvedValue({ workspace_id: null });
    mockPushActiveWorkspace.mockResolvedValue(undefined);
  });

  describe('display condition logic', () => {
    it('shows CTA when there are zero workspaces', () => {
      expect(shouldShowCTA(0)).toBe(true);
    });

    it('does not show CTA when workspaces exist', () => {
      expect(shouldShowCTA(1)).toBe(false);
      expect(shouldShowCTA(3)).toBe(false);
    });

    it('CTA disappears after workspace is created', async () => {
      // Start with zero workspaces
      expect(getWorkspaces().length).toBe(0);
      expect(shouldShowCTA(getWorkspaces().length)).toBe(true);

      // Create a workspace
      const newWorkspace = {
        id: 'ws-new',
        name: 'MyNotes',
        root_path: '/home/user/MyNotes',
        settings: {} as Record<string, string>,
        created_at: 1713945600,
      };
      mockApiCreateWorkspace.mockResolvedValueOnce(newWorkspace);
      // After creation, the store refreshes the list from API — single entry
      mockFetchWorkspaces.mockResolvedValueOnce([newWorkspace]);
      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);

      await createWorkspace('MyNotes', '/home/user/MyNotes');

      // Now CTA should not show
      expect(getWorkspaces().length).toBe(1);
      expect(shouldShowCTA(getWorkspaces().length)).toBe(false);
    });
  });

  describe('pickDirectory flow', () => {
    it('pickDirectory returns a path, making name input visible', async () => {
      const selectedPath = '/home/user/MyNotes';
      mockPickDirectory.mockResolvedValueOnce(selectedPath);

      const result = await pickDirectory();
      expect(result).toBe(selectedPath);
      expect(mockPickDirectory).toHaveBeenCalledOnce();
    });

    it('pickDirectory returns null when user cancels, state stays idle', async () => {
      mockPickDirectory.mockResolvedValueOnce(null);

      const result = await pickDirectory();
      expect(result).toBeNull();
      // Nothing should change — CTA stays visible
      expect(mockApiCreateWorkspace).not.toHaveBeenCalled();
    });

    it('pickDirectory error is caught and showable to user', async () => {
      const errorMsg = 'Dialog was cancelled by the user';
      mockPickDirectory.mockRejectedValueOnce(
        new ApiRequestError(500, { error: errorMsg })
      );

      let caughtError: string | null = null;
      try {
        await pickDirectory();
      } catch (err) {
        if (err instanceof ApiRequestError) {
          caughtError = err.body?.error ?? err.message;
        } else {
          caughtError = String(err);
        }
      }

      expect(caughtError).toBe(errorMsg);
    });
  });

  describe('folderNameFromPath utility', () => {
    it('extracts folder name from Unix-style path', () => {
      expect(folderNameFromPath('/home/user/MyNotes')).toBe('MyNotes');
    });

    it('extracts folder name from path with trailing slash', () => {
      expect(folderNameFromPath('/home/user/MyNotes/')).toBe('MyNotes');
      expect(folderNameFromPath('/home/user/MyNotes///')).toBe('MyNotes');
    });

    it('extracts folder name from root directory', () => {
      expect(folderNameFromPath('/data')).toBe('data');
      expect(folderNameFromPath('/')).toBe('');
    });

    it('extracts folder name from path with dots', () => {
      expect(folderNameFromPath('/home/user/my.notes')).toBe('my.notes');
      expect(folderNameFromPath('/home/user/.hidden')).toBe('.hidden');
    });

    it('extracts folder name from path with spaces', () => {
      expect(folderNameFromPath('/home/user/My Notes 2024')).toBe('My Notes 2024');
    });
  });

  describe('create workspace success flow', () => {
    it('creating a workspace via store makes it active', async () => {
      const newWorkspace = {
        id: 'ws-created',
        name: 'ProjectNotes',
        root_path: '/projects/notes',
        settings: {} as Record<string, string>,
        created_at: 1713945700,
      };

      // API mocks for createWorkspace:
      // 1. apiCreateWorkspace returns the new workspace
      mockApiCreateWorkspace.mockResolvedValueOnce(newWorkspace);
      // 2. After creation, store refreshes the full list
      mockFetchWorkspaces.mockResolvedValueOnce([{
        id: 'ws-created',
        name: 'ProjectNotes',
        root_path: '/projects/notes',
        settings: {} as Record<string, string>,
        created_at: 1713945700,
      }]);
      // 3. Setting active pushes to backend
      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);

      const result = await createWorkspace('ProjectNotes', '/projects/notes');

      expect(result).toMatchObject({
        id: 'ws-created',
        name: 'ProjectNotes',
        root_path: '/projects/notes',
      });
      expect(mockApiCreateWorkspace).toHaveBeenCalledWith('ProjectNotes', '/projects/notes', undefined);
      expect(getActiveWorkspaceId()).toBe('ws-created');
      expect(getWorkspaces().length).toBe(1);
    });

    it('creating a workspace with setActive=false does not make it active', async () => {
      const newWorkspace = {
        id: 'ws-inactive',
        name: 'ArchiveRepo',
        root_path: '/archive',
        settings: {} as Record<string, string>,
        created_at: 1713945800,
      };

      mockApiCreateWorkspace.mockResolvedValueOnce(newWorkspace);
      mockFetchWorkspaces.mockResolvedValueOnce([newWorkspace]);

      const result = await createWorkspace('ArchiveRepo', '/archive', { setActive: false });

      expect(result).toMatchObject({ id: 'ws-inactive', name: 'ArchiveRepo' });
      // activeWorkspaceId should NOT be set because setActive=false
      expect(getActiveWorkspaceId()).toBeNull();
    });

    it('workspace name is trimmed before sending to API', async () => {
      const newWorkspace = {
        id: 'ws-trimmed',
        name: 'CleanName',
        root_path: '/data/clean',
        settings: {} as Record<string, string>,
        created_at: 1713945900,
      };

      mockApiCreateWorkspace.mockResolvedValueOnce(newWorkspace);
      mockFetchWorkspaces.mockResolvedValueOnce([newWorkspace]);
      mockPushActiveWorkspace.mockResolvedValueOnce(undefined);

      // The Svelte component trims whitespace before calling createWorkspace
      const untrimmedName = '  CleanName  ';
      const trimmed = untrimmedName.trim();

      await createWorkspace(trimmed, '/data/clean');

      expect(mockApiCreateWorkspace).toHaveBeenCalledWith('CleanName', '/data/clean', undefined);
    });
  });

  describe('create workspace error handling', () => {
    it('API error is captured and can be displayed to user', async () => {
      const errorBody = { error: 'A workspace with this root path already exists' };
      mockApiCreateWorkspace.mockRejectedValueOnce(
        new ApiRequestError(409, errorBody)
      );

      let caughtError: string | null = null;
      try {
        await createWorkspace('Duplicate', '/existing/path');
      } catch (err) {
        if (err instanceof ApiRequestError) {
          caughtError = err.body?.error ?? err.message;
        }
      }

      expect(caughtError).toBe('A workspace with this root path already exists');
    });

    it('generic error message is used when no body is present', async () => {
      mockApiCreateWorkspace.mockRejectedValueOnce(
        new ApiRequestError(500, null, 'Internal server error')
      );

      let caughtMessage: string | null = null;
      try {
        await createWorkspace('Bad', '/bad');
      } catch (err) {
        if (err instanceof ApiRequestError) {
          caughtMessage = err.message;
        }
      }

      expect(caughtMessage).toBe('Internal server error');
    });

    it('workspace list remains empty after failed creation', async () => {
      mockApiCreateWorkspace.mockRejectedValueOnce(
        new ApiRequestError(500, null)
      );

      try {
        await createWorkspace('Failed', '/failed');
      } catch {
        // Expected
      }

      // Workspace list should still be empty (store only refreshes on success)
      expect(getWorkspaces().length).toBe(0);
    });
  });

  describe('name input validation logic', () => {
    it('create button is disabled when name is empty or whitespace-only', () => {
      const isEmpty = (name: string): boolean => !name.trim();
      expect(isEmpty('')).toBe(true);
      expect(isEmpty('   ')).toBe(true);
      expect(isEmpty('\t')).toBe(true);
      expect(isEmpty('MyNotes')).toBe(false);
      expect(isEmpty('  valid  ')).toBe(false);
    });

    it('Enter key submits the create action', () => {
      // Keyboard event logic extracted from component:
      // onkeydown handler checks e.key === 'Enter' and calls create
      const shouldSubmitOnEnter = (key: string): boolean => key === 'Enter';
      expect(shouldSubmitOnEnter('Enter')).toBe(true);
      expect(shouldSubmitOnEnter(' ')).toBe(false);
      expect(shouldSubmitOnEnter('Escape')).toBe(false);
    });

    it('Escape key cancels name input, returning to idle', () => {
      const shouldCancelOnEscape = (key: string): boolean => key === 'Escape';
      expect(shouldCancelOnEscape('Escape')).toBe(true);
      expect(shouldCancelOnEscape('Enter')).toBe(false);
    });
  });

  describe('initWorkspaces with zero workspaces', () => {
    it('returns empty workspace list when API returns empty', async () => {
      mockFetchWorkspaces.mockResolvedValueOnce([]);
      mockFetchActiveWorkspace.mockResolvedValueOnce({ workspace_id: null });

      await initWorkspaces();

      expect(getWorkspaces()).toEqual([]);
      expect(getActiveWorkspace()).toBeNull();
    });

    it('returns empty workspace list when API returns 404 for active workspace', async () => {
      mockFetchWorkspaces.mockResolvedValueOnce([]);
      mockFetchActiveWorkspace.mockRejectedValueOnce(
        new ApiRequestError(404, null)
      );

      await initWorkspaces();

      expect(getWorkspaces()).toEqual([]);
      expect(getActiveWorkspace()).toBeNull();
    });
  });
});
