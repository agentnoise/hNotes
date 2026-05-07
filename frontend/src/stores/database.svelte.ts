/**
 * Database store — manages the state for viewing and editing in-note databases.
 * Uses Svelte 5 runes for shared reactive state.
 * Follows the pattern of noteViewer.svelte.ts and noteEditor.svelte.ts.
 */

import {
  createDatabase as apiCreateDatabase,
  getDatabase as apiGetDatabase,
  updateDatabase as apiUpdateDatabase,
  createRow as apiCreateRow,
  updateRow as apiUpdateRow,
  deleteRow as apiDeleteRow,
  reorderRows as apiReorderRows,
} from '@api/client';
import type {
  DatabaseSchema,
  DatabaseData,
  DatabaseRow,
  ColumnDefRequest,
} from '@app-types/index';

/** Current database schema (null if no database is loaded) */
let currentSchema = $state<DatabaseSchema | null>(null);

/** Current database data (null if no database is loaded) */
let currentData = $state<DatabaseData | null>(null);

/** Current view mode for the database viewer */
let currentView = $state<'table' | 'kanban'>('table');

/** Whether a database load is in progress */
let loading = $state<boolean>(false);

/** Error message if database operation failed */
let error = $state<string | null>(null);

/** Whether there are unsaved changes (not used for auto-save like notes, but for UI feedback) */
let isDirty = $state<boolean>(false);

/** Current workspace root for scoping database operations */
let workspaceRoot = $state<string>('');

// ============================================================
// Getter functions (never export $state directly)
// ============================================================

/** Get the current database schema */
export function getCurrentSchema(): DatabaseSchema | null {
  return currentSchema;
}

/** Get the current database data */
export function getCurrentData(): DatabaseData | null {
  return currentData;
}

/** Get the current view mode */
export function getCurrentView(): 'table' | 'kanban' {
  return currentView;
}

/** Get the loading state */
export function isLoading(): boolean {
  return loading;
}

/** Get the error message */
export function getError(): string | null {
  return error;
}

/** Get the dirty state */
export function getIsDirty(): boolean {
  return isDirty;
}

/** Get the workspace root */
export function getWorkspaceRoot(): string {
  return workspaceRoot;
}

/** Set the workspace root (called by workspace store on change) */
export function setWorkspaceRoot(root: string): void {
  workspaceRoot = root;
}

/** Set the current view mode */
export function setCurrentView(view: 'table' | 'kanban'): void {
  currentView = view;
}

// ============================================================
// Database CRUD operations
// ============================================================

/** Load a database by ID. Fetches schema + data from the API. */
export async function loadDatabase(id: string): Promise<void> {
  loading = true;
  error = null;
  currentSchema = null;
  currentData = null;

  try {
    const response = await apiGetDatabase(id, workspaceRoot || undefined);
    // Only update if this is still the current request (no race condition)
    currentSchema = response.schema;
    currentData = response.data;
    isDirty = false;
  } catch (err) {
    if (err instanceof Error && 'status' in err) {
      const apiErr = err as Error & { status: number };
      if (apiErr.status === 404) {
        error = 'Database not found';
      } else {
        error = `Error ${apiErr.status}: ${err.message}`;
      }
    } else if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to load database';
    }
  } finally {
    loading = false;
  }
}

/** Create a new database with the given name and optional columns.
 *  Returns the created schema and navigates to it. */
export async function createDatabase(name: string, columns?: ColumnDefRequest[]): Promise<DatabaseSchema | null> {
  loading = true;
  error = null;

  try {
    const schema = await apiCreateDatabase(name, columns, workspaceRoot || undefined);
    currentSchema = schema;
    currentData = { database_id: schema.id, rows: [] };
    isDirty = false;
    return schema;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to create database';
    }
    return null;
  } finally {
    loading = false;
  }
}

/** Add a column to the current database schema. */
export async function addColumn(
  dbId: string,
  columnDef: ColumnDefRequest,
): Promise<DatabaseSchema | null> {
  try {
    const updated = await apiUpdateDatabase(dbId, {
      add_columns: [columnDef],
    }, workspaceRoot || undefined);
    currentSchema = updated;
    // Reload to get updated row data with default values for the new column
    if (currentData) {
      await loadDatabase(dbId);
    }
    isDirty = false;
    return updated;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to add column';
    }
    return null;
  }
}

