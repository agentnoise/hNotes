/**
 * Unit tests for createItemModal store.
 * Tests open/close, afterCreate callback, and reset behavior.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getIsOpen,
  getType,
  getParentPath,
  openCreateItemModal,
  closeCreateItemModal,
  resetStore,
} from '@stores/createItemModal.svelte';

vi.mock('@stores/fileTree.svelte', () => ({
  createNewNote: vi.fn().mockResolvedValue('test/Note.md'),
  createNewFolder: vi.fn().mockResolvedValue('test/Folder'),
  refreshTree: vi.fn().mockResolvedValue(undefined),
  findNodeByPath: vi.fn().mockReturnValue(null),
  getCurrentRootPath: () => '/ws',
}));

vi.mock('@stores/selectedNote.svelte', () => ({
  setSelectedPath: vi.fn(),
}));

vi.mock('@stores/templates.svelte', () => ({
  instantiateTemplate: vi.fn().mockResolvedValue(null),
  fetchTemplates: vi.fn().mockResolvedValue(undefined),
  getNoteTemplates: vi.fn().mockReturnValue([]),
  getFolderTemplates: vi.fn().mockReturnValue([]),
}));

describe('createItemModal store', () => {
  beforeEach(() => {
    resetStore();
  });

  describe('initial state', () => {
    it('is closed initially', () => {
      expect(getIsOpen()).toBe(false);
    });

    it('has type note initially', () => {
      expect(getType()).toBe('note');
    });

    it('has null parentPath initially', () => {
      expect(getParentPath()).toBeNull();
    });
  });

  describe('openCreateItemModal', () => {
    it('opens the modal with correct type and parent', () => {
      openCreateItemModal('folder', 'some/path');
      expect(getIsOpen()).toBe(true);
      expect(getType()).toBe('folder');
      expect(getParentPath()).toBe('some/path');
    });

    it('opens with null parent for root', () => {
      openCreateItemModal('note', null);
      expect(getIsOpen()).toBe(true);
      expect(getParentPath()).toBeNull();
    });
  });

  describe('closeCreateItemModal', () => {
    it('closes the modal and clears callback', () => {
      const cb = vi.fn();
      openCreateItemModal('note', null, cb);
      expect(getIsOpen()).toBe(true);
      closeCreateItemModal();
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('resetStore', () => {
    it('resets all state to initial values', () => {
      openCreateItemModal('folder', 'test');
      resetStore();
      expect(getIsOpen()).toBe(false);
      expect(getType()).toBe('note');
      expect(getParentPath()).toBeNull();
    });
  });

  describe('afterCreate callback', () => {
    it('openCreateItemModal accepts optional callback without error', () => {
      const cb = vi.fn();
      openCreateItemModal('note', null, cb);
      expect(getIsOpen()).toBe(true);
    });

    it('openCreateItemModal works without callback', () => {
      openCreateItemModal('note', null);
      expect(getIsOpen()).toBe(true);
    });
  });
});