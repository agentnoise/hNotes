/**
 * Icons store — manages custom emoji icons for file tree nodes.
 * Uses Svelte 5 runes for shared reactive state.
 */

import { setIcon, removeIcon, getIcons } from '@api/client';
import type { IconsMap } from '@app-types/index';
import { getCurrentRootPath } from './fileTree.svelte';
import { refreshTree } from './fileTree.svelte';

/** Local cache of path → emoji icon mappings */
let iconsMap = $state<IconsMap>({});

/** Get the current icons map */
export function getIconsMap(): IconsMap {
  return iconsMap;
}

/** Get the icon for a specific path, or null if none set */
export function getIconForPath(path: string): string | null {
  return iconsMap[path] ?? null;
}

/** Load all icon mappings from the backend. Called on tree load. */
export async function loadIcons(): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    iconsMap = await getIcons(root);
  } catch (err) {
    console.error('Failed to load icons:', err);
  }
}

/** Set (or remove) an icon for a path. Refreshes the tree on success. */
export async function setIconForPath(path: string, icon: string | null): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    if (icon === null) {
      await removeIcon(path, root);
      delete iconsMap[path];
    } else {
      const entry = await setIcon(path, icon, root);
      iconsMap[path] = entry.icon ?? '';
      if (!entry.icon) {
        delete iconsMap[path];
      }
    }
    await refreshTree();
  } catch (err) {
    console.error('Failed to set icon:', err);
    throw err;
  }
}

/** Remove an icon for a path. Refreshes the tree on success. */
export async function removeIconForPath(path: string): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    await removeIcon(path, root);
    delete iconsMap[path];
    await refreshTree();
  } catch (err) {
    console.error('Failed to remove icon:', err);
    throw err;
  }
}

/** Reset store state (for testing) */
export function resetIconsStore(): void {
  iconsMap = {};
}