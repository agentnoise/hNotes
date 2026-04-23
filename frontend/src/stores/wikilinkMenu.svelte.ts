/**
 * WikilinkMenu store — reactive bridge between the TipTap wikilink extension
 * and the WikilinkMenu Svelte component.
 *
 * The extension's render callbacks write to this store, and the WikilinkMenu
 * component reads from it to render the floating note name list.
 */

import type { WikilinkItem } from '@utils/wikilinkExtension';

/** State of the wikilink menu */
let isOpen = $state(false);

/** Filtered wikilink items to display */
let items = $state<WikilinkItem[]>([]);

/** Index of the currently selected item (for keyboard navigation) */
let selectedIndex = $state(0);

/** Callback to execute when a note is selected */
let commandCallback = $state<((item: WikilinkItem) => void) | null>(null);

/** The decoration node element (for positioning the menu) */
let decorationNode = $state<Element | null>(null);

/**
 * Get whether the wikilink menu is currently open.
 */
export function getIsOpen(): boolean {
  return isOpen;
}

/**
 * Get the current filtered items.
 */
export function getItems(): WikilinkItem[] {
  return items;
}

/**
 * Get the currently selected index.
 */
export function getSelectedIndex(): number {
  return selectedIndex;
}

/**
 * Get the decoration node element.
 */
export function getDecorationNode(): Element | null {
  return decorationNode;
}

/**
 * Open the wikilink menu with given items and command callback.
 */
export function openMenu(
  newItems: WikilinkItem[],
  callback: (item: WikilinkItem) => void,
  node: Element | null,
): void {
  isOpen = true;
  items = newItems;
  selectedIndex = 0;
  commandCallback = callback;
  decorationNode = node;
}

/**
 * Update the items list (e.g., when the user types to filter).
 */
export function updateItems(newItems: WikilinkItem[]): void {
  items = newItems;
  // Reset selection if it exceeds the new list length
  if (selectedIndex >= newItems.length) {
    selectedIndex = Math.max(0, newItems.length - 1);
  }
}

/**
 * Close the wikilink menu and clear state.
 */
export function closeMenu(): void {
  isOpen = false;
  items = [];
  selectedIndex = 0;
  commandCallback = null;
  decorationNode = null;
}

/**
 * Navigate selection up (decrement index, wrap to bottom).
 */
export function selectUp(): void {
  if (items.length === 0) return;
  selectedIndex = (selectedIndex - 1 + items.length) % items.length;
}

/**
 * Navigate selection down (increment index, wrap to top).
 */
export function selectDown(): void {
  if (items.length === 0) return;
  selectedIndex = (selectedIndex + 1) % items.length;
}

/**
 * Execute the currently selected item.
 */
export function executeSelected(): void {
  if (!commandCallback || items.length === 0) return;
  const item = items[selectedIndex];
  if (item) {
    commandCallback(item);
  }
  closeMenu();
}

/**
 * Execute a specific item by index.
 */
export function executeByIndex(index: number): void {
  if (!commandCallback || index < 0 || index >= items.length) return;
  const item = items[index];
  if (item) {
    commandCallback(item);
  }
  closeMenu();
}

/**
 * Set the selected index (for mouse hover).
 */
export function setSelectedIndex(index: number): void {
  if (index >= 0 && index < items.length) {
    selectedIndex = index;
  }
}

/**
 * Reset the store to initial state (for testing).
 */
export function resetStore(): void {
  isOpen = false;
  items = [];
  selectedIndex = 0;
  commandCallback = null;
  decorationNode = null;
}
