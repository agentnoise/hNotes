/**
 * Whiteboard store — state for loading, creating, and auto-saving
 * `.whiteboard` (Fabric.js) files. Uses Svelte 5 runes for shared
 * reactive state. Follows the pattern of database.svelte.ts.
 *
 * Saving is debounced (1s): the editor calls `scheduleSave(serialized)`
 * on every Fabric change; the store coalesces these and PUTs once the
 * user pauses. `flushSave()` forces an immediate save (used when the
 * editor unmounts or the user navigates away).
 */

import {
  createWhiteboard as apiCreateWhiteboard,
  getWhiteboard as apiGetWhiteboard,
  updateWhiteboard as apiUpdateWhiteboard,
} from '@api/client';
import type {
  CreateWhiteboardResponse,
  WhiteboardData,
} from '@app-types/index';

/** Debounce window for auto-save, in milliseconds. */
const SAVE_DEBOUNCE_MS = 1000;

/** Loaded whiteboard document (null if none loaded). */
let currentData = $state<WhiteboardData | null>(null);

/** File path of the loaded whiteboard, including the .whiteboard extension. */
let currentPath = $state<string | null>(null);

/** Whether a load is in progress. */
let loading = $state<boolean>(false);

/** Whether a save request is currently in flight. */
let saving = $state<boolean>(false);

/** Whether there are unsaved local changes (debounce pending or save failed). */
let dirty = $state<boolean>(false);

/** Error message if a whiteboard operation failed. */
let error = $state<string | null>(null);

/** Workspace root for scoping whiteboard operations. */
let workspaceRoot = $state<string>('');

/** Pending serialized JSON awaiting a debounced flush (not reactive state). */
let pendingData: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

// ============================================================
// Getters (never export $state directly)
// ============================================================

export function getCurrentData(): WhiteboardData | null {
  return currentData;
}

export function getCurrentPath(): string | null {
  return currentPath;
}

export function isLoading(): boolean {
  return loading;
}

export function isSaving(): boolean {
  return saving;
}

export function isDirty(): boolean {
  return dirty;
}

export function getError(): string | null {
  return error;
}

export function getWorkspaceRoot(): string {
  return workspaceRoot;
}

export function setWorkspaceRoot(root: string): void {
  workspaceRoot = root;
}

// ============================================================
// Operations
// ============================================================

/** Load a whiteboard by its file path (including .whiteboard extension). */
export async function loadWhiteboard(path: string): Promise<void> {
  cancelPendingSave();
  loading = true;
  error = null;
  currentData = null;
  currentPath = null;
  dirty = false;

  try {
    const data = await apiGetWhiteboard(path, workspaceRoot || undefined);
    currentData = data;
    currentPath = path;
  } catch (err) {
    if (err instanceof Error && 'status' in err) {
      const apiErr = err as Error & { status: number };
      error =
        apiErr.status === 404
          ? 'Whiteboard not found'
          : `Error ${apiErr.status}: ${err.message}`;
    } else if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to load whiteboard';
    }
  } finally {
    loading = false;
  }
}

/** Create a new whiteboard. Returns the response (with its path) or null. */
export async function createWhiteboard(
  name?: string,
  parentPath?: string,
): Promise<CreateWhiteboardResponse | null> {
  error = null;
  try {
    return await apiCreateWhiteboard(
      name,
      parentPath,
      workspaceRoot || undefined,
    );
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to create whiteboard';
    return null;
  }
}

/** Queue a debounced save of `serialized` (a full whiteboard JSON string). */
export function scheduleSave(serialized: string): void {
  pendingData = serialized;
  dirty = true;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void performSave();
  }, SAVE_DEBOUNCE_MS);
}

/** Force an immediate save of any pending changes (e.g. on unmount). */
export async function flushSave(): Promise<void> {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  await performSave();
}

async function performSave(): Promise<void> {
  if (pendingData === null || currentPath === null) return;
  const data = pendingData;
  pendingData = null;
  saving = true;
  try {
    await apiUpdateWhiteboard(currentPath, data, workspaceRoot || undefined);
    // Only clear dirty if no newer change was queued while saving.
    if (pendingData === null) dirty = false;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to save whiteboard';
    // Keep the data pending so a later flush can retry.
    pendingData = data;
    dirty = true;
  } finally {
    saving = false;
  }
}

function cancelPendingSave(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  pendingData = null;
}

/** Clear store state (e.g. when leaving the whiteboard view). */
export function clearWhiteboard(): void {
  cancelPendingSave();
  currentData = null;
  currentPath = null;
  loading = false;
  saving = false;
  dirty = false;
  error = null;
}

/** Reset all state (for testing). */
export function resetStore(): void {
  clearWhiteboard();
  workspaceRoot = '';
}
