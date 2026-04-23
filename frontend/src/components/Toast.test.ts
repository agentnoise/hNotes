/**
 * Integration tests for the Toast component logic.
 *
 * Since Svelte 5 components with $effect/$state runes cannot be rendered
 * in jsdom (lifecycle_function_unavailable), these tests verify the
 * store-to-component wiring logic without rendering the Svelte component.
 *
 * The toast store tests (toast.test.ts) cover the core reactive
 * state logic. This file tests the integration between delete flow
 * and the toast undo mechanism.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Create mock functions using vi.hoisted for proper hoisting
const { mockDeleteNode, mockRestoreItem } = vi.hoisted(() => ({
  mockDeleteNode: vi.fn(),
  mockRestoreItem: vi.fn(),
}));

// Mock the fileTree store
vi.mock('@stores/fileTree.svelte', () => ({
  deleteNode: mockDeleteNode,
  refreshTree: vi.fn(),
}));

// Mock the trash store
vi.mock('@stores/trash.svelte', () => ({
  restoreItem: mockRestoreItem,
}));

// Mock the API client
vi.mock('@api/client', () => ({
  deleteNote: vi.fn(),
  restoreFromTrash: vi.fn(),
}));

// Mock the selectedNote store
vi.mock('@stores/selectedNote.svelte', () => ({
  isSelected: vi.fn(),
  clearSelection: vi.fn(),
  setSelectedPath: vi.fn(),
}));

import { deleteNode } from '@stores/fileTree.svelte';
import { restoreItem } from '@stores/trash.svelte';
import {
  getToast,
  showToast,
  dismissToast,
  handleUndo,
  resetStore,
} from '@stores/toast.svelte';

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.clearAllTimers();
  vi.useFakeTimers();
});

describe('Toast component integration', () => {
  describe('delete-then-undo flow', () => {
    it('shows undo toast after delete and restores on undo', async () => {
      // Simulate: deleteNode returns a trash ID
      const trashId = 'trash-abc-123';
      mockDeleteNode.mockResolvedValue(trashId);
      mockRestoreItem.mockResolvedValue('notes/test.md');

      // Simulate what FileTreeNode.handleDelete does
      const itemName = 'test';
      const result = await deleteNode('notes/test.md');
      if (result) {
        showToast(`${itemName} deleted.`, async () => {
          await restoreItem(result);
        });
      }

      // Toast should be shown with undo button
      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast!.message).toBe('test deleted.');
      expect(toast!.onUndo).toBeDefined();

      // Click undo
      await handleUndo();

      // Restore should have been called
      expect(mockRestoreItem).toHaveBeenCalledWith(trashId);

      // Toast should be dismissed after successful undo
      expect(getToast()).toBeNull();
    });

    it('shows toast without undo when deleteNode returns null', async () => {
      // Simulate: deleteNode fails and returns null
      mockDeleteNode.mockResolvedValue(null);

      const itemName = 'failed-note';
      const result = await deleteNode('notes/failed-note.md');
      if (result) {
        showToast(`${itemName} deleted.`, async () => {
          await restoreItem(result);
        });
      }

      // No toast should be shown (delete failed)
      expect(getToast()).toBeNull();
    });

    it('shows folder name in toast for folder deletion', async () => {
      const trashId = 'trash-folder-1';
      mockDeleteNode.mockResolvedValue(trashId);

      const itemName = 'My Folder';
      const result = await deleteNode('My Folder');
      if (result) {
        showToast(`${itemName} deleted.`, async () => {
          await restoreItem(result);
        });
      }

      const toast = getToast();
      expect(toast!.message).toBe('My Folder deleted.');
    });

    it('auto-dismisses toast after 5 seconds', () => {
      showToast('Item deleted.', async () => {});
      expect(getToast()).not.toBeNull();

      vi.advanceTimersByTime(4999);
      expect(getToast()).not.toBeNull();

      vi.advanceTimersByTime(1);
      expect(getToast()).toBeNull();
    });

    it('new delete replaces previous toast', async () => {
      // First delete
      mockDeleteNode.mockResolvedValue('trash-1');
      const result1 = await deleteNode('notes/first.md');
      if (result1) {
        showToast('first deleted.', async () => {
          await restoreItem(result1);
        });
      }

      // Second delete before first toast expires
      mockDeleteNode.mockResolvedValue('trash-2');
      const result2 = await deleteNode('notes/second.md');
      if (result2) {
        showToast('second deleted.', async () => {
          await restoreItem(result2);
        });
      }

      // Only second toast should be visible
      const toast = getToast();
      expect(toast!.message).toBe('second deleted.');
    });
  });

  describe('undo error handling', () => {
    it('shows error in toast when restore fails', async () => {
      mockRestoreItem.mockRejectedValue(new Error('Restore failed'));

      showToast('Note deleted.', async () => {
        await restoreItem('trash-1');
      });

      await handleUndo();

      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast!.undoError).toBe('Restore failed');
      expect(toast!.undoInProgress).toBe(false);
    });

    it('can retry undo after error', async () => {
      // First attempt fails, second succeeds
      mockRestoreItem
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce('notes/test.md');

      showToast('Note deleted.', async () => {
        await restoreItem('trash-1');
      });

      // First undo attempt fails
      await handleUndo();
      expect(getToast()!.undoError).toBe('Network error');

      // Second undo attempt succeeds
      const result = await handleUndo();
      expect(result).toBe(true);
      expect(getToast()).toBeNull();
    });
  });

  describe('manual dismiss', () => {
    it('dismisses toast immediately on user action', () => {
      showToast('Note deleted.', async () => {});
      expect(getToast()).not.toBeNull();

      dismissToast();
      expect(getToast()).toBeNull();
    });

    it('dismissed toast cannot be undone', async () => {
      const undo = vi.fn().mockResolvedValue(undefined);
      showToast('Note deleted.', undo);
      dismissToast();

      const result = await handleUndo();
      expect(result).toBe(false);
      expect(undo).not.toHaveBeenCalled();
    });
  });
});
