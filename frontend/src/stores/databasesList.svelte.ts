/**
 * DatabasesList store — manages the list of all databases for the sidebar.
 * Uses Svelte 5 runes for shared reactive state.
 * Calls the listDatabases API and provides reactive getters.
 */

import { listDatabases } from '@api/client';
import type { DatabaseSchema } from '@app-types/index';

/** Reactive state — list of database schemas */
let databases = $state<DatabaseSchema[]>([]);

/** Whether a load is in progress */
let loading = $state<boolean>(false);

/** Error message if the last load failed */
let error = $state<string | null>(null);

/** Current workspace root for scoping API calls */
let workspaceRoot = $state<string>('');

/** Set the workspace root (called by workspace store on change) */
export function setWorkspaceRoot(root: string): void {
  workspaceRoot = root;
}

/** Get the current databases list */
export function getDatabases(): DatabaseSchema[] {
  return databases;
}

/** Get the loading state */
export function getIsLoading(): boolean {
  return loading;
}

/** Get the error state */
export function getError(): string | null {
  return error;
}

/** Load databases from the backend */
export async function loadDatabases(root?: string): Promise<void> {
  loading = true;
  error = null;
  try {
    databases = await listDatabases(root || workspaceRoot || undefined);
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to load databases';
    }
    console.error('Failed to load databases:', err);
  } finally {
    loading = false;
  }
}

/** Refresh the databases list (call after create/delete operations) */
export async function refreshDatabases(): Promise<void> {
  try {
    databases = await listDatabases(workspaceRoot || undefined);
  } catch (err) {
    console.error('Failed to refresh databases:', err);
    // Don't update error state for background refreshes
  }
}

/** Reset store state (for testing) */
export function resetStore(): void {
  databases = [];
  loading = false;
  error = null;
  workspaceRoot = '';
}