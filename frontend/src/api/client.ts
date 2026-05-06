// hnotes-frontend API client
// Typed fetch functions for all backend endpoints
// Uses Vite dev proxy — no full URL needed, just /api/v1/...

import type {
  FileNode,
  TrashEntry,
  CreateNoteRequest,
  CreateNoteResponse,
  UpdateNoteRequest,
  UpdateNoteResponse,
  MoveRequest,
  MoveResponse,
  RestoreRequest,
  RestoreResponse,
  ApiError,
  TagCount,
  TagNote,
  BatchTrashResponse,
  BatchMoveResponse,
  AssetUploadResponse,
  AssetListResponse,
  PickDirectoryResponse,
  SearchResponse,
  ImportResponse,
  DatabaseSchema,
  DatabaseResponse,
  ListDatabasesResponse,
  CreateDatabaseRequest,
  UpdateDatabaseRequest,
  CreateRowRequest,
  UpdateRowRequest,
  ReorderRowsRequest,
  DatabaseRow,
} from '@app-types/index';

const API_BASE = '/api/v1';
const DEFAULT_TIMEOUT_MS = 10_000;

/** Custom error thrown for non-OK API responses */
class ApiRequestError extends Error {
  status: number;
  body: ApiError | null;

  constructor(status: number, body: ApiError | null, message?: string) {
    super(message ?? body?.error ?? `API error ${status}`);
    this.name = 'ApiRequestError';
    this.status = status;
    this.body = body;
  }
}

async function handleErrorResponse(response: Response): Promise<never> {
  let errorBody: ApiError | null = null;
  try {
    errorBody = await response.json();
  } catch {
    // Response body is not JSON
  }
  throw new ApiRequestError(response.status, errorBody);
}


