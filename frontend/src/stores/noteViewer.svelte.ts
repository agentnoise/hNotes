/**
 * Note viewer store — manages the state for viewing a single note.
 * Uses Svelte 5 runes for shared reactive state.
 * Stores the `modified` timestamp from X-Modified-Time header for OCC use in Goal 5.
 * Supports workspace-scoped note loading via workspaceRoot parameter.
 */

import { getNote } from '@api/client';

/** Current note path being viewed */
let currentPath = $state<string | null>(null);

/** Current note markdown content */
let content = $state<string>('');

/** Last modified timestamp (epoch seconds) from X-Modified-Time header.
 *  CRITICAL for Goal 5 OCC auto-save — must be preserved across loads. */
let modified = $state<number | null>(null);

/** Banner image path from X-Banner header (relative path from frontmatter).
 *  Null when the note has no banner frontmatter field. */
let banner = $state<string | null>(null);

/** Database ID from X-Database header (when note has database frontmatter).
 *  Null when the note has no database frontmatter field. */
let databaseId = $state<string | null>(null);

/** Whether a note load is in progress */
let loading = $state<boolean>(false);

/** Error message if note load failed */
let error = $state<string | null>(null);

/** Current workspace root for scoping note operations */
let workspaceRoot = $state<string>('');

/** Get the current note path */
export function getCurrentPath(): string | null {
  return currentPath;
}

/** Get the current note content */
export function getContent(): string {
  return content;
}

/** Get the last modified timestamp (epoch seconds) */
export function getModified(): number | null {
  return modified;
}

/** Get the current banner path (from X-Banner header) */
export function getBanner(): string | null {
  return banner;
}

/** Get the current database ID (from X-Database header) */
export function getDatabaseId(): string | null {
  return databaseId;
}

/** Get the loading state */
export function isLoading(): boolean {
  return loading;
}

/** Get the error state */
export function getError(): string | null {
  return error;
}

/** Get the current workspace root */
export function getWorkspaceRoot(): string {
  return workspaceRoot;
}

/** Set the workspace root (called by workspace store on change) */
export function setWorkspaceRoot(root: string): void {
  workspaceRoot = root;
}

/** Load a note by path — fetches from API and updates all store state.
 *  If workspaceRoot is set, the path is prefixed with the workspace root. */
export async function loadNote(path: string): Promise<void> {
  // Avoid duplicate loads for the same path while already loading
  if (loading && currentPath === path) return;

  currentPath = path;
  loading = true;
  error = null;
  content = '';
  modified = null;
  banner = null;
  databaseId = null;

  try {
    const result = await getNote(path, workspaceRoot || undefined);
    // Only update if this is still the current request (no race condition)
    if (currentPath === path) {
      content = result.content;
      modified = result.modified;
      banner = result.banner;
      databaseId = result.database;
    }
  } catch (err) {
    // Only set error if this is still the current request
    if (currentPath === path) {
      if (err instanceof Error && 'status' in err) {
        // ApiRequestError
        const apiErr = err as Error & { status: number };
        if (apiErr.status === 404) {
          error = 'Note not found';
        } else {
          error = `Error ${apiErr.status}: ${err.message}`;
        }
      } else if (err instanceof Error) {
        error = err.message;
      } else {
        error = 'Failed to load note';
      }
    }
  } finally {
    if (currentPath === path) {
      loading = false;
    }
  }
}

/** Clear the viewer state (e.g., when no note is selected) */
export function clearViewer(): void {
  currentPath = null;
  content = '';
  modified = null;
  banner = null;
  databaseId = null;
  loading = false;
  error = null;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  currentPath = null;
  content = '';
  modified = null;
  banner = null;
  databaseId = null;
  loading = false;
  error = null;
  workspaceRoot = '';
}
