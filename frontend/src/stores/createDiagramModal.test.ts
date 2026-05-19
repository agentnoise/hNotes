/**
 * Unit tests for createDiagramModal store.
 * Tests open/close, state, and reset behavior.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getIsOpen,
  getParentPath,
  openCreateDiagramModal,
  closeCreateDiagramModal,
  resetStore,
} from '@stores/createDiagramModal.svelte';

vi.mock('@stores/diagram.svelte', () => ({
  createDiagram: vi.fn().mockResolvedValue({ path: 'test/My Flow.diagram' }),
}));

vi.mock('@stores/fileTree.svelte', () => ({
  refreshTree: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@stores/router.svelte', () => ({
  navigateToDiagram: vi.fn(),
}));

describe('createDiagramModal store', () => {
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

  describe('openCreateDiagramModal', () => {
    it('opens the modal with folder path', () => {
      openCreateDiagramModal('some/path');
      expect(getIsOpen()).toBe(true);
      expect(getParentPath()).toBe('some/path');
    });

    it('opens with undefined parent for root', () => {
      openCreateDiagramModal(undefined);
      expect(getIsOpen()).toBe(true);
      expect(getParentPath()).toBeUndefined();
    });

    it('opens with callback', () => {
      const cb = vi.fn();
      openCreateDiagramModal(undefined, cb);
      expect(getIsOpen()).toBe(true);
    });
  });

  describe('closeCreateDiagramModal', () => {
    it('closes the modal and clears state', () => {
      openCreateDiagramModal('folder');
      closeCreateDiagramModal();
      expect(getIsOpen()).toBe(false);
      expect(getParentPath()).toBeUndefined();
    });
  });

  describe('resetStore', () => {
    it('resets all state to initial values', () => {
      openCreateDiagramModal('folder');
      resetStore();
      expect(getIsOpen()).toBe(false);
      expect(getParentPath()).toBeUndefined();
    });
  });
});