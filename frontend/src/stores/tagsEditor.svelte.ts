/**
 * TagsEditor store — manages the open/close state for the tags editor popover.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * The tags editor is accessible from:
 * - The "Tags" toolbar button in EditorToolbar
 * - The /tags slash command
 */

/** Whether the tags editor popover is visible */
let isOpen = $state<boolean>(false);

/** Get whether the tags editor is open */
export function getIsOpen(): boolean {
  return isOpen;
}

/** Open the tags editor */
export function openTagsEditor(): void {
  isOpen = true;
}

/** Close the tags editor */
export function closeTagsEditor(): void {
  isOpen = false;
}

/** Toggle the tags editor open/closed */
export function toggleTagsEditor(): void {
  isOpen = !isOpen;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  isOpen = false;
}