/**
 * Sidebar toggle store — manages the collapsed/expanded state of the file tree sidebar.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * The collapsed state is persisted per-workspace via workspace settings
 * (key: "sidebar_collapsed", value: "true"/"false").
 */

import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
import { updateWorkspace as apiUpdateWorkspace } from '@api/workspace';

let collapsed = $state(false);

/** Get whether the sidebar is collapsed */
export function isSidebarCollapsed(): boolean {
  return collapsed;
}

/** Toggle the sidebar between collapsed and expanded */
export function toggleSidebar(): void {
  collapsed = !collapsed;
  persistSidebarState();
}

/** Set the sidebar to collapsed */
export function collapseSidebar(): void {
  if (collapsed) return;
  collapsed = true;
  persistSidebarState();
}

/** Set the sidebar to expanded */
export function expandSidebar(): void {
  if (!collapsed) return;
  collapsed = false;
  persistSidebarState();
}

/**
 * Restore sidebar state from workspace data.
 * Called after workspace load/switch.
 */
export function restoreSidebarState(sidebarCollapsed?: boolean | null): void {
  collapsed = sidebarCollapsed === true;
}

/** Persist the sidebar collapsed state to the active workspace's settings */
async function persistSidebarState(): Promise<void> {
  const ws = getActiveWorkspace();
  if (!ws) return;
  try {
    const updatedSettings = { ...ws.settings, sidebar_collapsed: String(collapsed) };
    await apiUpdateWorkspace(ws.id, { settings: updatedSettings });
  } catch (err) {
    console.warn('[sidebar] Failed to persist sidebar state:', err);
  }
}

/** Reset store state (for testing) */
export function resetStore(): void {
  collapsed = false;
}