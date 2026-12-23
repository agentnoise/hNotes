import { describe, it, expect, beforeEach } from 'vitest';

import {
  getIsOpen,
  openAttributesModal,
  getTargetPath,
  closeAttributesModal,
  resetStore,
} from './attributesModal.svelte';

describe('attributesModal store', () => {
  beforeEach(() => {
    resetStore();
  });

  describe('initial state', () => {
    it('starts with modal closed', () => {
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('openAttributesModal', () => {
    it('opens the attributes modal', () => {
      openAttributesModal();
      expect(getIsOpen()).toBe(true);
    });

    it('stays open if already open', () => {
      openAttributesModal();
      openAttributesModal();
      expect(getIsOpen()).toBe(true);
    });
  });

  it('remembers the note it was opened for until it closes', () => {
    openAttributesModal('Ideas/Kiln.md');
    expect(getTargetPath()).toBe('Ideas/Kiln.md');
    closeAttributesModal();
    openAttributesModal();
    expect(getTargetPath()).toBeNull();
  });

  describe('closeAttributesModal', () => {
    it('closes the attributes modal', () => {
      openAttributesModal();
      closeAttributesModal();
      expect(getIsOpen()).toBe(false);
    });

    it('stays closed if already closed', () => {
      closeAttributesModal();
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('resetStore', () => {
    it('resets open state to closed', () => {
      openAttributesModal();
      expect(getIsOpen()).toBe(true);
      resetStore();
      expect(getIsOpen()).toBe(false);
    });
  });
});