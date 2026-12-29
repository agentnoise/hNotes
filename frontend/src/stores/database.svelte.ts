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
  deleteRows as apiDeleteRows,
  restoreRows as apiRestoreRows,
  reorderRows as apiReorderRows,
} from '@api/client';
import type {
  HnotesDatabase,
  CreateDatabaseResponse,
  DatabaseRow,
  ColumnDefRequest,
} from '@app-types/index';
import { parseLoadError } from '@utils/apiErrors';
import { keepTab } from './tabs.svelte';
import { showToast } from './toast.svelte';

/** Currently loaded database (null if none loaded) */
let currentDatabase = $state<HnotesDatabase | null>(null);

/** File path of the currently loaded database (without .hnotesdb extension) */
let currentDatabasePath = $state<string | null>(null);

/** Current view mode for the database viewer */
let currentView = $state<'table' | 'kanban'>('table');

/** Whether a database load is in progress */
let loading = $state<boolean>(false);

/** Error message if database operation failed */
let error = $state<string | null>(null);

/** Current workspace root for scoping database operations */
let workspaceRoot = $state<string>('');

/** Per-database revision counter. Bumped after any successful row mutation
 *  (cell edit, add, delete, reorder). Embedded `<DbQueryEmbed>` instances
 *  read this so they can re-fetch when the underlying data changes. */
let dbRevisions = $state<Record<string, number>>({});

/** Read the current revision for a database path. Returns 0 for paths that
 *  haven't been mutated yet. Reads on `dbRevisions` make the caller reactive. */
export function getDbRevision(dbPath: string): number {
  return dbRevisions[revisionKey(dbPath)] ?? 0;
}

/** Changes whenever any database does — for queries over all of them. */
export function getAnyDbRevision(): number {
  return Object.values(dbRevisions).reduce((a, b) => a + b, 0);
}

/** A database is named with or without its extension. */
function revisionKey(dbPath: string): string {
  return dbPath.replace(/\.hnotesdb$/i, '');
}

/** Bump the revision for a database path. Internal helper. */
function bumpDbRevision(dbPath: string): void {
  dbRevisions = { ...dbRevisions, [revisionKey(dbPath)]: getDbRevision(dbPath) + 1 };
  markEdited(dbPath);
}

/** An edit keeps the database's preview tab (the tab path has the extension). */
function markEdited(dbPath: string): void {
  keepTab(dbPath.toLowerCase().endsWith('.hnotesdb') ? dbPath : `${dbPath}.hnotesdb`);
}

// ============================================================
// Getter functions (never export $state directly)
// ============================================================

export function getCurrentDatabase(): HnotesDatabase | null {
  return currentDatabase;
}

export function getCurrentSchema() {
  if (!currentDatabase || !currentDatabasePath) return null;
  return { ...currentDatabase.schema, id: currentDatabasePath };
}

export function getCurrentData() {
  return currentDatabase?.rows ?? null;
}

export function getCurrentDatabasePath(): string | null {
  return currentDatabasePath;
}

export function getCurrentView(): 'table' | 'kanban' {
  return currentView;
}

