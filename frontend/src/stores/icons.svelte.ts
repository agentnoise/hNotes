/**
 * Icons store — manages custom emoji icons for file tree nodes.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * FileNode.icon (from the tree API) is the canonical source of icon data.
 * This store only provides actions for setting/removing icons and refreshing the tree.
 */

import { setIcon, removeIcon } from '@api/client';
import { getCurrentRootPath } from './fileTree.svelte';
import { refreshTree } from './fileTree.svelte';

/** Set (or remove) an icon for a path. Refreshes the tree on success. */
export async function setIconForPath(path: string, icon: string | null): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    if (icon === null) {
      await removeIcon(path, root);
    } else {
      await setIcon(path, icon, root);
    }
    await refreshTree();
  } catch (err) {
    throw err;
  }
}

/** Remove an icon for a path. Refreshes the tree on success. */
export async function removeIconForPath(path: string): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    await removeIcon(path, root);
    await refreshTree();
  } catch (err) {
    throw err;
  }
}

/** Reset store state (for testing) — no-op now since no local state remains,
 *  but kept for test compatibility. */
export function resetIconsStore(): void {
  // No local state to reset; FileNode.icon from tree is canonical
}