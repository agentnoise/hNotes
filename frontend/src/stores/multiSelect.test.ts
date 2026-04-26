import { describe, it, expect, beforeEach } from 'vitest';
import {
  isMultiSelected,
  addToSelection,
  removeFromSelection,
  toggleInSelection,
  clearMultiSelection,
  getMultiSelectedPaths,
  getMultiSelectionCount,
  setLastClickedPath,
  getLastClickedPath,
  flattenTree,
  selectRange,
  selectAll,
  resetMultiSelect,
} from './multiSelect.svelte';
import type { FileNode } from '@app-types/index';

beforeEach(() => {
  resetMultiSelect();
});

describe('multiSelect store', () => {
  describe('initial state', () => {
    it('starts with nothing selected', () => {
      expect(getMultiSelectedPaths()).toEqual([]);
    });

    it('isMultiSelected returns false for any path', () => {
      expect(isMultiSelected('any/path.md')).toBe(false);
    });

    it('getMultiSelectionCount() is 0', () => {
      expect(getMultiSelectionCount()).toBe(0);
    });

    it('lastClickedPath is null', () => {
      expect(getLastClickedPath()).toBeNull();
    });
  });

  describe('addToSelection', () => {
    it('adds a path to the selection', () => {
      addToSelection('notes/a.md');
      expect(isMultiSelected('notes/a.md')).toBe(true);
      expect(getMultiSelectionCount()).toBe(1);
    });

    it('does not duplicate paths', () => {
      addToSelection('notes/a.md');
      addToSelection('notes/a.md');
      expect(getMultiSelectionCount()).toBe(1);
    });

    it('can add multiple paths', () => {
      addToSelection('notes/a.md');
      addToSelection('notes/b.md');
      addToSelection('notes/c.md');
      expect(getMultiSelectionCount()).toBe(3);
      expect(getMultiSelectedPaths()).toEqual(['notes/a.md', 'notes/b.md', 'notes/c.md']);
    });
  });

  describe('removeFromSelection', () => {
    it('removes a path from the selection', () => {
      addToSelection('notes/a.md');
      addToSelection('notes/b.md');
      removeFromSelection('notes/a.md');
      expect(isMultiSelected('notes/a.md')).toBe(false);
      expect(getMultiSelectionCount()).toBe(1);
    });

    it('does nothing for a path not in the selection', () => {
      addToSelection('notes/a.md');
      removeFromSelection('notes/other.md');
      expect(getMultiSelectionCount()).toBe(1);
    });
  });

  describe('toggleInSelection', () => {
    it('adds a path if not selected', () => {
      toggleInSelection('notes/a.md');
      expect(isMultiSelected('notes/a.md')).toBe(true);
    });

    it('removes a path if already selected', () => {
      addToSelection('notes/a.md');
      toggleInSelection('notes/a.md');
      expect(isMultiSelected('notes/a.md')).toBe(false);
    });
  });

  describe('clearMultiSelection', () => {
    it('clears all selections', () => {
      addToSelection('notes/a.md');
      addToSelection('notes/b.md');
      clearMultiSelection();
      expect(getMultiSelectionCount()).toBe(0);
      expect(getMultiSelectedPaths()).toEqual([]);
    });

    it('resets lastClickedPath', () => {
      setLastClickedPath('notes/a.md');
      clearMultiSelection();
      expect(getLastClickedPath()).toBeNull();
    });
  });

  describe('selectAll', () => {
    it('selects all given paths', () => {
      selectAll(['a.md', 'b.md', 'c.md']);
      expect(getMultiSelectionCount()).toBe(3);
      expect(isMultiSelected('a.md')).toBe(true);
      expect(isMultiSelected('b.md')).toBe(true);
      expect(isMultiSelected('c.md')).toBe(true);
    });
  });

  describe('lastClickedPath', () => {
    it('can be set and retrieved', () => {
      setLastClickedPath('notes/a.md');
      expect(getLastClickedPath()).toBe('notes/a.md');
    });

    it('can be set to null', () => {
      setLastClickedPath('notes/a.md');
      setLastClickedPath(null);
      expect(getLastClickedPath()).toBeNull();
    });
  });
});

describe('flattenTree', () => {
  const tree: FileNode[] = [
    {
      name: 'a.md',
      path: 'a.md',
      is_dir: false,
      children: null,
    },
    {
      name: 'projects',
      path: 'projects',
      is_dir: true,
      children: [
        {
          name: 'readme.md',
          path: 'projects/readme.md',
          is_dir: false,
          children: null,
        },
        {
          name: 'sub',
          path: 'projects/sub',
          is_dir: true,
          children: [
            {
              name: 'deep.md',
              path: 'projects/sub/deep.md',
              is_dir: false,
              children: null,
            },
          ],
        },
      ],
    },
  ];

  it('returns depth-first order of all visible paths', () => {
    const allExpanded = (_path: string) => true;
    const result = flattenTree(tree, allExpanded);
    expect(result).toEqual([
      'a.md',
      'projects',
      'projects/readme.md',
      'projects/sub',
      'projects/sub/deep.md',
    ]);
  });

  it('excludes children of collapsed folders', () => {
    const collapsedProjects = (path: string) => path !== 'projects';
    const result = flattenTree(tree, collapsedProjects);
    expect(result).toEqual(['a.md', 'projects']);
  });

  it('excludes deeply nested children when parent is collapsed', () => {
    const collapsedSub = (path: string) => path !== 'projects/sub' && path !== 'projects' ? true : path === 'projects';
    const result = flattenTree(tree, collapsedSub);
    expect(result).toEqual(['a.md', 'projects', 'projects/readme.md', 'projects/sub']);
  });

  it('returns empty array for empty tree', () => {
    expect(flattenTree([], () => true)).toEqual([]);
  });
});

describe('selectRange', () => {
  it('selects all items between from and to inclusive', () => {
    const flatPaths = ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'];
    selectRange(flatPaths, 'b.md', 'd.md');
    expect(getMultiSelectedPaths()).toEqual(['b.md', 'c.md', 'd.md']);
  });

  it('works in reverse order (to before from)', () => {
    const flatPaths = ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'];
    selectRange(flatPaths, 'd.md', 'b.md');
    expect(getMultiSelectedPaths()).toEqual(['b.md', 'c.md', 'd.md']);
  });

  it('selects a single item when from equals to', () => {
    const flatPaths = ['a.md', 'b.md', 'c.md'];
    selectRange(flatPaths, 'b.md', 'b.md');
    expect(getMultiSelectedPaths()).toEqual(['b.md']);
  });

  it('does nothing if from is not in flatPaths', () => {
    selectRange(['a.md', 'b.md'], 'z.md', 'a.md');
    expect(getMultiSelectionCount()).toBe(0);
  });

  it('does nothing if to is not in flatPaths', () => {
    selectRange(['a.md', 'b.md'], 'a.md', 'z.md');
    expect(getMultiSelectionCount()).toBe(0);
  });
});