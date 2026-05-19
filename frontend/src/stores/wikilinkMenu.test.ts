/**
 * Unit tests for wikilinkMenu store.
 * Tests open/close, navigation, selection, and execution.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  getIsOpen,
  getItems,
  getSelectedIndex,
  getDecorationNode,
  openMenu,
  updateItems,
  updateCommand,
  closeMenu,
  selectUp,
  selectDown,
  executeSelected,
  executeByIndex,
  setSelectedIndex,
  resetStore,
} from '@stores/wikilinkMenu.svelte';
import type { WikilinkItem } from '@utils/wikilinkExtension';

describe('wikilinkMenu store', () => {
  beforeEach(() => {
    resetStore();
  });

  describe('initial state', () => {
    it('is closed initially', () => {
      expect(getIsOpen()).toBe(false);
    });

    it('has empty items', () => {
      expect(getItems()).toEqual([]);
    });

    it('has selected index 0', () => {
      expect(getSelectedIndex()).toBe(0);
    });

    it('has null decoration node', () => {
      expect(getDecorationNode()).toBeNull();
    });
  });

  describe('openMenu', () => {
    it('opens the menu with items', () => {
      const items: WikilinkItem[] = [
        { name: 'Note A', path: 'Note A.md', kind: 'note' },
        { name: 'Note B', path: 'Note B.md', kind: 'note' },
      ];
      const callback = () => {};
      openMenu(items, callback, null);
      expect(getIsOpen()).toBe(true);
      expect(getItems()).toEqual(items);
      expect(getSelectedIndex()).toBe(0);
    });
  });

  describe('updateItems', () => {
    it('updates the items list', () => {
      const initialItems: WikilinkItem[] = [
        { name: 'A', path: 'A.md', kind: 'note' },
      ];
      openMenu(initialItems, () => {}, null);
      const newItems: WikilinkItem[] = [
        { name: 'B', path: 'B.md', kind: 'note' },
        { name: 'C', path: 'C.md', kind: 'note' },
      ];
      updateItems(newItems);
      expect(getItems()).toEqual(newItems);
    });

    it('resets selected index if it exceeds list length', () => {
      const initialItems: WikilinkItem[] = [
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
      ];
      openMenu(initialItems, () => {}, null);
      setSelectedIndex(1);
      updateItems([{ name: 'C', path: 'C.md', kind: 'note' }]);
      expect(getSelectedIndex()).toBe(0);
    });
  });

  describe('closeMenu', () => {
    it('closes the menu and clears state', () => {
      openMenu([{ name: 'A', path: 'A.md', kind: 'note' }], () => {}, null);
      closeMenu();
      expect(getIsOpen()).toBe(false);
      expect(getItems()).toEqual([]);
      expect(getSelectedIndex()).toBe(0);
    });
  });

  describe('selectUp / selectDown', () => {
    const items: WikilinkItem[] = [
      { name: 'A', path: 'A.md', kind: 'note' },
      { name: 'B', path: 'B.md', kind: 'note' },
      { name: 'C', path: 'C.md', kind: 'note' },
    ];

    beforeEach(() => {
      openMenu(items, () => {}, null);
    });

    it('selectDown increments the index', () => {
      selectDown();
      expect(getSelectedIndex()).toBe(1);
    });

    it('selectDown wraps to top', () => {
      setSelectedIndex(2);
      selectDown();
      expect(getSelectedIndex()).toBe(0);
    });

    it('selectUp decrements the index', () => {
      setSelectedIndex(2);
      selectUp();
      expect(getSelectedIndex()).toBe(1);
    });

    it('selectUp wraps to bottom', () => {
      selectUp();
      expect(getSelectedIndex()).toBe(2);
    });

    it('does nothing with empty items', () => {
      closeMenu();
      selectDown();
      expect(getSelectedIndex()).toBe(0);
    });
  });

  describe('executeSelected / executeByIndex', () => {
    it('executeSelected calls callback with selected item and closes', () => {
      let executedItem: WikilinkItem | null = null;
      const items: WikilinkItem[] = [
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
      ];
      openMenu(items, (item) => { executedItem = item; }, null);
      setSelectedIndex(1);
      executeSelected();
      expect(executedItem).toEqual({ name: 'B', path: 'B.md', kind: 'note' });
      expect(getIsOpen()).toBe(false);
    });

    it('executeByIndex calls callback with item at index', () => {
      let executedItem: WikilinkItem | null = null;
      const items: WikilinkItem[] = [
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
      ];
      openMenu(items, (item) => { executedItem = item; }, null);
      executeByIndex(0);
      expect(executedItem).toEqual({ name: 'A', path: 'A.md', kind: 'note' });
      expect(getIsOpen()).toBe(false);
    });

    it('executeSelected does nothing with empty items', () => {
      let executed = false;
      openMenu([], () => { executed = true; }, null);
      executeSelected();
      expect(executed).toBe(false);
    });
  });

  describe('setSelectedIndex', () => {
    it('sets the selected index within bounds', () => {
      openMenu([
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
      ], () => {}, null);
      setSelectedIndex(1);
      expect(getSelectedIndex()).toBe(1);
    });

    it('ignores negative index', () => {
      openMenu([{ name: 'A', path: 'A.md', kind: 'note' }], () => {}, null);
      setSelectedIndex(-1);
      expect(getSelectedIndex()).toBe(0);
    });

    it('ignores out-of-bounds index', () => {
      openMenu([{ name: 'A', path: 'A.md', kind: 'note' }], () => {}, null);
      setSelectedIndex(5);
      expect(getSelectedIndex()).toBe(0);
    });
  });

  describe('resetStore', () => {
    it('resets all state to initial values', () => {
      openMenu([{ name: 'A', path: 'A.md', kind: 'note' }], () => {}, null);
      setSelectedIndex(0);
      resetStore();
      expect(getIsOpen()).toBe(false);
      expect(getItems()).toEqual([]);
      expect(getSelectedIndex()).toBe(0);
      expect(getDecorationNode()).toBeNull();
    });
  });

  describe('updateCommand', () => {
    it('updates the command callback without resetting selectedIndex or items', () => {
      const items: WikilinkItem[] = [
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
        { name: 'C', path: 'C.md', kind: 'note' },
      ];
      openMenu(items, () => {}, null);
      setSelectedIndex(1);
      expect(getSelectedIndex()).toBe(1);

      const newCallback = () => {};
      updateCommand(newCallback, null);

      // selectedIndex and items should be unchanged
      expect(getSelectedIndex()).toBe(1);
      expect(getItems()).toEqual(items);
    });

    it('updates the decoration node', () => {
      const node1 = document.createElement('span');
      openMenu([{ name: 'A', path: 'A.md', kind: 'note' }], () => {}, node1);
      expect(getDecorationNode()).toBe(node1);

      const node2 = document.createElement('div');
      updateCommand(() => {}, node2);
      expect(getDecorationNode()).toBe(node2);
    });

    it('uses the updated callback for executeSelected', () => {
      const executed: WikilinkItem[] = [];
      const items: WikilinkItem[] = [
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
      ];

      // Open with no-op callback
      openMenu(items, () => {}, null);

      // Update to recording callback
      const recordingCallback = (item: WikilinkItem) => { executed.push(item); };
      updateCommand(recordingCallback, null);

      setSelectedIndex(1);
      executeSelected();

      expect(executed).toHaveLength(1);
      expect(executed[0].name).toBe('B');
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('document-level capture-phase keydown handler simulation (Bug 12 fix)', () => {
    /**
     * These tests simulate the document-level capture-phase keydown handler
     * pattern used in NoteEditor.svelte for the wikilink menu.
     * The handler gates on getIsOpen() and calls store actions directly,
     * bypassing ProseMirror's keymap that would otherwise consume Arrow/Enter events.
     */

    it('simulates ArrowDown key: calls selectDown when menu is open', () => {
      const items: WikilinkItem[] = [
        { name: 'Note A', path: 'Note A.md', kind: 'note' },
        { name: 'Note B', path: 'Note B.md', kind: 'note' },
        { name: 'Note C', path: 'Note C.md', kind: 'note' },
      ];
      openMenu(items, () => {}, null);

      expect(getIsOpen()).toBe(true);
      selectDown();
      expect(getSelectedIndex()).toBe(1);
      selectDown();
      expect(getSelectedIndex()).toBe(2);
    });

    it('simulates ArrowUp key: calls selectUp when menu is open', () => {
      const items: WikilinkItem[] = [
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
      ];
      openMenu(items, () => {}, null);

      selectDown(); // index 1
      selectUp();
      expect(getSelectedIndex()).toBe(0);
    });

    it('simulates Enter key: calls executeSelected when menu is open', () => {
      const executed: WikilinkItem[] = [];
      const items: WikilinkItem[] = [
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
      ];
      openMenu(items, (item) => { executed.push(item); }, null);

      selectDown(); // select item at index 1
      executeSelected();
      expect(executed).toHaveLength(1);
      expect(executed[0].name).toBe('B');
      expect(getIsOpen()).toBe(false);
    });

    it('simulates Escape key: calls closeMenu when menu is open', () => {
      const items: WikilinkItem[] = [{ name: 'A', path: 'A.md', kind: 'note' }];
      openMenu(items, () => {}, null);
      expect(getIsOpen()).toBe(true);

      closeMenu();
      expect(getIsOpen()).toBe(false);
    });

    it('does not navigate when menu is closed (getIsOpen gate)', () => {
      expect(getIsOpen()).toBe(false);

      // Store actions are no-ops when menu is closed
      selectDown();
      selectUp();
      expect(getSelectedIndex()).toBe(0);

      executeSelected();
      expect(getIsOpen()).toBe(false);
    });

    it('full keyboard flow: open, navigate, execute', () => {
      const executed: WikilinkItem[] = [];
      const items: WikilinkItem[] = [
        { name: 'Note A', path: 'Note A.md', kind: 'note' },
        { name: 'Note B', path: 'Note B.md', kind: 'note' },
        { name: 'Note C', path: 'Note C.md', kind: 'note' },
      ];
      openMenu(items, (item) => { executed.push(item); }, null);

      // Simulate: ArrowDown x2, then Enter
      selectDown(); // index 1 (Note B)
      selectDown(); // index 2 (Note C)
      executeSelected();

      expect(executed).toHaveLength(1);
      expect(executed[0].name).toBe('Note C');
      expect(getIsOpen()).toBe(false);
    });
  });
});
