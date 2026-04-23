/**
 * SlashMenu store — reactive bridge between the TipTap slash command extension
 * and the SlashMenu Svelte component.
 *
 * The extension's render callbacks write to this store, and the SlashMenu
 * component reads from it to render the floating command list.
 */

import type { SlashCommandItem } from '@utils/slashCommandItems';

/** State of the slash command menu */
let isOpen = $state(false);

/** Filtered slash command items to display */
let items = $state<SlashCommandItem[]>([]);

/** Index of the currently selected item (for keyboard navigation) */
let selectedIndex = $state(0);

/** Callback to execute when a command is selected */
let commandCallback = $state<((item: SlashCommandItem) => void) | null>(null);

/** The decoration node element (for positioning the menu) */
let decorationNode = $state<Element | null>(null);

/**
 * Get whether the slash menu is currently open.
 */
export function getIsOpen(): boolean {
  return isOpen;
}

/**
 * Get the current filtered items.
 */
export function getItems(): SlashCommandItem[] {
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
 * Open the slash menu with given items and command callback.
 */
export function openMenu(
  newItems: SlashCommandItem[],
  callback: (item: SlashCommandItem) => void,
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
export function updateItems(newItems: SlashCommandItem[]): void {
  items = newItems;
  // Reset selection if it exceeds the new list length
  if (selectedIndex >= newItems.length) {
    selectedIndex = Math.max(0, newItems.length - 1);
  }
}

/**
 * Close the slash menu and clear state.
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
 * Execute the currently selected command.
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
 * Execute a specific command by index.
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
