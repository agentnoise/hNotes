import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ApiRequestError } from '@api/client';

// Mock the API client module before importing the store
vi.mock('@api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@api/client')>();
  return {
    getNote: vi.fn(),
    ApiRequestError: actual.ApiRequestError,
  };
});

import { getNote } from '@api/client';
import {
  getCurrentPath,
  getContent,
  getModified,
  getBanner,
  isLoading,
  getError,
  loadNote,
  clearViewer,
  getWorkspaceRoot,
  setWorkspaceRoot,
  resetStore,
} from './noteViewer.svelte';

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.mocked(getNote).mockResolvedValue({
    content: '# Hello World\n\nThis is a test note.',
    modified: 1712851200,
    banner: null,
  });
});

// ============================================================
// Initial state
// ============================================================

describe('noteViewer store', () => {
  describe('initial state', () => {
    it('starts with no current path', () => {
      expect(getCurrentPath()).toBeNull();
    });

    it('starts with empty content', () => {
      expect(getContent()).toBe('');
    });

    it('starts with null modified', () => {
      expect(getModified()).toBeNull();
    });

    it('starts with null banner', () => {
      expect(getBanner()).toBeNull();
    });

    it('starts not loading', () => {
      expect(isLoading()).toBe(false);
    });

    it('starts with no error', () => {
      expect(getError()).toBeNull();
    });
  });

  // ============================================================
  // loadNote
  // ============================================================

  describe('loadNote', () => {
    it('loads note content from the API', async () => {
      await loadNote('notes/test.md');
      expect(getNote).toHaveBeenCalledWith('notes/test.md', undefined);
      expect(getContent()).toBe('# Hello World\n\nThis is a test note.');
    });

    it('sets the current path', async () => {
      await loadNote('notes/test.md');
      expect(getCurrentPath()).toBe('notes/test.md');
    });

    it('stores the modified timestamp from X-Modified-Time', async () => {
      await loadNote('notes/test.md');
      expect(getModified()).toBe(1712851200);
    });

    it('sets loading state during load', async () => {
      let loadingDuringLoad = false;
      vi.mocked(getNote).mockImplementation(async () => {
        loadingDuringLoad = isLoading();
        return { content: 'test', modified: 123, banner: null };
      });

      await loadNote('notes/test.md');
      expect(loadingDuringLoad).toBe(true);
      expect(isLoading()).toBe(false);
    });

    it('clears error and content on new load', async () => {
      // First load fails
      vi.mocked(getNote).mockRejectedValueOnce(
        new ApiRequestError(404, { error: 'API error 404' }),
      );
      await loadNote('notes/missing.md');
      expect(getError()).toBe('Note not found');

      // Second load succeeds — error should be cleared
      vi.mocked(getNote).mockResolvedValue({
        content: 'fresh content',
        modified: 999,
        banner: null,
      });
      await loadNote('notes/fresh.md');
      expect(getError()).toBeNull();
      expect(getContent()).toBe('fresh content');
    });

    it('handles 404 errors with specific message', async () => {
      const error404 = new ApiRequestError(404, { error: 'Not found' });
      vi.mocked(getNote).mockRejectedValue(error404);

      await loadNote('notes/missing.md');
      expect(getError()).toBe('Note not found');
    });

    it('handles other API errors with status code', async () => {
      const error500 = new ApiRequestError(500, { error: 'Internal Server Error' });
      vi.mocked(getNote).mockRejectedValue(error500);

      await loadNote('notes/broken.md');
      expect(getError()).toBe('Error 500: Internal Server Error');
    });

    it('handles generic errors without status code', async () => {
      vi.mocked(getNote).mockRejectedValue(new Error('Network failure'));

      await loadNote('notes/offline.md');
      expect(getError()).toBe('Network failure');
    });

    it('handles non-Error throws', async () => {
      vi.mocked(getNote).mockRejectedValue('string error');

      await loadNote('notes/weird.md');
      expect(getError()).toBe('Failed to load note');
    });

    it('preserves modified=null when header is absent', async () => {
      vi.mocked(getNote).mockResolvedValue({
        content: 'no modified header',
        modified: null,
        banner: null,
      });

      await loadNote('notes/no-mtime.md');
      expect(getModified()).toBeNull();
      expect(getContent()).toBe('no modified header');
    });

    it('stores banner path from X-Banner header', async () => {
      vi.mocked(getNote).mockResolvedValue({
        content: '---\nbanner: images/header.jpg\n---\n# Note',
        modified: 1712851200,
        banner: 'images/header.jpg',
      });

      await loadNote('notes/banner-note.md');
      expect(getBanner()).toBe('images/header.jpg');
    });

    it('stores null banner when X-Banner header is absent', async () => {
      vi.mocked(getNote).mockResolvedValue({
        content: '# No banner note',
        modified: 1712851200,
        banner: null,
      });

      await loadNote('notes/no-banner.md');
      expect(getBanner()).toBeNull();
    });

    // Bug 4 fix: loadNote should skip duplicate loads for the same path
    it('skips duplicate load for same path while already loading', async () => {
      let callCount = 0;
      vi.mocked(getNote).mockImplementation(async () => {
        callCount++;
        return { content: 'test', modified: 123, banner: null };
      });

      // Start first load
      const load1 = loadNote('notes/test.md');
      // Try to load the same path while first is in progress
      await loadNote('notes/test.md');
      await load1;

      // getNote should only be called once (duplicate was skipped)
      expect(callCount).toBe(1);
    });

    it('allows loading a different path while another is loading', async () => {
      const load1 = loadNote('notes/first.md');
      // Load a different path while first is in progress
      await loadNote('notes/second.md');
      await load1;

      // Both should have been fetched
      expect(getNote).toHaveBeenCalledWith('notes/first.md', undefined);
      expect(getNote).toHaveBeenCalledWith('notes/second.md', undefined);
    });
  });

  // ============================================================
  // clearViewer
  // ============================================================

  describe('clearViewer', () => {
    it('clears all viewer state', async () => {
      await loadNote('notes/test.md');
      expect(getCurrentPath()).toBe('notes/test.md');
      expect(getContent()).toBeTruthy();
      expect(getModified()).toBeTruthy();

      clearViewer();
      expect(getCurrentPath()).toBeNull();
      expect(getContent()).toBe('');
      expect(getModified()).toBeNull();
      expect(getBanner()).toBeNull();
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
    });
  });

  // ============================================================
  // Workspace root
  // ============================================================

  describe('workspace root', () => {
    it('starts with empty workspace root', () => {
      expect(getWorkspaceRoot()).toBe('');
    });

    it('setWorkspaceRoot sets the workspace root', () => {
      setWorkspaceRoot('workspace-a');
      expect(getWorkspaceRoot()).toBe('workspace-a');
    });

    it('loadNote passes workspace root to getNote', async () => {
      setWorkspaceRoot('workspace-a');
      vi.mocked(getNote).mockResolvedValueOnce({ content: 'test', modified: 123, banner: null });
      await loadNote('notes/hello.md');
      expect(getNote).toHaveBeenCalledWith('notes/hello.md', 'workspace-a');
    });

    it('loadNote passes undefined when workspace root is empty', async () => {
      vi.mocked(getNote).mockResolvedValueOnce({ content: 'test', modified: 123, banner: null });
      await loadNote('notes/hello.md');
      expect(getNote).toHaveBeenCalledWith('notes/hello.md', undefined);
    });

    it('resetStore clears workspace root', () => {
      setWorkspaceRoot('workspace-a');
      resetStore();
      expect(getWorkspaceRoot()).toBe('');
    });
  });

  // ============================================================
  // resetStore
  // ============================================================

  describe('resetStore', () => {
    it('resets all state to initial values', async () => {
      await loadNote('notes/test.md');
      resetStore();
      expect(getCurrentPath()).toBeNull();
      expect(getContent()).toBe('');
      expect(getModified()).toBeNull();
      expect(getBanner()).toBeNull();
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
    });
  });
});
