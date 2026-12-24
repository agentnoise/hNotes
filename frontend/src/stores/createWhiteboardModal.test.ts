/**
 * Unit tests for createWhiteboardModal store.
 * Tests open/close, state, and reset behavior.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getIsOpen,
  getParentPath,
  openCreateWhiteboardModal,
  closeCreateWhiteboardModal,
  confirmCreateWhiteboard,
  resetStore,
} from '@stores/createWhiteboardModal.svelte';
import { openTab } from '@stores/tabs.svelte';

vi.mock('@stores/whiteboard.svelte', () => ({
  createWhiteboard: vi.fn().mockResolvedValue({ path: 'test/My Board.whiteboard' }),
}));

vi.mock('@stores/fileTree.svelte', () => ({
  refreshTree: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@stores/tabs.svelte', () => ({ openTab: vi.fn() }));

describe('createWhiteboardModal store', () => {
  beforeEach(() => {
    resetStore();
  });

  describe('initial state', () => {
    it('is closed initially', () => {
      expect(getIsOpen()).toBe(false);
    });

    it('has undefined parentPath initially', () => {
      expect(getParentPath()).toBeUndefined();
    });
  });

  describe('openCreateWhiteboardModal', () => {
    it('opens the modal with folder path', () => {
      openCreateWhiteboardModal('some/path');
      expect(getIsOpen()).toBe(true);
      expect(getParentPath()).toBe('some/path');
    });

    it('opens with undefined parent for root', () => {
      openCreateWhiteboardModal(undefined);
      expect(getIsOpen()).toBe(true);
      expect(getParentPath()).toBeUndefined();
    });

    it('opens with callback', () => {
      const cb = vi.fn();
      openCreateWhiteboardModal(undefined, cb);
      expect(getIsOpen()).toBe(true);
    });
  });

  describe('closeCreateWhiteboardModal', () => {
    it('closes the modal and clears state', () => {
      openCreateWhiteboardModal('folder');
      closeCreateWhiteboardModal();
      expect(getIsOpen()).toBe(false);
      expect(getParentPath()).toBeUndefined();
    });
  });

  it('opens the new whiteboard', async () => {
    openCreateWhiteboardModal('test');
    await confirmCreateWhiteboard('My Board');
    expect(openTab).toHaveBeenCalledWith('test/My Board.whiteboard');
  });

  describe('resetStore', () => {
    it('resets all state to initial values', () => {
      openCreateWhiteboardModal('folder');
      resetStore();
      expect(getIsOpen()).toBe(false);
      expect(getParentPath()).toBeUndefined();
    });
  });
});