export function isLoading(): boolean {
  return loading;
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

export function setCurrentView(view: 'table' | 'kanban'): void {
  currentView = view;
}

// ============================================================
// Database CRUD operations
// ============================================================

/** Load a database by its file path (without .hnotesdb extension). */
export async function loadDatabase(dbPath: string): Promise<void> {
  loading = true;
  error = null;
  currentDatabase = null;
  currentDatabasePath = null;

  try {
    const db = await apiGetDatabase(dbPath, workspaceRoot || undefined);
    currentDatabase = db;
    currentDatabasePath = dbPath;
  } catch (err) {
    error = parseLoadError(err, {
      notFound: 'Database not found',
      failedFallback: 'Failed to load database',
    });
  } finally {
    loading = false;
  }
}

/** Create a new database. Returns the response (includes path + database fields). */
export async function createDatabase(
  name: string,
  folderPath?: string,
  columns?: ColumnDefRequest[],
): Promise<CreateDatabaseResponse | null> {
  loading = true;
  error = null;

  try {
    const response = await apiCreateDatabase(
      name,
      folderPath,
      columns?.length ? columns : undefined,
      workspaceRoot || undefined,
    );
    currentDatabase = response;
    currentDatabasePath = response.path;
    return response;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to create database';
    return null;
  } finally {
    loading = false;
  }
}

/** Add a column to the current database schema. */
export async function addColumn(
  dbPath: string,
  columnDef: ColumnDefRequest,
): Promise<HnotesDatabase | null> {
  try {
    const updated = await apiUpdateDatabase(dbPath, { add_columns: [columnDef] }, workspaceRoot || undefined);
    currentDatabase = updated;
    markEdited(dbPath);
    return updated;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to add column';
    return null;
  }
}

/** Delete a column from the database schema. */
export async function deleteColumn(
  dbPath: string,
  columnId: string,
): Promise<HnotesDatabase | null> {
  try {
    const updated = await apiUpdateDatabase(dbPath, { remove_columns: [columnId] }, workspaceRoot || undefined);
    currentDatabase = updated;
    markEdited(dbPath);
    return updated;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to delete column';
    return null;
  }
}

/** Update a single cell value. */
export async function updateCell(
  dbPath: string,
  rowId: string,
  columnId: string,
  value: unknown,
): Promise<void> {
  try {
    const updatedRow = await apiUpdateRow(dbPath, rowId, { [columnId]: value }, workspaceRoot || undefined);
    if (currentDatabase) {
      const idx = currentDatabase.rows.findIndex(r => r.id === rowId);
      if (idx !== -1) {
        currentDatabase.rows[idx] = updatedRow;
      }
      currentDatabase.updated_at = updatedRow.updated_at;
    }
    bumpDbRevision(dbPath);
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to update cell';
  }
}

/** Add a new row to the database. */
export async function addRow(dbPath: string): Promise<string | null> {
  try {
    const row = await apiCreateRow(dbPath, undefined, workspaceRoot || undefined);
    if (currentDatabase) {
      currentDatabase.rows.push(row);
    }
    bumpDbRevision(dbPath);
    return row.id;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to add row';
    return null;
  }
}

/** How long the message with Undo stays after deleting rows. */
const UNDO_MS = 10_000;

/** Delete rows, and offer to undo it. */
export async function deleteRows(dbPath: string, rowIds: string[]): Promise<boolean> {
  if (rowIds.length === 0) return false;
  const root = workspaceRoot || undefined;
  const places = new Map((currentDatabase?.rows ?? []).map((r, i) => [r.id, i]));
  let deleted: Awaited<ReturnType<typeof apiDeleteRows>>;
  try {
    deleted = await apiDeleteRows(dbPath, rowIds, root);
  } catch (err) {
    showToast(`Not deleted: ${err instanceof Error ? err.message : 'something went wrong'}`);
    return false;
  }
  const gone = new Set(deleted.map((r) => r.id));
  if (currentDatabase) {
    currentDatabase.rows = currentDatabase.rows.filter((r) => !gone.has(r.id));
  }
  bumpDbRevision(dbPath);

  showToast(deleted.length === 1 ? '1 row deleted' : `${deleted.length} rows deleted`, async () => {
    const restored = await apiRestoreRows(dbPath, deleted, root);
    // The same database may be open still, or again; its rows go back where
    // they were on screen.
    const isOpen = currentDatabasePath !== null && revisionKey(currentDatabasePath) === revisionKey(dbPath)
      && (workspaceRoot || undefined) === root;
    if (currentDatabase && isOpen) {
      const rows = currentDatabase.rows.filter((r) => !gone.has(r.id));
      for (const row of restored) {
        rows.splice(places.get(row.id) ?? rows.length, 0, row);
      }
      currentDatabase.rows = rows;
    }
    bumpDbRevision(dbPath);
  }, UNDO_MS);
  return true;
}

/** Reorder rows via drag-and-drop. */
export async function reorderRowsByIds(dbPath: string, rowIds: string[]): Promise<boolean> {
  try {
    await apiReorderRows(dbPath, rowIds, workspaceRoot || undefined);
    if (currentDatabase) {
      const rowMap = new Map(currentDatabase.rows.map(r => [r.id, r]));
      currentDatabase.rows = rowIds
        .map(id => rowMap.get(id))
        .filter((r): r is DatabaseRow => r !== undefined);
    }
    bumpDbRevision(dbPath);
    return true;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to reorder rows';
    return false;
  }
}

/** Update a column's name and/or options. */
export async function updateColumn(
  dbPath: string,
  columnId: string,
  patch: { name?: string; options?: string[] },
): Promise<HnotesDatabase | null> {
  try {
    const updated = await apiUpdateDatabase(
      dbPath,
      {
        ...(patch.name !== undefined && { rename_columns: { [columnId]: patch.name } }),
        ...(patch.options && { update_columns: { [columnId]: { options: patch.options } } }),
      },
      workspaceRoot || undefined,
    );
    currentDatabase = updated;
    markEdited(dbPath);
    return updated;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to update column';
    return null;
  }
}

/** Update a select/multi_select column's option list. */
export async function updateColumnOptions(
  dbPath: string,
  columnId: string,
  options: string[],
): Promise<HnotesDatabase | null> {
  try {
    const updated = await apiUpdateDatabase(
      dbPath,
      { update_columns: { [columnId]: { options } } },
      workspaceRoot || undefined,
    );
    currentDatabase = updated;
    markEdited(dbPath);
    return updated;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to update column options';
    return null;
  }
}

/** Put the columns in the order of `columnIds`. */
export async function reorderColumns(dbPath: string, columnIds: string[]): Promise<HnotesDatabase | null> {
  try {
    const updated = await apiUpdateDatabase(dbPath, { reorder_columns: columnIds }, workspaceRoot || undefined);
    currentDatabase = updated;
    markEdited(dbPath);
    return updated;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to move the column';
    return null;
  }
}

/** Set whether the rows count as tasks. */
export async function setCountsAsTasks(dbPath: string, tasks: boolean): Promise<HnotesDatabase | null> {
  try {
    const updated = await apiUpdateDatabase(dbPath, { tasks }, workspaceRoot || undefined);
    currentDatabase = updated;
    // Lists of tasks on screen follow it.
    bumpDbRevision(dbPath);
    return updated;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to change the database';
    return null;
  }
}

/** Update the database name. */
export async function updateDatabaseName(dbPath: string, name: string): Promise<HnotesDatabase | null> {
  try {
    const updated = await apiUpdateDatabase(dbPath, { name }, workspaceRoot || undefined);
    currentDatabase = updated;
    markEdited(dbPath);
    return updated;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to update database name';
    return null;
  }
}

/** Clear the database store state. */
export function clearDatabase(): void {
  currentDatabase = null;
  currentDatabasePath = null;
  currentView = 'table';
  loading = false;
  error = null;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  currentDatabase = null;
  currentDatabasePath = null;
  currentView = 'table';
  loading = false;
  error = null;
  workspaceRoot = '';
}
