/**
 * AttributesModal store — manages the open/close state for the attributes modal.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * The attributes modal is accessible from:
 * - The "Attributes" toolbar button in EditorToolbar
 * - The /attributes slash command
 * - The "Attributes" context menu item on file tree nodes
 */

/** Whether the attributes modal is open */
let isOpen = $state<boolean>(false);

/** Get whether the attributes modal is open */
export function getIsOpen(): boolean {
  return isOpen;
}

/** Open the attributes modal */
export function openAttributesModal(): void {
  isOpen = true;
}

/** Close the attributes modal */
export function closeAttributesModal(): void {
  isOpen = false;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  isOpen = false;
}