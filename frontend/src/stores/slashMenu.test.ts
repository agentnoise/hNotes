/**
 * Unit tests for the slashMenu Svelte store.
 * Tests the reactive state bridge between the TipTap slash command
 * extension and the SlashMenu component.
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
} from '@stores/slashMenu.svelte';
import type { SlashCommandItem } from '@utils/slashCommandItems';

/** Create a minimal SlashCommandItem for testing */
function makeItem(id: string, label: string): SlashCommandItem {
  return {
    id,
    label,
    description: `Description for ${label}`,
    icon: 'X',
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    action: () => {},
  };
}

describe('slashMenu store', () => {
  beforeEach(() => {
    resetStore();
  });

  describe('initial state', () => {
    it('starts closed', () => {
      expect(getIsOpen()).toBe(false);
    });

    it('starts with empty items', () => {
      expect(getItems()).toEqual([]);
    });

    it('starts with selectedIndex 0', () => {
      expect(getSelectedIndex()).toBe(0);
    });

    it('starts with no decoration node', () => {
      expect(getDecorationNode()).toBeNull();
    });
  });

  describe('openMenu', () => {
    it('opens the menu with items', () => {
      const items = [makeItem('a', 'Item A'), makeItem('b', 'Item B')];
      const callback = () => {};
      openMenu(items, callback, null);
      expect(getIsOpen()).toBe(true);
      expect(getItems()).toEqual(items);
      expect(getSelectedIndex()).toBe(0);
    });

    it('resets selectedIndex to 0 when opening', () => {
      // Open with items, navigate down, then reopen
      const items = [makeItem('a', 'A'), makeItem('b', 'B'), makeItem('c', 'C')];
      const callback = () => {};
      openMenu(items, callback, null);
      selectDown();
      expect(getSelectedIndex()).toBe(1);
      // Reopen resets to 0
      openMenu(items, callback, null);
      expect(getSelectedIndex()).toBe(0);
    });

    it('stores the decoration node', () => {
      const mockNode = document.createElement('span');
      const items = [makeItem('a', 'A')];
      openMenu(items, () => {}, mockNode);
      expect(getDecorationNode()).toBe(mockNode);
    });
  });

  describe('updateItems', () => {
    it('updates the items list', () => {
      const items1 = [makeItem('a', 'A'), makeItem('b', 'B')];
      const items2 = [makeItem('c', 'C')];
      openMenu(items1, () => {}, null);
      updateItems(items2);
      expect(getItems()).toEqual(items2);
    });

    it('clamps selectedIndex if it exceeds new items length', () => {
      const items1 = [makeItem('a', 'A'), makeItem('b', 'B'), makeItem('c', 'C')];
      openMenu(items1, () => {}, null);
      selectDown();
      selectDown(); // selectedIndex = 2
      expect(getSelectedIndex()).toBe(2);
      // Update to fewer items — should clamp
      const items2 = [makeItem('x', 'X')];
      updateItems(items2);
      expect(getSelectedIndex()).toBe(0);
    });
  });

  describe('closeMenu', () => {
    it('closes the menu', () => {
      openMenu([makeItem('a', 'A')], () => {}, null);
      expect(getIsOpen()).toBe(true);
      closeMenu();
      expect(getIsOpen()).toBe(false);
    });

    it('clears all state', () => {
      openMenu([makeItem('a', 'A')], () => {}, document.createElement('span'));
      closeMenu();
      expect(getItems()).toEqual([]);
      expect(getSelectedIndex()).toBe(0);
      expect(getDecorationNode()).toBeNull();
    });
  });

  describe('keyboard navigation', () => {
    const items = [makeItem('a', 'A'), makeItem('b', 'B'), makeItem('c', 'C')];

    beforeEach(() => {
      openMenu(items, () => {}, null);
    });

    it('selectDown increments the selected index', () => {
      expect(getSelectedIndex()).toBe(0);
      selectDown();
      expect(getSelectedIndex()).toBe(1);
      selectDown();
      expect(getSelectedIndex()).toBe(2);
    });

    it('selectDown wraps to top when at bottom', () => {
      selectDown();
      selectDown(); // index = 2
      selectDown(); // wraps to 0
      expect(getSelectedIndex()).toBe(0);
    });

    it('selectUp decrements the selected index', () => {
      selectDown(); // index = 1
      selectUp(); // index = 0
      expect(getSelectedIndex()).toBe(0);
    });

    it('selectUp wraps to bottom when at top', () => {
      selectUp(); // wraps from 0 to 2
      expect(getSelectedIndex()).toBe(2);
    });

    it('selectUp/Down does nothing when items is empty', () => {
      closeMenu();
      // Items is empty after close, but let's explicitly test
      updateItems([]);
      selectUp();
      expect(getSelectedIndex()).toBe(0);
      selectDown();
      expect(getSelectedIndex()).toBe(0);
    });
  });

  describe('executeSelected', () => {
    it('executes the callback with the selected item and closes menu', () => {
      const executed: SlashCommandItem[] = [];
      const items = [makeItem('a', 'A'), makeItem('b', 'B')];
      const callback = (item: SlashCommandItem) => {
        executed.push(item);
      };
      openMenu(items, callback, null);
      selectDown(); // select item at index 1
      executeSelected();
      expect(executed).toHaveLength(1);
      expect(executed[0].id).toBe('b');
      expect(getIsOpen()).toBe(false);
    });

    it('does nothing when menu is closed', () => {
      const executed: SlashCommandItem[] = [];
      // Menu is closed (initial state)
      executeSelected();
      expect(executed).toHaveLength(0);
    });
  });

  describe('executeByIndex', () => {
    it('executes the callback with the item at the given index', () => {
      const executed: SlashCommandItem[] = [];
      const items = [makeItem('a', 'A'), makeItem('b', 'B'), makeItem('c', 'C')];
      const callback = (item: SlashCommandItem) => {
        executed.push(item);
      };
      openMenu(items, callback, null);
      executeByIndex(2);
      expect(executed).toHaveLength(1);
      expect(executed[0].id).toBe('c');
      expect(getIsOpen()).toBe(false);
    });

    it('does nothing for out-of-range index', () => {
      const executed: SlashCommandItem[] = [];
      const items = [makeItem('a', 'A')];
      const callback = (item: SlashCommandItem) => {
        executed.push(item);
      };
      openMenu(items, callback, null);
      executeByIndex(-1);
      expect(executed).toHaveLength(0);
      executeByIndex(5);
      expect(executed).toHaveLength(0);
    });
  });

  describe('updateCommand', () => {
    it('updates the command callback without resetting selectedIndex or items', () => {
      const items = [makeItem('a', 'A'), makeItem('b', 'B'), makeItem('c', 'C')];
      const callback1 = () => {};
      openMenu(items, callback1, null);
      selectDown(); // selectedIndex = 1
      expect(getSelectedIndex()).toBe(1);

      const callback2 = () => {};
      updateCommand(callback2, null);

      // selectedIndex and items should be unchanged
      expect(getSelectedIndex()).toBe(1);
      expect(getItems()).toEqual(items);
    });

    it('updates the decoration node', () => {
      const node1 = document.createElement('span');
      const items = [makeItem('a', 'A')];
      openMenu(items, () => {}, node1);
      expect(getDecorationNode()).toBe(node1);

      const node2 = document.createElement('div');
      updateCommand(() => {}, node2);
      expect(getDecorationNode()).toBe(node2);
    });

    it('uses the updated callback for executeSelected', () => {
      const executed: SlashCommandItem[] = [];
      const items = [makeItem('a', 'A'), makeItem('b', 'B')];

      // Open with initial callback that does nothing
      openMenu(items, () => {}, null);

      // Update to a callback that records items
      const recordingCallback = (item: SlashCommandItem) => {
        executed.push(item);
      };
      updateCommand(recordingCallback, null);

      selectDown(); // selectedIndex = 1
      executeSelected();

      expect(executed).toHaveLength(1);
      expect(executed[0].id).toBe('b');
      expect(getIsOpen()).toBe(false);
    });

    it('uses the updated callback for executeByIndex', () => {
      const executed: SlashCommandItem[] = [];
      const items = [makeItem('a', 'A'), makeItem('b', 'B')];

      // Open with initial callback that does nothing
      openMenu(items, () => {}, null);

      // Update to a callback that records items
      const recordingCallback = (item: SlashCommandItem) => {
        executed.push(item);
      };
      updateCommand(recordingCallback, null);

      executeByIndex(0);

      expect(executed).toHaveLength(1);
      expect(executed[0].id).toBe('a');
    });
  });

  describe('setSelectedIndex', () => {
    it('sets the selected index for mouse hover', () => {
      const items = [makeItem('a', 'A'), makeItem('b', 'B'), makeItem('c', 'C')];
      openMenu(items, () => {}, null);
      setSelectedIndex(2);
      expect(getSelectedIndex()).toBe(2);
    });

    it('ignores out-of-range indices', () => {
      const items = [makeItem('a', 'A'), makeItem('b', 'B')];
      openMenu(items, () => {}, null);
      setSelectedIndex(5);
      expect(getSelectedIndex()).toBe(0);
      setSelectedIndex(-1);
      expect(getSelectedIndex()).toBe(0);
    });
  });

  describe('resetStore', () => {
    it('resets all state to initial values', () => {
      openMenu([makeItem('a', 'A')], () => {}, document.createElement('span'));
      selectDown();
      resetStore();
      expect(getIsOpen()).toBe(false);
      expect(getItems()).toEqual([]);
      expect(getSelectedIndex()).toBe(0);
      expect(getDecorationNode()).toBeNull();
    });
  });

  describe('document-level capture-phase keydown handler simulation (Bug 12 fix)', () => {
    /**
     * These tests simulate the document-level capture-phase keydown handler
     * pattern used in NoteEditor.svelte for the slash command menu.
     * The handler gates on getIsOpen() and calls store actions directly,
     * bypassing ProseMirror's keymap that would otherwise consume Arrow/Enter events.
     */

    it('simulates ArrowDown key: calls selectDown when menu is open', () => {
      const executed: SlashCommandItem[] = [];
      const items = [makeItem('a', 'A'), makeItem('b', 'B'), makeItem('c', 'C')];
      openMenu(items, (item) => { executed.push(item); }, null);

      // Simulate: ArrowDown key event is handled by capture-phase listener
      // The listener checks getIsOpen() → true, then calls selectDown()
      expect(getIsOpen()).toBe(true);
      selectDown();
      expect(getSelectedIndex()).toBe(1);

      selectDown();
      expect(getSelectedIndex()).toBe(2);
    });

    it('simulates ArrowUp key: calls selectUp when menu is open', () => {
      const items = [makeItem('a', 'A'), makeItem('b', 'B')];
      openMenu(items, () => {}, null);

      selectDown(); // index 1
      selectUp();
      expect(getSelectedIndex()).toBe(0);
    });

    it('simulates Enter key: calls executeSelected when menu is open', () => {
      const executed: SlashCommandItem[] = [];
      const items = [makeItem('a', 'A'), makeItem('b', 'B')];
      openMenu(items, (item) => { executed.push(item); }, null);

      selectDown(); // select item at index 1
      executeSelected();
      expect(executed).toHaveLength(1);
      expect(executed[0].id).toBe('b');
      expect(getIsOpen()).toBe(false);
    });

    it('simulates Escape key: calls closeMenu when menu is open', () => {
      const items = [makeItem('a', 'A')];
      openMenu(items, () => {}, null);
      expect(getIsOpen()).toBe(true);

      closeMenu();
      expect(getIsOpen()).toBe(false);
    });

    it('does not navigate when menu is closed (getIsOpen gate)', () => {
      // Menu is closed by default
      expect(getIsOpen()).toBe(false);

      // Simulate: capture-phase listener checks getIsOpen() → false
      // and returns early without calling any store actions.
      // Verify no state change occurs if we (mistakenly) call store actions
      // on a closed menu — but the real guard is getIsOpen() check.
      selectDown(); // with no items, this is a no-op
      selectUp();   // with no items, this is a no-op
      expect(getSelectedIndex()).toBe(0);

      // executeSelected is also a no-op when commandCallback is null
      executeSelected();
      expect(getIsOpen()).toBe(false);
    });

    it('full keyboard flow: open, navigate, execute', () => {
      const executed: SlashCommandItem[] = [];
      const items = [makeItem('h1', 'Heading 1'), makeItem('h2', 'Heading 2'), makeItem('bold', 'Bold')];
      openMenu(items, (item) => { executed.push(item); }, null);

      // Simulate: ArrowDown x2, then Enter
      selectDown(); // index 1 (Heading 2)
      selectDown(); // index 2 (Bold)
      executeSelected();

      expect(executed).toHaveLength(1);
      expect(executed[0].id).toBe('bold');
      expect(getIsOpen()).toBe(false);
    });
  });
});
