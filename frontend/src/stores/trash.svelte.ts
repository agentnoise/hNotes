/**
 * Trash store — manages the trash view state.
 * Uses Svelte 5 runes for shared reactive state.
 */

import { listTrash, restoreFromTrash, emptyTrash } from '@api/client';
import type { TrashEntry } from '@app-types/index';
import { refreshTree } from './fileTree.svelte';
import { refreshTags } from './tags.svelte';

/** Reactive trash state */
let items = $state<TrashEntry[]>([]);
let loading = $state<boolean>(false);
let error = $state<string | null>(null);
let restoring = $state<boolean>(false);
let emptying = $state<boolean>(false);
let workspaceRoot = $state<string>('');

/** Get the current trash items list */
export function getItems(): TrashEntry[] {
  return items;
}

/** Get loading state */
export function isLoading(): boolean {
  return loading;
}

/** Get error state */
export function getError(): string | null {
  return error;
}

/** Get restoring state */
export function isRestoring(): boolean {
  return restoring;
}

/** Get emptying state */
export function isEmptying(): boolean {
  return emptying;
}

/** Set workspace root for API scoping */
export function setWorkspaceRoot(root: string): void {
  workspaceRoot = root;
}

/** Get workspace root */
export function getWorkspaceRoot(): string {
  return workspaceRoot;
}

/** Fetch trash items from the backend */
export async function fetchTrash(): Promise<void> {
  loading = true;
  error = null;
  try {
    const root = workspaceRoot || undefined;
    items = await listTrash(root);
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to load trash';
    console.error('Failed to fetch trash:', err);
  } finally {
    loading = false;
  }
}

/** Restore a single item from trash.
 *  If targetPath is provided, restore to that custom location.
 *  Returns the restored path on success, or null on failure. */
export async function restoreItem(
  trashId: string,
  targetPath?: string,
): Promise<string | null> {
  restoring = true;
  error = null;
  try {
    const request: { trash_id: string; target_path?: string } = {
      trash_id: trashId,
    };
    if (targetPath) {
      request.target_path = targetPath;
    }
    const root = workspaceRoot || undefined;
    const result = await restoreFromTrash(request, root);
    items = items.filter((item) => item.id !== trashId);
    await refreshTree();
    refreshTags();
    return result.path;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to restore item';
    console.error('Failed to restore item:', err);
    return null;
  } finally {
    restoring = false;
  }
}

/** Permanently delete all trash contents.
 *  Returns true on success, false on failure. */
export async function emptyAllTrash(): Promise<boolean> {
  emptying = true;
  error = null;
  try {
    const root = workspaceRoot || undefined;
    await emptyTrash(root);
    items = [];
    refreshTags();
    return true;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to empty trash';
    console.error('Failed to empty trash:', err);
    return false;
  } finally {
    emptying = false;
  }
}

/** Reset store state (for testing) */
export function resetStore(): void {
  items = [];
  loading = false;
  error = null;
  restoring = false;
  emptying = false;
  workspaceRoot = '';
}
