import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the API client
vi.mock('@api/client', () => ({
  getTags: vi.fn(),
  getTagNotes: vi.fn(),
}));

import { getTags, getTagNotes } from '@api/client';
import {
  getTagsList,
  getSelectedTag,
  getTagNotesList,
  isTagsLoading,
  getTagsError,
  fetchTags,
  selectTag,
  clearTagSelection,
  refreshTags,
  setWorkspaceRoot,
  getWorkspaceRoot,
  resetStore,
} from './tags.svelte';
import type { TagCount, TagNote } from '@app-types/index';

const mockedGetTags = vi.mocked(getTags);
const mockedGetTagNotes = vi.mocked(getTagNotes);

describe('tags store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  describe('initial state', () => {
    it('starts with empty tags list', () => {
      expect(getTagsList()).toEqual([]);
    });

    it('starts with no selected tag', () => {
      expect(getSelectedTag()).toBeNull();
    });

    it('starts with empty tag notes', () => {
      expect(getTagNotesList()).toEqual([]);
    });

    it('starts not loading', () => {
      expect(isTagsLoading()).toBe(false);
    });

    it('starts with no error', () => {
      expect(getTagsError()).toBeNull();
    });
  });

  describe('fetchTags', () => {
    it('fetches tags from the API without workspace root', async () => {
      const mockTags: TagCount[] = [
        { tag: 'rust', count: 5 },
        { tag: 'programming', count: 3 },
      ];
      mockedGetTags.mockResolvedValue(mockTags);

      await fetchTags();

      expect(mockedGetTags).toHaveBeenCalledWith(undefined);
      expect(getTagsList()).toEqual(mockTags);
      expect(isTagsLoading()).toBe(false);
      expect(getTagsError()).toBeNull();
    });

    it('passes workspace root to API calls', async () => {
      mockedGetTags.mockResolvedValue([]);
      setWorkspaceRoot('my-workspace');

      await fetchTags();

      expect(mockedGetTags).toHaveBeenCalledWith('my-workspace');
    });

    it('sets loading state while fetching', async () => {
      let resolvePromise: (value: TagCount[]) => void;
      const promise = new Promise<TagCount[]>((resolve) => {
        resolvePromise = resolve;
      });
      mockedGetTags.mockReturnValue(promise);

      const fetchPromise = fetchTags();
      expect(isTagsLoading()).toBe(true);

      resolvePromise!([{ tag: 'test', count: 1 }]);
      await fetchPromise;

      expect(isTagsLoading()).toBe(false);
    });

    it('handles API errors', async () => {
      mockedGetTags.mockRejectedValue(new Error('Network error'));

      await fetchTags();

      expect(getTagsList()).toEqual([]);
      expect(getTagsError()).toBe('Network error');
      expect(isTagsLoading()).toBe(false);
    });

    it('handles non-Error failures', async () => {
      mockedGetTags.mockRejectedValue('string error');

      await fetchTags();

      expect(getTagsError()).toBe('Failed to load tags');
    });
  });

  describe('selectTag', () => {
    it('selects a tag and fetches its notes', async () => {
      const mockNotes: TagNote[] = [
        { path: 'notes/rust_basics.md', title: 'rust basics' },
        { path: 'notes/rust_advanced.md', title: 'rust advanced' },
      ];
      mockedGetTagNotes.mockResolvedValue(mockNotes);

      await selectTag('rust');

      expect(getSelectedTag()).toBe('rust');
      expect(mockedGetTagNotes).toHaveBeenCalledWith('rust', undefined);
      expect(getTagNotesList()).toEqual(mockNotes);
      expect(isTagsLoading()).toBe(false);
    });

    it('handles API errors when fetching tag notes', async () => {
      mockedGetTagNotes.mockRejectedValue(new Error('Server error'));

      await selectTag('rust');

      expect(getSelectedTag()).toBe('rust');
      expect(getTagNotesList()).toEqual([]);
      expect(getTagsError()).toBe('Server error');
    });

    it('handles non-Error failures when fetching tag notes', async () => {
      mockedGetTagNotes.mockRejectedValue('string error');

      await selectTag('rust');

      expect(getTagsError()).toBe('Failed to load tag notes');
    });

    it('sets loading state while fetching notes', async () => {
      let resolvePromise: (value: TagNote[]) => void;
      const promise = new Promise<TagNote[]>((resolve) => {
        resolvePromise = resolve;
      });
      mockedGetTagNotes.mockReturnValue(promise);

      const selectPromise = selectTag('rust');
      expect(isTagsLoading()).toBe(true);
      expect(getSelectedTag()).toBe('rust');

      resolvePromise!([{ path: 'test.md', title: 'test' }]);
      await selectPromise;

      expect(isTagsLoading()).toBe(false);
    });

    it('switches selected tag', async () => {
      mockedGetTagNotes.mockResolvedValue([]);

      await selectTag('rust');
      expect(getSelectedTag()).toBe('rust');

      await selectTag('javascript');
      expect(getSelectedTag()).toBe('javascript');
      expect(mockedGetTagNotes).toHaveBeenCalledWith('javascript', undefined);
    });

    it('discards stale response when rapid tag clicks occur (P2-001)', async () => {
      let resolveFirst: (value: TagNote[]) => void;
      let resolveSecond: (value: TagNote[]) => void;
      const firstPromise = new Promise<TagNote[]>((resolve) => {
        resolveFirst = resolve;
      });
      const secondPromise = new Promise<TagNote[]>((resolve) => {
        resolveSecond = resolve;
      });

      // First selectTag call returns a pending promise
      mockedGetTagNotes.mockReturnValueOnce(firstPromise);
      const firstSelect = selectTag('rust');

      // Second selectTag call before first resolves
      mockedGetTagNotes.mockReturnValueOnce(secondPromise);
      const secondSelect = selectTag('javascript');

      expect(getSelectedTag()).toBe('javascript');

      // First promise resolves (stale)
      resolveFirst!([{ path: 'rust.md', title: 'rust' }]);
      await firstSelect;

      // Second promise resolves (current)
      resolveSecond!([{ path: 'js.md', title: 'javascript' }]);
      await secondSelect;

      // tagNotes should contain the second (javascript) response, not the stale rust one
      expect(getSelectedTag()).toBe('javascript');
      expect(getTagNotesList()).toEqual([{ path: 'js.md', title: 'javascript' }]);
    });
  });

  describe('clearTagSelection', () => {
    it('clears selected tag and notes', async () => {
      mockedGetTagNotes.mockResolvedValue([{ path: 'test.md', title: 'test' }]);
      await selectTag('rust');

      expect(getSelectedTag()).toBe('rust');
      expect(getTagNotesList().length).toBeGreaterThan(0);

      clearTagSelection();

      expect(getSelectedTag()).toBeNull();
      expect(getTagNotesList()).toEqual([]);
    });
  });

  describe('refreshTags', () => {
    it('refreshes tags without changing error state on failure', async () => {
      const mockTags: TagCount[] = [
        { tag: 'rust', count: 5 },
        { tag: 'programming', count: 3 },
      ];
      mockedGetTags.mockResolvedValue(mockTags);

      await refreshTags();

      expect(getTagsList()).toEqual(mockTags);
      expect(getTagsError()).toBeNull();
    });

    it('does not update error state on refresh failure', async () => {
      // First fetch successfully
      mockedGetTags.mockResolvedValue([{ tag: 'test', count: 1 }]);
      await fetchTags();
      expect(getTagsError()).toBeNull();

      // Refresh fails
      mockedGetTags.mockRejectedValue(new Error('Network error'));
      await refreshTags();

      // Error state should NOT change (background refresh)
      expect(getTagsError()).toBeNull();
    });
  });

  describe('workspace root', () => {
    it('starts with empty workspace root', () => {
      expect(getWorkspaceRoot()).toBe('');
    });

    it('setWorkspaceRoot updates the workspace root', () => {
      setWorkspaceRoot('my-workspace');
      expect(getWorkspaceRoot()).toBe('my-workspace');
    });

    it('passes workspace root to selectTag API calls', async () => {
      mockedGetTagNotes.mockResolvedValue([]);
      setWorkspaceRoot('my-workspace');

      await selectTag('rust');

      expect(mockedGetTagNotes).toHaveBeenCalledWith('rust', 'my-workspace');
    });

    it('resetStore clears workspace root', () => {
      setWorkspaceRoot('my-workspace');
      resetStore();
      expect(getWorkspaceRoot()).toBe('');
    });
  });

  describe('resetStore', () => {
    it('resets all state to initial values', async () => {
      mockedGetTags.mockResolvedValue([{ tag: 'test', count: 1 }]);
      mockedGetTagNotes.mockResolvedValue([{ path: 'test.md', title: 'test' }]);

      await fetchTags();
      await selectTag('test');

      expect(getTagsList().length).toBeGreaterThan(0);
      expect(getSelectedTag()).toBe('test');

      resetStore();

      expect(getTagsList()).toEqual([]);
      expect(getSelectedTag()).toBeNull();
      expect(getTagNotesList()).toEqual([]);
      expect(isTagsLoading()).toBe(false);
      expect(getTagsError()).toBeNull();
    });
  });
});
