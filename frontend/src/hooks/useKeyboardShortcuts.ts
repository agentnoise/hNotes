/**
 * useKeyboardShortcuts — registers the global Ctrl/Cmd shortcuts.
 *
 * Extracted from App.svelte's onMount cleanup pattern. The shortcuts:
 *   - Ctrl/Cmd+K — toggle the search panel (open if closed, close if open)
 *   - Ctrl/Cmd+\ — toggle the file-tree sidebar, or Contents
 *   - Ctrl+` — to the file tree, or the folder's list, and back
 *   - Ctrl/Cmd+/ — toggle the command palette (§65)
 *   - Ctrl/Cmd+O — toggle the quick switcher (§65)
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
  /** Toggle the file-tree sidebar, or Contents. Not on ⌘B, which is bold. */
  toggleSidebar: () => void;
  /** From the page to the file tree, or the folder's list, and back. */
  toggleList?: () => void;
  /** Toggle the command palette (§65). */
  toggleCommandPalette: () => void;
  /** Toggle the quick switcher (§65). */
  toggleQuickSwitcher: () => void;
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
    // ⌘/ — command palette. (⌘P is browser print, ⌘⇧P is Firefox private
    // window, so neither is usable; ⌘/ is free.)
    if ((event.ctrlKey || event.metaKey) && event.key === '/') {
      event.preventDefault();
      options.toggleCommandPalette();
      return;
    }
    // ⌘O — quick switcher (fuzzy-jump to a note). ⌘P collides with browser
    // print, so the switcher uses the free "open" chord instead.
    if ((event.ctrlKey || event.metaKey) && event.key === 'o') {
      event.preventDefault();
      options.toggleQuickSwitcher();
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
    // The key above Tab, whatever it types. Ctrl on a Mac too: ⌘` is the
    // system's, for the next window.
    if (options.toggleList && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && (event.code === 'Backquote' || event.key === '`')) {
      event.preventDefault();
      if (!event.repeat) options.toggleList();
      return;
    }
    // By its place too, for keyboards that have the character elsewhere. With
    // Alt it is AltGr, which types it.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === '\\' || event.code === 'Backslash')) {
      event.preventDefault();
      options.toggleSidebar();
    }
  }

  window.addEventListener('keydown', handleGlobalKeydown);

  return () => {
    window.removeEventListener('keydown', handleGlobalKeydown);
  };
}
