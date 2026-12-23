// Database surface: CRUD on databases + row operations + embed-style SQL queries.

import { rootQuery, encodePathSegments } from './url';
import { request } from './http';
import type {
  TrashEntry,
  HnotesDatabase,
  CreateDatabaseResponse,
  CreateDatabaseRequest,
  UpdateDatabaseRequest,
  CreateRowRequest,
  UpdateRowRequest,
  ReorderRowsRequest,
  DatabaseRow,
  DeletedRow,
  DbQueryRequest,
  DbQueryResponse,
} from '@app-types/index';

/** Build the base URL for a database path with optional root scoping. */
function dbUrl(dbPath: string, root?: string): string {
  return `/databases/${encodePathSegments(dbPath)}${rootQuery(root)}`;
}

/** Create a new database with the given name.
 *  Returns the created database plus its file path (without .hnotesdb extension). */
export async function createDatabase(
  name: string,
  folderPath?: string,
  columns?: CreateDatabaseRequest['columns'],
  root?: string,
): Promise<CreateDatabaseResponse> {
  const url = `/databases${rootQuery(root)}`;
  const body: CreateDatabaseRequest = { name };
  if (folderPath) body.path = folderPath;
  if (columns?.length) body.columns = columns;
  return request<CreateDatabaseResponse>(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Get a database by its file path. Optionally scoped to a workspace root. */
export async function getDatabase(dbPath: string, root?: string): Promise<HnotesDatabase> {
  return request<HnotesDatabase>(dbUrl(dbPath, root));
}

/** Update a database's schema (add/rename/remove/reorder columns, name, etc.).
 *  Returns the updated database. */
export async function updateDatabase(
  dbPath: string,
  updates: UpdateDatabaseRequest,
  root?: string,
): Promise<HnotesDatabase> {
  return request<HnotesDatabase>(dbUrl(dbPath, root), {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
}

/** Delete a database file (moves to trash). Optionally scoped to a workspace root.
 *  Returns a TrashEntry for undo support. */
export async function deleteDatabase(dbPath: string, root?: string): Promise<TrashEntry> {
  return request<TrashEntry>(dbUrl(dbPath, root), {
    method: 'DELETE',
  });
}

/** Create a new row in a database. Optionally scoped to a workspace root. */
export async function createRow(
  dbPath: string,
  fields?: Record<string, unknown>,
  root?: string,
): Promise<DatabaseRow> {
  const url = `${dbUrl(dbPath)}/rows${rootQuery(root)}`;
  const body: CreateRowRequest = {};
  if (fields) body.fields = fields;
  return request<DatabaseRow>(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Update a row's field values. Optionally scoped to a workspace root. */
export async function updateRow(
  dbPath: string,
  rowId: string,
  fields: Record<string, unknown>,
  root?: string,
): Promise<DatabaseRow> {
  const url = `${dbUrl(dbPath)}/rows/${encodeURIComponent(rowId)}${rootQuery(root)}`;
  return request<DatabaseRow>(url, {
    method: 'PUT',
    body: JSON.stringify({ fields } as UpdateRowRequest),
  });
}

/** Delete rows, all or none. Returns them, for `restoreRows`. */
export async function deleteRows(dbPath: string, rowIds: string[], root?: string): Promise<DeletedRow[]> {
  const url = `${dbUrl(dbPath)}/rows/delete${rootQuery(root)}`;
  const body = JSON.stringify({ row_ids: rowIds });
  return (await request<{ rows: DeletedRow[] }>(url, { method: 'POST', body })).rows;
}

/** Put deleted rows back as they were. */
export async function restoreRows(dbPath: string, rows: DeletedRow[], root?: string): Promise<DatabaseRow[]> {
  const url = `${dbUrl(dbPath)}/rows/restore${rootQuery(root)}`;
  const body = JSON.stringify({ rows });
  return (await request<{ rows: DatabaseRow[] }>(url, { method: 'POST', body })).rows;
}

/** Reorder rows in a database. Optionally scoped to a workspace root. */
export async function reorderRows(
  dbPath: string,
  rowIds: string[],
  root?: string,
): Promise<void> {
  const url = `${dbUrl(dbPath)}/reorder${rootQuery(root)}`;
  return request<void>(url, {
    method: 'POST',
    body: JSON.stringify({ row_ids: rowIds } as ReorderRowsRequest),
  });
}

/* Run an embed-style SQL query against one or more databases.
 *
 *  - Single-source (default): pass dbPath only. The backend validates the
 *    SQL is a single SELECT, decides whether the result is editable, and (for
 *    editable named-column projections) injects _row_id as the first column.
 *  - Multi-source: pass `from` with the user's at-from entries (literal paths
 *    or globs). The backend expands them, runs the SQL against every match
 *    (resolving bracketed names per database), and unions rows. Results are
 *    never editable; rows carry _db_path as the first cell.
 *
 *  dbPath is still required by the URL (positional anchor — typically the
 *  user's first at-from entry); it's ignored when `from` is non-empty. */
export async function queryDatabase(
  dbPath: string,
  sql: string,
  root?: string,
  opts?: { from?: string[]; onMissing?: 'skip' | 'error' },
): Promise<DbQueryResponse> {
  const url = `${dbUrl(dbPath)}/query${rootQuery(root)}`;
  const body: DbQueryRequest = { sql };
  if (opts?.from && opts.from.length > 0) body.from = opts.from;
  if (opts?.onMissing) body.on_missing = opts.onMissing;
  return request<DbQueryResponse>(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
