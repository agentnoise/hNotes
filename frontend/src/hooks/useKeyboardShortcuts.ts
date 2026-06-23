/**
 * useKeyboardShortcuts — registers global Ctrl/Cmd+K and Ctrl/Cmd+B handlers.
 *
 * Extracted from App.svelte's onMount cleanup pattern. The shortcuts:
 *   - Ctrl/Cmd+K — toggle the search panel (open if closed, close if open)
 *   - Ctrl/Cmd+B — toggle the file-tree sidebar
 *   - Ctrl/Cmd+Shift+P — toggle the command palette (§65)
 *
 * The "is the panel open?" state lives in stores (search.svelte and
 * sidebar.svelte). This hook takes the open/close/toggle functions as
 * parameters so it can be unit-tested in isolation without rendering
 * the stores.
 *
 * Usage:
 *   ```ts
 *   onMount(() =>
 *     installKeyboardShortcuts({
 *       isSearchOpen: isSearchOpen,
 *       openSearch: openSearch,
 *       closeSearch: closeSearch,
 *       toggleSidebar: toggleSidebar,
 *     }),
 *   );
 *   ```
 */

export interface KeyboardShortcutOptions {
  /** True if the search panel is currently open. */
  isSearchOpen: () => boolean;
  /** Open the search panel. */
  openSearch: () => void;
  /** Close the search panel. */
  closeSearch: () => void;
  /** Toggle the file-tree sidebar. */
  toggleSidebar: () => void;
  /** Toggle the command palette (§65). */
  toggleCommandPalette: () => void;
}

/**
 * Install the global keyboard shortcuts. Returns a cleanup function
 * that removes the `keydown` listener. Call from `onMount` and use the
 * returned cleanup in the `onMount` return.
 */
export function installKeyboardShortcuts(
  options: KeyboardShortcutOptions,
): () => void {
  function handleGlobalKeydown(event: KeyboardEvent): void {
    // ⌘⇧P — command palette. Check before the bare-letter shortcuts; with
    // Shift held, event.key is the uppercase 'P'.
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      options.toggleCommandPalette();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
      event.preventDefault();
      if (options.isSearchOpen()) {
        options.closeSearch();
      } else {
        options.openSearch();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'b') {
      event.preventDefault();
      options.toggleSidebar();
    }
  }

  window.addEventListener('keydown', handleGlobalKeydown);

  return () => {
    window.removeEventListener('keydown', handleGlobalKeydown);
  };
}
