/**
 * Generic floating menu store factory — creates reactive store state
 * and action functions for slash command and wikilink menus.
 *
 * Eliminates the structural duplication between slashMenu and wikilinkMenu
 * stores by parameterizing the item type.
 */

export interface FloatingMenuApi<T> {
  getIsOpen(): boolean;
  getItems(): T[];
  getSelectedIndex(): number;
  getDecorationNode(): Element | null;
  openMenu(items: T[], callback: (item: T) => void, node: Element | null): void;
  updateItems(items: T[]): void;
  updateCommand(callback: (item: T) => void, node: Element | null): void;
  closeMenu(): void;
  selectUp(): void;
  selectDown(): void;
  executeSelected(): void;
  executeByIndex(index: number): void;
  setSelectedIndex(index: number): void;
  resetStore(): void;
}

export function createFloatingMenuStore<T>(): FloatingMenuApi<T> {
  let isOpen = $state(false);
  let items = $state<T[]>([]);
  let selectedIndex = $state(0);
  let commandCallback = $state<((item: T) => void) | null>(null);
  let decorationNode = $state<Element | null>(null);

  return {
    getIsOpen(): boolean {
      return isOpen;
    },

    getItems(): T[] {
      return items;
    },

    getSelectedIndex(): number {
      return selectedIndex;
    },

    getDecorationNode(): Element | null {
      return decorationNode;
    },

    openMenu(newItems: T[], callback: (item: T) => void, node: Element | null): void {
      isOpen = true;
      items = newItems;
      selectedIndex = 0;
      commandCallback = callback;
      decorationNode = node;
    },

    updateItems(newItems: T[]): void {
      items = newItems;
      if (selectedIndex >= newItems.length) {
        selectedIndex = Math.max(0, newItems.length - 1);
      }
    },

    updateCommand(callback: (item: T) => void, node: Element | null): void {
      commandCallback = callback;
      decorationNode = node;
    },

    closeMenu(): void {
      isOpen = false;
      items = [];
      selectedIndex = 0;
      commandCallback = null;
      decorationNode = null;
    },

    selectUp(): void {
      if (items.length === 0) return;
      selectedIndex = (selectedIndex - 1 + items.length) % items.length;
    },

    selectDown(): void {
      if (items.length === 0) return;
      selectedIndex = (selectedIndex + 1) % items.length;
    },

    executeSelected(): void {
      if (!commandCallback || items.length === 0) return;
      const item = items[selectedIndex];
      if (item) {
        commandCallback(item);
      }
      isOpen = false;
      items = [];
      selectedIndex = 0;
      commandCallback = null;
      decorationNode = null;
    },

    executeByIndex(index: number): void {
      if (!commandCallback || index < 0 || index >= items.length) return;
      const item = items[index];
      if (item) {
        commandCallback(item);
      }
      isOpen = false;
      items = [];
      selectedIndex = 0;
      commandCallback = null;
      decorationNode = null;
    },

    setSelectedIndex(index: number): void {
      if (index >= 0 && index < items.length) {
        selectedIndex = index;
      }
    },

    resetStore(): void {
      isOpen = false;
      items = [];
      selectedIndex = 0;
      commandCallback = null;
      decorationNode = null;
    },
  };
}