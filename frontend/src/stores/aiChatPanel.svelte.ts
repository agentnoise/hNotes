/**
 * AI Chat panel visibility store.
 * Uses Svelte 5 runes for shared reactive state.
 */

let isOpen = $state<boolean>(false);

/** Get whether the chat panel is open */
export function getIsOpen(): boolean {
  return isOpen;
}

/** Toggle the chat panel open/closed */
export function toggleChatPanel(): void {
  isOpen = !isOpen;
}

/** Open the chat panel */
export function openChatPanel(): void {
  isOpen = true;
}

/** Close the chat panel */
export function closeChatPanel(): void {
  isOpen = false;
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  isOpen = false;
}