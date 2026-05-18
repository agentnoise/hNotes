import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { TrashEntry } from '@app-types/index';

// Mock the API client module before importing the store
vi.mock('@api/client', () => ({
  listTrash: vi.fn(),
  restoreFromTrash: vi.fn(),
  emptyTrash: vi.fn(),
}));

// Mock the fileTree store (trash store imports refreshTree)
vi.mock('@stores/fileTree.svelte', () => ({
  refreshTree: vi.fn(),
}));

import { listTrash, restoreFromTrash, emptyTrash } from '@api/client';
import { refreshTree } from '@stores/fileTree.svelte';
import {
  getItems,
  isLoading,
  getError,
  isRestoring,
  isEmptying,
  fetchTrash,
  restoreItem,
  emptyAllTrash,
  resetStore,
} from './trash.svelte';

const mockTrashEntries: TrashEntry[] = [
  {
    id: 'trash-1',
    original_path: 'notes/hello.md',
    is_dir: false,
    deleted_at: '2026-04-15T10:00:00+00:00',
  },
  {
    id: 'trash-2',
    original_path: 'notes/folder',
    is_dir: true,
    deleted_at: '2026-04-14T08:30:00+00:00',
  },
  {
    id: 'trash-3',
    original_path: 'readme.md',
    is_dir: false,
    deleted_at: '2026-04-16T12:00:00+00:00',
  },
];

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.mocked(listTrash).mockResolvedValue([...mockTrashEntries]);
  vi.mocked(restoreFromTrash).mockResolvedValue({ path: 'notes/hello.md' });
  vi.mocked(emptyTrash).mockResolvedValue(undefined);
});

// ============================================================
// Initial state
// ============================================================

