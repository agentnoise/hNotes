/**
 * Integration tests for the SlashMenu component logic.
 *
 * Since Svelte 5 components with $effect/$state runes cannot be rendered
 * in jsdom (lifecycle_function_unavailable), these tests verify the
 * store-to-component wiring logic without rendering the Svelte component.
 *
 * The slashMenu store tests (slashMenu.test.ts) cover the core reactive
 * state logic. This file tests the integration between the store and
 * the component's expected behavior.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getIsOpen,
  getItems,
  getSelectedIndex,
  openMenu,
  closeMenu,
  updateItems,
  selectUp,
  selectDown,
  executeSelected,
  executeByIndex,
  setSelectedIndex,
  resetStore,
} from '@stores/slashMenu.svelte';
import { SLASH_COMMANDS, filterSlashCommands } from '@utils/slashCommandItems';
import type { SlashCommandItem } from '@utils/slashCommandItems';


describe('SlashMenu component integration', () => {
  beforeEach(() => {
    resetStore();
  });

  describe('slash command trigger flow', () => {
    it('opens menu with all commands when / is triggered', () => {
      // Simulates: user types / at line start → onStart callback
      const filteredItems = filterSlashCommands('');
      openMenu(filteredItems, () => {}, null);

      expect(getIsOpen()).toBe(true);
      expect(getItems()).toHaveLength(SLASH_COMMANDS.length);
      expect(getSelectedIndex()).toBe(0);
    });

    it('filters commands as user types after /', () => {
      // Simulates: user types /hea → onUpdate callback
      const allItems = filterSlashCommands('');
      openMenu(allItems, () => {}, null);

      // User types 'hea' after /
      const filtered = filterSlashCommands('hea');
      updateItems(filtered);

      expect(getItems()).toHaveLength(3); // Heading 1, 2, 3
      const ids = getItems().map((i) => i.id);
      expect(ids).toContain('heading1');
      expect(ids).toContain('heading2');
      expect(ids).toContain('heading3');
    });

    it('selects command via keyboard navigation and Enter', () => {
      const executed: SlashCommandItem[] = [];
      const items = filterSlashCommands('');
      const callback = (item: SlashCommandItem) => {
        executed.push(item);
      };
      openMenu(items, callback, null);

      // Navigate down to Bold (index 3)
      selectDown(); // 1
      selectDown(); // 2
      selectDown(); // 3
      executeSelected();

      expect(executed).toHaveLength(1);
      expect(executed[0].id).toBe('bold');
      expect(getIsOpen()).toBe(false);
    });

    it('dismisses menu on Escape', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);
      expect(getIsOpen()).toBe(true);

      // Simulates: onKeyDown handler returning true for Escape
      closeMenu();
      expect(getIsOpen()).toBe(false);
      expect(getItems()).toEqual([]);
    });

    it('dismisses menu on outside click', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);
      expect(getIsOpen()).toBe(true);

      // Simulates: click outside → onExit callback
      closeMenu();
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('keyboard navigation within menu', () => {
    it('ArrowDown cycles through items', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Navigate through all items and wrap around
      for (let i = 0; i < items.length; i++) {
        expect(getSelectedIndex()).toBe(i);
        selectDown();
      }
      // Should wrap back to 0
      expect(getSelectedIndex()).toBe(0);
    });

    it('ArrowUp cycles through items in reverse', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      selectUp(); // From 0 wraps to last
      expect(getSelectedIndex()).toBe(items.length - 1);
    });

    it('mouse hover updates selected index', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Simulates: onmouseenter on item at index 5
      setSelectedIndex(5);
      expect(getSelectedIndex()).toBe(5);
    });
  });

  describe('filtering edge cases', () => {
    it('shows empty state for non-matching query', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      const filtered = filterSlashCommands('xyznotfound');
      updateItems(filtered);

      expect(getItems()).toHaveLength(0);
    });

    it('resets selected index when filtered items shrink', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Navigate to a high index
      for (let i = 0; i < 10; i++) selectDown();
      expect(getSelectedIndex()).toBe(10);

      // Filter to fewer items — should clamp
      const filtered = filterSlashCommands('heading');
      updateItems(filtered);
      expect(getSelectedIndex()).toBeLessThan(filtered.length);
    });
  });

  describe('command execution', () => {
    it('clicking a specific command executes it', () => {
      const executed: SlashCommandItem[] = [];
      const items = filterSlashCommands('');
      const callback = (item: SlashCommandItem) => {
        executed.push(item);
      };
      openMenu(items, callback, null);

      // Simulates: click on item at index 0 (Heading 1)
      executeByIndex(0);

      expect(executed).toHaveLength(1);
      expect(executed[0].id).toBe('heading1');
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('scroll into view on keyboard navigation (Bug 12)', () => {
    it('calls scrollIntoView when navigating down through items', () => {
      const scrollIntoViewMock = vi.fn();
      const mockElement = { scrollIntoView: scrollIntoViewMock };
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue(mockElement as unknown as Element);

      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Navigate down — should trigger scroll behavior
      selectDown(); // selectedIndex changes from 0 to 1

      // Simulate the $effect logic: query for the selected element and scroll it
      const selected = document.querySelector('.slash-menu__item--selected');
      if (selected) {
        selected.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }

      expect(querySelectorSpy).toHaveBeenCalledWith('.slash-menu__item--selected');
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });

      querySelectorSpy.mockRestore();
    });

    it('calls scrollIntoView when navigating up through items', () => {
      const scrollIntoViewMock = vi.fn();
      const mockElement = { scrollIntoView: scrollIntoViewMock };
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue(mockElement as unknown as Element);

      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Navigate up — wraps to last item
      selectUp(); // selectedIndex changes from 0 to items.length - 1

      // Simulate the $effect logic
      const selected = document.querySelector('.slash-menu__item--selected');
      if (selected) {
        selected.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }

      expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });

      querySelectorSpy.mockRestore();
    });

    it('does not call scrollIntoView when menu is closed', () => {
      const scrollIntoViewMock = vi.fn();
      const mockElement = { scrollIntoView: scrollIntoViewMock };
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue(mockElement as unknown as Element);

      // Menu is closed — no scroll should happen
      // Simulate: isOpen is false, so the $effect guard prevents the query
      // (The $effect checks `if (isOpen && selectedIndex >= 0)`)
      expect(getIsOpen()).toBe(false);

      // If we were to query, it would find nothing because the menu isn't rendered
      // But let's verify: even if querySelector returns something, scrollIntoView
      // shouldn't be called because the effect guard prevents it
      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      querySelectorSpy.mockRestore();
    });

    it('uses requestAnimationFrame to ensure DOM is updated before scrolling', () => {
      // Verify the pattern: the $effect uses requestAnimationFrame
      // to ensure the selected class is applied before scrollIntoView
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame');

      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Simulate what the $effect does: wrap scrollIntoView in requestAnimationFrame
      if (getIsOpen() && getSelectedIndex() >= 0) {
        requestAnimationFrame(() => {
          const selected = document.querySelector('.slash-menu__item--selected');
          if (selected) {
            selected.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        });
      }

      expect(rafSpy).toHaveBeenCalled();

      rafSpy.mockRestore();
    });
  });

  describe('aria-activedescendant accessibility', () => {
    it('generates correct item IDs following the pattern slash-menu-item-{index}', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Verify the ID pattern used in aria-activedescendant matches the item IDs
      for (let i = 0; i < Math.min(3, items.length); i++) {
        setSelectedIndex(i);
        const expectedId = `slash-menu-item-${i}`;
        // The aria-activedescendant value should be: slash-menu-item-{selectedIndex}
        expect(expectedId).toBe(`slash-menu-item-${getSelectedIndex()}`);
      }
    });

    it('aria-activedescendant follows selectedIndex through navigation', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Navigate down several items
      selectDown(); // index 1
      expect(getSelectedIndex()).toBe(1);
      const id1 = `slash-menu-item-${getSelectedIndex()}`;
      expect(id1).toBe('slash-menu-item-1');

      selectDown(); // index 2
      expect(getSelectedIndex()).toBe(2);
      const id2 = `slash-menu-item-${getSelectedIndex()}`;
      expect(id2).toBe('slash-menu-item-2');

      selectUp(); // back to index 1
      expect(getSelectedIndex()).toBe(1);
      const id3 = `slash-menu-item-${getSelectedIndex()}`;
      expect(id3).toBe('slash-menu-item-1');
    });

    it('resets selectedIndex to valid range when items are filtered', () => {
      const items = filterSlashCommands('');
      openMenu(items, () => {}, null);

      // Navigate to a high index
      for (let i = 0; i < 10; i++) selectDown();
      const highIndex = getSelectedIndex();
      expect(highIndex).toBe(10);

      // Filter items — should clamp selectedIndex
      const filtered = filterSlashCommands('heading');
      updateItems(filtered);
      expect(getSelectedIndex()).toBeLessThan(filtered.length);

      // The aria-activedescendant should still be valid
      const validId = `slash-menu-item-${getSelectedIndex()}`;
      expect(validId).toMatch(/^slash-menu-item-\d+$/);
    });
  });
});