/** Update a column. Currently only rename is supported by the backend API.
 *  If `type` or `options` are provided, an error is thrown since the backend
 *  does not support modifying column type or options in-place.
 *  Use remove + re-add column pattern for type/options changes (Phase 3). */
export async function updateColumn(
  dbId: string,
  columnId: string,
  updates: { name?: string; type?: string; options?: string[] },
): Promise<DatabaseSchema | null> {
  if (updates.type !== undefined || updates.options !== undefined) {
    throw new Error('Changing column type or options is not supported yet. Remove and re-add the column instead.');
  }
  try {
    const updateBody: Record<string, unknown> = {};
    if (updates.name) {
      updateBody.rename_columns = { [columnId]: updates.name };
    }

    const updated = await apiUpdateDatabase(dbId, updateBody, workspaceRoot || undefined);
    currentSchema = updated;
    isDirty = false;
    return updated;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to update column';
    }
    return null;
  }
}

/** Delete a column from the database schema. */
export async function deleteColumn(
  dbId: string,
  columnId: string,
): Promise<DatabaseSchema | null> {
  try {
    const updated = await apiUpdateDatabase(dbId, {
      remove_columns: [columnId],
    }, workspaceRoot || undefined);
    currentSchema = updated;
    // Reload data to strip removed column data from rows
    await loadDatabase(dbId);
    isDirty = false;
    return updated;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to delete column';
    }
    return null;
  }
}

/** Update a single cell value. */
export async function updateCell(
  dbId: string,
  rowId: string,
  columnId: string,
  value: unknown,
): Promise<void> {
  try {
    const updatedRow = await apiUpdateRow(dbId, rowId, { [columnId]: value }, workspaceRoot || undefined);
    // Update local data with the returned row
    if (currentData) {
      const idx = currentData.rows.findIndex(r => r.id === rowId);
      if (idx !== -1) {
        currentData.rows[idx] = updatedRow;
      }
    }
    if (currentSchema) {
      currentSchema.updated_at = updatedRow.updated_at;
    }
    isDirty = false;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to update cell';
    }
  }
}

/** Add a new row to the database. */
export async function addRow(dbId: string): Promise<string | null> {
  try {
    const row = await apiCreateRow(dbId, undefined, workspaceRoot || undefined);
    if (currentData) {
      currentData.rows.push(row);
    }
    isDirty = false;
    return row.id;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to add row';
    }
    return null;
  }
}

/** Delete a row from the database. */
export async function deleteRowById(dbId: string, rowId: string): Promise<boolean> {
  try {
    await apiDeleteRow(dbId, rowId, workspaceRoot || undefined);
    if (currentData) {
      currentData.rows = currentData.rows.filter(r => r.id !== rowId);
    }
    isDirty = false;
    return true;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to delete row';
    }
    return false;
  }
}

/** Reorder rows via drag-and-drop. */
export async function reorderRowsByIds(dbId: string, rowIds: string[]): Promise<boolean> {
  try {
    await apiReorderRows(dbId, rowIds, workspaceRoot || undefined);
    // Reorder local data to match
    if (currentData) {
      const rowMap = new Map(currentData.rows.map(r => [r.id, r]));
      const reordered = rowIds.map(id => rowMap.get(id)).filter((r): r is DatabaseRow => r !== undefined);
      currentData.rows = reordered;
    }
    isDirty = false;
    return true;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to reorder rows';
    }
    return false;
  }
}

/** Update the database name. */
export async function updateDatabaseName(dbId: string, name: string): Promise<DatabaseSchema | null> {
  try {
    const updated = await apiUpdateDatabase(dbId, { name }, workspaceRoot || undefined);
    currentSchema = updated;
    isDirty = false;
    return updated;
  } catch (err) {
    if (err instanceof Error) {
      error = err.message;
    } else {
      error = 'Failed to update database name';
    }
    return null;
  }
}

/** Clear the database store state. */
export function clearDatabase(): void {
  currentSchema = null;
  currentData = null;
  currentView = 'table';
  loading = false;
  error = null;
  isDirty = false;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  currentSchema = null;
  currentData = null;
  currentView = 'table';
  loading = false;
  error = null;
  isDirty = false;
  workspaceRoot = '';
}