describe('trash store', () => {
  describe('initial state', () => {
    it('starts with empty items list', () => {
      expect(getItems()).toEqual([]);
    });

    it('starts not loading', () => {
      expect(isLoading()).toBe(false);
    });

    it('starts with no error', () => {
      expect(getError()).toBeNull();
    });

    it('starts not restoring', () => {
      expect(isRestoring()).toBe(false);
    });

    it('starts not emptying', () => {
      expect(isEmptying()).toBe(false);
    });
  });

  // ============================================================
  // fetchTrash
  // ============================================================

  describe('fetchTrash', () => {
    it('loads trash items from the API', async () => {
      await fetchTrash();
      expect(listTrash).toHaveBeenCalled();
      expect(getItems()).toEqual(mockTrashEntries);
    });

    it('sets loading state during fetch', async () => {
      let loadingDuringFetch = false;
      vi.mocked(listTrash).mockImplementation(async () => {
        loadingDuringFetch = isLoading();
        return [...mockTrashEntries];
      });

      await fetchTrash();
      expect(loadingDuringFetch).toBe(true);
      expect(isLoading()).toBe(false);
    });

    it('handles API errors', async () => {
      vi.mocked(listTrash).mockRejectedValue(new Error('Network error'));

      await fetchTrash();
      expect(getError()).toBe('Network error');
    });

    it('clears error on successful fetch', async () => {
      vi.mocked(listTrash).mockRejectedValueOnce(new Error('Network error'));
      await fetchTrash();

      vi.mocked(listTrash).mockResolvedValue([...mockTrashEntries]);
      await fetchTrash();

      expect(getError()).toBeNull();
      expect(getItems()).toEqual(mockTrashEntries);
    });

    it('replaces items on subsequent fetches', async () => {
      await fetchTrash();
      expect(getItems()).toEqual(mockTrashEntries);

      const newItems: TrashEntry[] = [
        {
          id: 'trash-new',
          original_path: 'new.md',
          is_dir: false,
          deleted_at: '2026-04-17T10:00:00+00:00',
        },
      ];
      vi.mocked(listTrash).mockResolvedValue(newItems);
      await fetchTrash();
      expect(getItems()).toEqual(newItems);
    });
  });

  // ============================================================
  // restoreItem
  // ============================================================

  describe('restoreItem', () => {
    it('calls restoreFromTrash with correct trash_id', async () => {
      await fetchTrash();
      await restoreItem('trash-1');
      expect(restoreFromTrash).toHaveBeenCalledWith({ trash_id: 'trash-1' }, undefined);
    });

    it('calls restoreFromTrash with target_path when provided', async () => {
      await fetchTrash();
      await restoreItem('trash-1', 'notes/restored.md');
      expect(restoreFromTrash).toHaveBeenCalledWith({
        trash_id: 'trash-1',
        target_path: 'notes/restored.md',
      }, undefined);
    });

    it('does not include target_path when not provided', async () => {
      await fetchTrash();
      await restoreItem('trash-1');
      const call = vi.mocked(restoreFromTrash).mock.calls[0];
      const arg = call?.[0];
      expect(arg).not.toHaveProperty('target_path');
    });

    it('removes the restored item from the items list', async () => {
      await fetchTrash();
      expect(getItems()).toHaveLength(3);

      await restoreItem('trash-1');
      expect(getItems()).toHaveLength(2);
      expect(getItems().find((i) => i.id === 'trash-1')).toBeUndefined();
    });

    it('refreshes the file tree after restore', async () => {
      await fetchTrash();
      await restoreItem('trash-1');
      expect(refreshTree).toHaveBeenCalled();
    });

    it('returns the restored path on success', async () => {
      await fetchTrash();
      const result = await restoreItem('trash-1');
      expect(result).toBe('notes/hello.md');
    });

    it('returns null on failure', async () => {
      vi.mocked(restoreFromTrash).mockRejectedValue(new Error('Restore failed'));
      await fetchTrash();
      const result = await restoreItem('trash-1');
      expect(result).toBeNull();
    });

    it('sets error on failure', async () => {
      vi.mocked(restoreFromTrash).mockRejectedValue(new Error('Restore failed'));
      await fetchTrash();
      await restoreItem('trash-1');
      expect(getError()).toBe('Restore failed');
    });

    it('sets restoring state during restore', async () => {
      let restoringDuringOp = false;
      vi.mocked(restoreFromTrash).mockImplementation(async () => {
        restoringDuringOp = isRestoring();
        return { path: 'notes/hello.md' };
      });

      await fetchTrash();
      await restoreItem('trash-1');
      expect(restoringDuringOp).toBe(true);
      expect(isRestoring()).toBe(false);
    });
  });

  // ============================================================
  // emptyAllTrash
  // ============================================================

  describe('emptyAllTrash', () => {
    it('calls the emptyTrash API', async () => {
      await emptyAllTrash();
      expect(emptyTrash).toHaveBeenCalled();
    });

    it('clears all items from the list', async () => {
      await fetchTrash();
      expect(getItems()).toHaveLength(3);

      await emptyAllTrash();
      expect(getItems()).toEqual([]);
    });

    it('returns true on success', async () => {
      const result = await emptyAllTrash();
      expect(result).toBe(true);
    });

    it('returns false on failure', async () => {
      vi.mocked(emptyTrash).mockRejectedValue(new Error('Empty failed'));
      const result = await emptyAllTrash();
      expect(result).toBe(false);
    });

    it('sets error on failure', async () => {
      vi.mocked(emptyTrash).mockRejectedValue(new Error('Empty failed'));
      await emptyAllTrash();
      expect(getError()).toBe('Empty failed');
    });

    it('sets emptying state during operation', async () => {
      let emptyingDuringOp = false;
      vi.mocked(emptyTrash).mockImplementation(async () => {
        emptyingDuringOp = isEmptying();
        return undefined;
      });

      await emptyAllTrash();
      expect(emptyingDuringOp).toBe(true);
      expect(isEmptying()).toBe(false);
    });

    it('does not refresh file tree (items are permanently deleted)', async () => {
      await emptyAllTrash();
      expect(refreshTree).not.toHaveBeenCalled();
    });
  });

  // ============================================================
  // resetStore
  // ============================================================

  describe('resetStore', () => {
    it('resets all state to initial values', async () => {
      await fetchTrash();
      expect(getItems()).toHaveLength(3);

      resetStore();
      expect(getItems()).toEqual([]);
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
      expect(isRestoring()).toBe(false);
      expect(isEmptying()).toBe(false);
    });
  });
});
