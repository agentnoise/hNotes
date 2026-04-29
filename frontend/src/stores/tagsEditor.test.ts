import { describe, it, expect, beforeEach } from 'vitest';

import {
  getIsOpen,
  openTagsEditor,
  closeTagsEditor,
  toggleTagsEditor,
  resetStore,
} from './tagsEditor.svelte';

describe('tagsEditor store', () => {
  beforeEach(() => {
    resetStore();
  });

  describe('initial state', () => {
    it('starts with editor closed', () => {
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('openTagsEditor', () => {
    it('opens the tags editor', () => {
      openTagsEditor();
      expect(getIsOpen()).toBe(true);
    });

    it('stays open if already open', () => {
      openTagsEditor();
      openTagsEditor();
      expect(getIsOpen()).toBe(true);
    });
  });

  describe('closeTagsEditor', () => {
    it('closes the tags editor', () => {
      openTagsEditor();
      closeTagsEditor();
      expect(getIsOpen()).toBe(false);
    });

    it('stays closed if already closed', () => {
      closeTagsEditor();
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('toggleTagsEditor', () => {
    it('toggles from closed to open', () => {
      toggleTagsEditor();
      expect(getIsOpen()).toBe(true);
    });

    it('toggles from open to closed', () => {
      openTagsEditor();
      toggleTagsEditor();
      expect(getIsOpen()).toBe(false);
    });

    it('toggles back and forth', () => {
      expect(getIsOpen()).toBe(false);
      toggleTagsEditor();
      expect(getIsOpen()).toBe(true);
      toggleTagsEditor();
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('resetStore', () => {
    it('resets open state to closed', () => {
      openTagsEditor();
      expect(getIsOpen()).toBe(true);
      resetStore();
      expect(getIsOpen()).toBe(false);
    });
  });
});