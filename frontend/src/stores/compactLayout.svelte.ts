/**
 * Compact (phone-width) layout store.
 *
 * Below COMPACT_MEDIA_QUERY the sidebar stops being a column beside the
 * content and becomes a slide-over drawer. The drawer's open state is
 * deliberately separate from the sidebar's persisted `collapsed` setting
 * (`@stores/sidebar.svelte`, saved per workspace): opening the drawer on a
 * phone must not collapse or expand the sidebar on the desktop.
 */

import { toggleSidebar } from '@stores/sidebar.svelte';
import { isNotebookLayout } from '@stores/layout.svelte';
import { toggleLeaf } from '@stores/notebook.svelte';

/** Viewport width at or below which the compact layout applies. */
export const COMPACT_MEDIA_QUERY = '(max-width: 768px)';

let compact = $state(false);
let drawerOpen = $state(false);

/** True when the viewport is phone-width. */
export function isCompactLayout(): boolean {
  return compact;
}

/** True when the compact-layout navigation drawer is open. */
export function isDrawerOpen(): boolean {
  return drawerOpen;
}

export function openDrawer(): void {
  drawerOpen = true;
}

export function closeDrawer(): void {
  drawerOpen = false;
}

export function toggleDrawer(): void {
  drawerOpen = !drawerOpen;
}

/** The "toggle sidebar" action (⌘B, command palette): Contents in the
 *  Notebook layout, the drawer in compact layout, the persisted sidebar
 *  otherwise. */
export function toggleNavigation(): void {
  if (isNotebookLayout()) toggleLeaf('contents');
  else if (compact) toggleDrawer();
  else toggleSidebar();
}

/** Start tracking the viewport. Returns a cleanup function. */
export function initCompactLayout(): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mql = window.matchMedia(COMPACT_MEDIA_QUERY);
  const apply = (matches: boolean): void => {
    compact = matches;
    // The drawer only exists in compact layout; don't leave it "open" for
    // the next time the window narrows.
    if (!matches) drawerOpen = false;
  };
  apply(mql.matches);
  const onChange = (e: { matches: boolean }): void => apply(e.matches);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

/** Reset store state (for testing). */
export function resetStore(): void {
  compact = false;
  drawerOpen = false;
}