async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const url = `${API_BASE}${path}`;
  const response = await fetchWithTimeout(url, {
    ...options,
    cache: 'no-store',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  if (!response.ok) {
    return handleErrorResponse(response);
  }

  // Handle 204 No Content
  if (response.status === 204) {
    return undefined as T;
  }

  // Try to parse JSON response; handle empty bodies gracefully
  const text = await response.text();
  if (!text.trim()) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

async function requestText(
  path: string,
  options: RequestInit = {},
): Promise<string> {
  const url = `${API_BASE}${path}`;
  const response = await fetchWithTimeout(url, options);

  if (!response.ok) {
    return handleErrorResponse(response);
  }

  return response.text();
}

async function requestStream(
  path: string,
  options: RequestInit = {},
): Promise<{ content: string; modified: number | null; banner: string | null; database: string | null }> {
  const url = `${API_BASE}${path}`;
  // Force no-cache to prevent stale X-Modified-Time from browser HTTP cache
  // (causes false 409 Conflict on OCC-protected saves)
  const response = await fetchWithTimeout(url, {
    ...options,
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response);
  }

  const content = await response.text();
  const modifiedHeader = response.headers.get('X-Modified-Time');
  const bannerHeader = response.headers.get('X-Banner');
  const databaseHeader = response.headers.get('X-Database');
  // P2-001: Guard against NaN from non-numeric header values
  const parsed = modifiedHeader ? parseInt(modifiedHeader, 10) : null;
  const modified = parsed !== null && Number.isNaN(parsed) ? null : parsed;

  // X-Banner header contains the relative path to the note's banner image
  // from YAML frontmatter. Omitted when no banner is set.
  // Guard: treat empty/whitespace-only banner headers as null (P1-001).
  const banner = bannerHeader && bannerHeader.trim() ? bannerHeader : null;

  // X-Database header contains the database ID when the note has a
  // database: frontmatter field. Omitted when no database is set.
  const database = databaseHeader && databaseHeader.trim() ? databaseHeader : null;

  return { content, modified, banner, database };
}

// ============================================================
// Health Check
// ============================================================

/** Check server health — returns "OK" on success */
export async function healthCheck(): Promise<string> {
  return requestText('/health');
}

// ============================================================
// System
// ============================================================

/** Open an OS-native directory picker dialog and return the selected path.
 *  Returns the absolute path to the chosen directory, or null if the user cancels. */
export async function pickDirectory(): Promise<string | null> {
  const response = await request<PickDirectoryResponse>('/system/pick-directory', {
    method: 'POST',
  });
  return response.path;
}

// ============================================================
// File Tree
// ============================================================

/** Get the full folder/file tree, optionally scoped to a workspace root */
export async function getFileTree(rootPath?: string): Promise<FileNode[]> {
  const path = rootPath ? `/files?root=${encodeURIComponent(rootPath)}` : '/files';
  return request<FileNode[]>(path);
}

// ============================================================
// Notes CRUD
// ============================================================

/** Read a note's content with modification time and banner path for optimistic concurrency.
 *  Returns content, modified timestamp, banner path (from X-Banner header),
 *  and database ID (from X-Database header).
 *  If root is provided, sends ?root= query parameter to scope the request. */
export async function getNote(
  path: string,
  root?: string,
): Promise<{ content: string; modified: number | null; banner: string | null; database: string | null }> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return requestStream(`/notes/${path.split('/').map(encodeURIComponent).join('/')}${query}`);
}

/** Create a new note or folder.
 *  If root is provided, sends ?root= query parameter. The data.path stays relative. */
export async function createNote(
  data: CreateNoteRequest,
  root?: string,
): Promise<CreateNoteResponse> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<CreateNoteResponse>(`/notes${query}`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Update a note's content (supports optimistic concurrency via expected_modified).
 *  If root is provided, sends ?root= query parameter. */
export async function updateNote(
  path: string,
  data: UpdateNoteRequest,
  root?: string,
): Promise<UpdateNoteResponse> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<UpdateNoteResponse>(`/notes/${path.split('/').map(encodeURIComponent).join('/')}${query}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Delete a note or folder (moves to trash).
 *  If root is provided, sends ?root= query parameter. */
export async function deleteNote(path: string, root?: string): Promise<TrashEntry> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<TrashEntry>(`/notes/${path.split('/').map(encodeURIComponent).join('/')}${query}`, {
    method: 'DELETE',
  });
}

// ============================================================
// Move / Rename
// ============================================================

/** Move or rename a note or folder.
 *  If root is provided, sends ?root= query parameter. old_path and new_path stay relative. */
export async function moveNote(data: MoveRequest, root?: string): Promise<MoveResponse> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<MoveResponse>(`/notes/move${query}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

// ============================================================
// Trash
// ============================================================

/** List all items in the trash */
export async function listTrash(): Promise<TrashEntry[]> {
  return request<TrashEntry[]>('/trash');
}

/** Restore an item from trash */
export async function restoreFromTrash(
  data: RestoreRequest,
): Promise<RestoreResponse> {
  return request<RestoreResponse>('/trash/restore', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Permanently delete all trash contents */
export async function emptyTrash(): Promise<void> {
  return request<void>('/trash/empty', {
    method: 'DELETE',
  });
}

// ============================================================
// Tags
// ============================================================

/** Get all tags with note counts. Optionally scoped to a workspace root. */
export async function getTags(root?: string): Promise<TagCount[]> {
  const path = root
    ? `/tags?root=${encodeURIComponent(root)}`
    : '/tags';
  return request<TagCount[]>(path);
}

/** Get notes for a specific tag. Optionally scoped to a workspace root. */
export async function getTagNotes(tag: string, root?: string): Promise<TagNote[]> {
  let path = `/tags/${encodeURIComponent(tag)}`;
  if (root) {
    path += `?root=${encodeURIComponent(root)}`;
  }
  return request<TagNote[]>(path);
}

// ============================================================
// Batch Operations
// ============================================================

/** Move multiple items to trash in a single request.
 *  Returns lists of succeeded and failed items. */
export async function batchTrash(
  paths: string[],
  root?: string,
): Promise<BatchTrashResponse> {
  const path = root ? `/batch/trash?root=${encodeURIComponent(root)}` : '/batch/trash';
  return request<BatchTrashResponse>(path, {
    method: 'POST',
    body: JSON.stringify({ paths }),
  });
}

/** Move multiple items to a destination folder in a single request.
 *  Returns lists of succeeded and failed items. */
export async function batchMove(
  paths: string[],
  destination: string,
  root?: string,
): Promise<BatchMoveResponse> {
  const path = root ? `/batch/move?root=${encodeURIComponent(root)}` : '/batch/move';
  return request<BatchMoveResponse>(path, {
    method: 'POST',
    body: JSON.stringify({ paths, destination }),
  });
}

export { ApiRequestError };

// ============================================================
// Asset Upload & Listing
// ============================================================

/** Upload an image file to the workspace's `.assets/images/` directory.
 *  The file is copied to the backend and a relative path is returned
 *  that can be used directly in the `banner` frontmatter field.
 *  Supported types: JPEG, PNG, GIF, WebP, SVG (max 10 MB).
 *  If a file with the same name already exists, a numeric suffix is appended. */
export async function uploadAsset(
  file: File,
  root?: string,
): Promise<AssetUploadResponse> {
  const path = root
    ? `/assets/upload?root=${encodeURIComponent(root)}`
    : '/assets/upload';

  const formData = new FormData();
  formData.append('file', file);

  const url = `${API_BASE}${path}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    body: formData,
    // Do NOT set Content-Type header — the browser sets it automatically
    // with the correct multipart/form-data boundary
  });

  if (!response.ok) {
    return handleErrorResponse(response);
  }

  return response.json() as Promise<AssetUploadResponse>;
}

/** List image assets in the workspace's `.assets/images/` directory.
 *  Returns entries with relative paths, filenames, and sizes.
 *  Only files with supported image extensions are included. */
export async function listAssets(
  root?: string,
): Promise<AssetListResponse> {
  const path = root
    ? `/assets/list?root=${encodeURIComponent(root)}`
    : '/assets/list';
  return request<AssetListResponse>(path);
}

// ============================================================
// Search
// ============================================================

/** Full-text search across all notes in the workspace.
 *  Returns ranked results with highlighted snippets.
 *  Empty query returns 400 Bad Request — caller should guard against empty input.
 *  If root is provided, sends ?root= query parameter to scope results. */
export async function searchNotes(
  query: string,
  root?: string,
): Promise<SearchResponse> {
  const params = new URLSearchParams({ q: query });
  if (root) {
    params.set('root', root);
  }
  return request<SearchResponse>(`/search?${params.toString()}`);
}

// ============================================================
// Import
// ============================================================

/** Import files into the workspace under a target folder.
 *  Sends multipart/form-data with target_path + file parts.
 *  Each file's `webkitRelativePath` (if available) is sent as the filename
 *  to preserve directory structure. Otherwise the file's name is used.
 *  Returns a list of imported and failed entries. */
export async function importNotes(
  files: File[],
  targetPath: string,
  root?: string,
): Promise<ImportResponse> {
  const path = root
    ? `/notes/import?root=${encodeURIComponent(root)}`
    : '/notes/import';

  const formData = new FormData();
  formData.append('target_path', targetPath);

  for (const file of files) {
    const fwp = file as File & { _relativePath?: string; webkitRelativePath?: string };
    // new File() constructor resets webkitRelativePath to "" — use _relativePath
    // (set by readFilesFromDataTransfer) first, then fall back to webkitRelativePath
    // from directory picks, then file.name. The ?? operator ensures empty-string
    // webkitRelativePath doesn't silently skip to file.name.
    const relativePath = (fwp._relativePath ?? fwp.webkitRelativePath) || file.name;
    formData.append('file', file, relativePath);
  }

  const url = `${API_BASE}${path}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    body: formData,
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response);
  }

  return response.json() as Promise<ImportResponse>;
}

/** Export workspace or a subfolder/note as a ZIP archive of markdown files.
 *  Calls GET /api/v1/notes/export?format=zip&root=<root>&path=<path>
 *  Returns a Blob containing the ZIP data.
 *  @param root Optional workspace root path for scoping
 *  @param path Optional path within the workspace to scope the export.
 *              If a directory, exports all .md files under it.
 *              If a file, exports just that file in a ZIP. */
export async function exportWorkspace(root?: string, path?: string): Promise<Blob> {
  const params = new URLSearchParams({ format: 'zip' });
  if (root) {
    params.set('root', root);
  }
  if (path) {
    params.set('path', path);
  }

  const url = `${API_BASE}/notes/export?${params.toString()}`;
  const response = await fetchWithTimeout(url, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response);
  }

  return response.blob();
}

/** Export a single note as raw markdown.
 *  Calls GET /api/v1/notes/export?format=md&root=<root>&path=<path>
 *  Returns a string containing the markdown content.
 *  @param path The path of the note within the workspace (required)
 *  @param root Optional workspace root path for scoping */
export async function exportNote(path: string, root?: string): Promise<string> {
  const params = new URLSearchParams({ format: 'md', path });
  if (root) {
    params.set('root', root);
  }

  const url = `${API_BASE}/notes/export?${params.toString()}`;
  const response = await fetchWithTimeout(url, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response);
  }

  return response.text();
}

// ============================================================
// Databases
// ============================================================

/** List all databases in the workspace. Optionally scoped to a workspace root. */
export async function listDatabases(root?: string): Promise<DatabaseSchema[]> {
  const path = root
    ? `/databases?root=${encodeURIComponent(root)}`
    : '/databases';
  const result = await request<ListDatabasesResponse>(path);
  return result.databases;
}

/** Create a new database with the given name and optional column definitions.
 *  Returns the created database schema. */
export async function createDatabase(
  name: string,
  columns?: CreateDatabaseRequest['columns'],
  root?: string,
): Promise<DatabaseSchema> {
  const path = root
    ? `/databases?root=${encodeURIComponent(root)}`
    : '/databases';
  const body: CreateDatabaseRequest = { name };
  if (columns) {
    body.columns = columns;
  }
  return request<DatabaseSchema>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Get a database's schema and data. Optionally scoped to a workspace root. */
export async function getDatabase(id: string, root?: string): Promise<DatabaseResponse> {
  const path = root
    ? `/databases/${encodeURIComponent(id)}?root=${encodeURIComponent(root)}`
    : `/databases/${encodeURIComponent(id)}`;
  return request<DatabaseResponse>(path);
}

/** Update a database's schema (add/rename/remove/reorder columns, etc.).
 *  Returns the updated schema. */
export async function updateDatabase(
  id: string,
  updates: UpdateDatabaseRequest,
  root?: string,
): Promise<DatabaseSchema> {
  const path = root
    ? `/databases/${encodeURIComponent(id)}?root=${encodeURIComponent(root)}`
    : `/databases/${encodeURIComponent(id)}`;
  return request<DatabaseSchema>(path, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
}

/** Delete a database and its data. Optionally scoped to a workspace root. */
export async function deleteDatabase(id: string, root?: string): Promise<void> {
  const path = root
    ? `/databases/${encodeURIComponent(id)}?root=${encodeURIComponent(root)}`
    : `/databases/${encodeURIComponent(id)}`;
  return request<void>(path, {
    method: 'DELETE',
  });
}

/** Create a new row in a database. Optionally scoped to a workspace root. */
export async function createRow(
  dbId: string,
  fields?: Record<string, unknown>,
  root?: string,
): Promise<DatabaseRow> {
  const path = root
    ? `/databases/${encodeURIComponent(dbId)}/rows?root=${encodeURIComponent(root)}`
    : `/databases/${encodeURIComponent(dbId)}/rows`;
  const body: CreateRowRequest = {};
  if (fields) {
    body.fields = fields;
  }
  return request<DatabaseRow>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Update a row's field values. Optionally scoped to a workspace root. */
export async function updateRow(
  dbId: string,
  rowId: string,
  fields: Record<string, unknown>,
  root?: string,
): Promise<DatabaseRow> {
  const path = root
    ? `/databases/${encodeURIComponent(dbId)}/rows/${encodeURIComponent(rowId)}?root=${encodeURIComponent(root)}`
    : `/databases/${encodeURIComponent(dbId)}/rows/${encodeURIComponent(rowId)}`;
  const body: UpdateRowRequest = { fields };
  return request<DatabaseRow>(path, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

/** Delete a row from a database. Optionally scoped to a workspace root. */
export async function deleteRow(
  dbId: string,
  rowId: string,
  root?: string,
): Promise<void> {
  const path = root
    ? `/databases/${encodeURIComponent(dbId)}/rows/${encodeURIComponent(rowId)}?root=${encodeURIComponent(root)}`
    : `/databases/${encodeURIComponent(dbId)}/rows/${encodeURIComponent(rowId)}`;
  return request<void>(path, {
    method: 'DELETE',
  });
}

/** Reorder rows in a database. Optionally scoped to a workspace root. */
export async function reorderRows(
  dbId: string,
  rowIds: string[],
  root?: string,
): Promise<void> {
  const path = root
    ? `/databases/${encodeURIComponent(dbId)}/reorder?root=${encodeURIComponent(root)}`
    : `/databases/${encodeURIComponent(dbId)}/reorder`;
  const body: ReorderRowsRequest = { row_ids: rowIds };
  return request<void>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
