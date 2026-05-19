/**
 * Tabs store — manages open tabs and the active tab for the tab bar.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * openTabs is ordered left-to-right where leftmost = oldest (least recently used).
 * When a tab is opened or switched, it moves to the rightmost (MRU) position.
 * When the tab limit is reached, the leftmost (oldest) tab is evicted.
 */

/** Maximum number of open tabs */
export const MAX_TABS = 10;

/** Sentinel path for the trash view tab */
export const TAB_TRASH = '__trash__';

/** Determine the kind of a tab from its path */
export function tabKind(path: string): 'note' | 'database' | 'whiteboard' | 'diagram' | 'trash' {
  if (path === TAB_TRASH) return 'trash';
  const lower = path.toLowerCase();
  if (lower.endsWith('.hnotesdb')) return 'database';
  if (lower.endsWith('.whiteboard')) return 'whiteboard';
  if (lower.endsWith('.diagram')) return 'diagram';
  return 'note';
}

/** Ordered list of open tab paths (leftmost = oldest) */
let openTabs = $state<string[]>([]);

/** Path of the currently active tab (null when nothing is active) */
let activeTab = $state<string | null>(null);

/** Get the current list of open tab paths */
export function getOpenTabs(): string[] {
  return openTabs;
}

/** Get the currently active tab path */
export function getActiveTab(): string | null {
  return activeTab;
}

/** Check if a given path is in the open tabs list */
export function isOpen(path: string): boolean {
  return openTabs.includes(path);
}

/**
 * Open a tab or switch to it if already open.
 * - If path is already open, move it to the rightmost position (MRU reorder).
 * - If path is new and at the tab limit, evict the leftmost tab first.
 * - Always sets the activeTab to the given path.
 */
export function openTab(path: string): void {
  // If already open, remove from current position so we can re-insert at right
  const idx = openTabs.indexOf(path);
  if (idx !== -1) {
    openTabs.splice(idx, 1);
  } else if (openTabs.length >= MAX_TABS) {
    // Evict leftmost (oldest) tab
    openTabs.shift();
  }
  openTabs.push(path);
  activeTab = path;
}

/**
 * Close a tab.
 * - If closing the active tab: set activeTab to the right neighbor,
 *   or left neighbor if no right neighbor, or null if it was the last tab.
 * - If closing a background tab: activeTab unchanged.
 * - Removes the path from openTabs.
 */
export function closeTab(path: string): void {
  const idx = openTabs.indexOf(path);
  if (idx === -1) return; // path not open, nothing to do

  const wasActive = activeTab === path;

  // Remove the tab
  openTabs.splice(idx, 1);

  if (wasActive) {
    if (openTabs.length === 0) {
      activeTab = null;
    } else if (idx < openTabs.length) {
      // Right neighbor exists (same index now points to the tab that was right)
      activeTab = openTabs[idx];
    } else {
      // No right neighbor — fall back to left neighbor
      activeTab = openTabs[idx - 1];
    }
  }
}

/**
 * Switch to a tab that is already open.
 * - If path is in openTabs, move it to the rightmost position and set as active.
 * - If path is not in openTabs, this is equivalent to openTab(path).
 */
export function switchTab(path: string): void {
  const idx = openTabs.indexOf(path);
  if (idx !== -1) {
    openTabs.splice(idx, 1);
    openTabs.push(path);
    activeTab = path;
  } else {
    openTab(path);
  }
}

/** Extract a display name from a tab path.
 *  Strips the known file extensions (.md, .hnotesdb, .whiteboard, .diagram),
 *  takes the final path segment, and truncates to 24 characters with ellipsis
 *  if the name exceeds that limit. */
export function tabName(path: string): string {
  if (path === TAB_TRASH) return 'Trash';
  // Strip known extensions
  const withoutExt = path.replace(/\.(md|hnotesdb|whiteboard|diagram)$/i, '');
  // Take the final segment
  const segments = withoutExt.split('/');
  const name = segments[segments.length - 1] || '';
  // Truncate to 24 chars with ellipsis
  if (name.length > 24) {
    return name.slice(0, 24) + '…';
  }
  return name;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  openTabs = [];
  activeTab = null;
}