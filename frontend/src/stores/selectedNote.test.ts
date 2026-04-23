import { describe, it, expect, beforeEach } from 'vitest';
import {
  getSelectedPath,
  setSelectedPath,
  isSelected,
  clearSelection,
  resetStore,
} from './selectedNote.svelte';

beforeEach(() => {
  resetStore();
});

describe('selectedNote store', () => {
  describe('initial state', () => {
    it('starts with no selection', () => {
      expect(getSelectedPath()).toBeNull();
    });

    it('isSelected returns false for any path initially', () => {
      expect(isSelected('any/path.md')).toBe(false);
    });
  });

  describe('setSelectedPath', () => {
    it('sets the selected note path', () => {
      setSelectedPath('notes/hello.md');
      expect(getSelectedPath()).toBe('notes/hello.md');
    });

    it('isSelected returns true for the selected path', () => {
      setSelectedPath('notes/hello.md');
      expect(isSelected('notes/hello.md')).toBe(true);
    });

    it('isSelected returns false for other paths', () => {
      setSelectedPath('notes/hello.md');
      expect(isSelected('notes/other.md')).toBe(false);
    });

    it('can change the selection', () => {
      setSelectedPath('notes/hello.md');
      setSelectedPath('notes/goodbye.md');
      expect(getSelectedPath()).toBe('notes/goodbye.md');
      expect(isSelected('notes/hello.md')).toBe(false);
      expect(isSelected('notes/goodbye.md')).toBe(true);
    });

    it('can set to null', () => {
      setSelectedPath('notes/hello.md');
      setSelectedPath(null);
      expect(getSelectedPath()).toBeNull();
      expect(isSelected('notes/hello.md')).toBe(false);
    });
  });

  describe('clearSelection', () => {
    it('clears the current selection', () => {
      setSelectedPath('notes/hello.md');
      clearSelection();
      expect(getSelectedPath()).toBeNull();
    });

    it('is safe to call when nothing is selected', () => {
      clearSelection();
      expect(getSelectedPath()).toBeNull();
    });
  });

  describe('resetStore', () => {
    it('resets selection to null', () => {
      setSelectedPath('notes/hello.md');
      resetStore();
      expect(getSelectedPath()).toBeNull();
      expect(isSelected('notes/hello.md')).toBe(false);
    });
  });
});
