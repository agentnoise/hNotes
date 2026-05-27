// hnotes-frontend API client
// Typed fetch functions for all backend endpoints
// Uses Vite dev proxy — no full URL needed, just /api/v1/...
//
// All requests carry `credentials: 'same-origin'` so the `hnotes_session`
// HttpOnly cookie round-trips. A 401 anywhere outside the /auth/* endpoints
// is treated as "session expired" and drops the user to the lock screen via
// `triggerLockScreen()` on the auth store; /auth/login + /auth/change-pincode
// 401s are intentional "wrong pin" responses that the calling component
// surfaces locally instead.

import { triggerLockScreen } from '@stores/auth.svelte';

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
  ListDirectoryResponse,
  CreateDirectoryResponse,
  SearchResponse,
  ImportResponse,
  HnotesDatabase,
  CreateDatabaseResponse,
  CreateDatabaseRequest,
  CreateWhiteboardRequest,
  CreateWhiteboardResponse,
  WhiteboardData,
  CreateDiagramRequest,
  CreateDiagramResponse,
  DiagramData,
  UpdateDatabaseRequest,
  CreateRowRequest,
  UpdateRowRequest,
  ReorderRowsRequest,
  DatabaseRow,
  DbQueryRequest,
  DbQueryResponse,
  ListTemplatesResponse,
  CreateTemplateRequest,
  CreateTemplateResponse,
  InstantiateTemplateRequest,
  InstantiateTemplateResponse,
  IconsMap,
  IconEntry,
  SetIconRequest,
  EmojiSetSummary,
  EmojiSet,
  CreateEmojiSetRequest,
  UpdateEmojiSetRequest,
  ListApiKeysResponse,
  CreateApiKeyRequest,
  CreateApiKeyResponse,
  ListPluginsResponse,
  PluginDetailResponse,
  PluginSummary,
  AuthStatusResponse,
  LoginRequest,
  SetupPincodeRequest,
  ChangePincodeRequest,
  AuthResponse,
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

/** True for /auth/* endpoint paths whose 401s carry "wrong pin / wrong current
 *  pin" semantics rather than "session expired". These must NOT trigger the
 *  global lock screen — the calling form surfaces the error itself. */
function isAuthEndpoint(url: string): boolean {
  return url.includes(`${API_BASE}/auth/`);
}

async function handleErrorResponse(response: Response, url: string): Promise<never> {
  // Global session-expiry handler. Any 401 from a non-/auth/* endpoint means
  // the session cookie is missing or invalid → flip the auth store so the
  // LockScreen overlay appears and the request's caller still sees the error.
  if (response.status === 401 && !isAuthEndpoint(url)) {
    triggerLockScreen();
  }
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
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      signal: controller.signal,
    });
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
    return handleErrorResponse(response, url);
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
    return handleErrorResponse(response, url);
  }

  return response.text();
}

async function requestStream(
  path: string,
  options: RequestInit = {},
): Promise<{ content: string; modified: number | null; banner: string | null }> {
  const url = `${API_BASE}${path}`;
  // Force no-cache to prevent stale X-Modified-Time from browser HTTP cache
  // (causes false 409 Conflict on OCC-protected saves)
  const response = await fetchWithTimeout(url, {
    ...options,
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response, url);
  }

  const content = await response.text();
  const modifiedHeader = response.headers.get('X-Modified-Time');
  const bannerHeader = response.headers.get('X-Banner');
  // P2-001: Guard against NaN from non-numeric header values
  const parsed = modifiedHeader ? parseInt(modifiedHeader, 10) : null;
  const modified = parsed !== null && Number.isNaN(parsed) ? null : parsed;

  // X-Banner header contains the relative path to the note's banner image
  // from YAML frontmatter. Omitted when no banner is set.
  // Guard: treat empty/whitespace-only banner headers as null (P1-001).
  const banner = bannerHeader && bannerHeader.trim() ? bannerHeader : null;

  return { content, modified, banner };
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

/** List the contents of a directory on the **backend's** filesystem.
 *  When `path` is omitted, the backend defaults to its $HOME (or /). */
export async function listDirectory(path?: string): Promise<ListDirectoryResponse> {
  const qs = path ? `?path=${encodeURIComponent(path)}` : '';
  return request<ListDirectoryResponse>(`/system/list-directory${qs}`);
}

/** Create a single-segment subdirectory inside `parent` on the backend. */
export async function createDirectory(parent: string, name: string): Promise<CreateDirectoryResponse> {
  return request<CreateDirectoryResponse>('/system/create-directory', {
    method: 'POST',
    body: JSON.stringify({ parent, name }),
  });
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
 *  Returns content, modified timestamp, and banner path (from X-Banner header).
 *  If root is provided, sends ?root= query parameter to scope the request. */
export async function getNote(
  path: string,
  root?: string,
): Promise<{ content: string; modified: number | null; banner: string | null }> {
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
export async function listTrash(root?: string): Promise<TrashEntry[]> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<TrashEntry[]>(`/trash${query}`);
}

/** Restore an item from trash */
export async function restoreFromTrash(
  data: RestoreRequest,
  root?: string,
): Promise<RestoreResponse> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<RestoreResponse>(`/trash/restore${query}`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Permanently delete all trash contents */
export async function emptyTrash(root?: string): Promise<void> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<void>(`/trash/empty${query}`, {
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
    return handleErrorResponse(response, url);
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
    return handleErrorResponse(response, url);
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
    return handleErrorResponse(response, url);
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
    return handleErrorResponse(response, url);
  }

  return response.text();
}

// ============================================================
// Databases
// ============================================================

/** Encode a database path for use in URL segments.
 *  Each path component is individually encoded, preserving the '/' separators. */
function encodeDbPath(dbPath: string): string {
  return dbPath.split('/').map(encodeURIComponent).join('/');
}

/** Build the base URL for a database path with optional root scoping. */
function dbUrl(dbPath: string, root?: string): string {
  const encoded = encodeDbPath(dbPath);
  return root
    ? `/databases/${encoded}?root=${encodeURIComponent(root)}`
    : `/databases/${encoded}`;
}

/** Create a new database with the given name.
 *  Returns the created database plus its file path (without .hnotesdb extension). */
export async function createDatabase(
  name: string,
  folderPath?: string,
  columns?: CreateDatabaseRequest['columns'],
  root?: string,
): Promise<CreateDatabaseResponse> {
  const url = root
    ? `/databases?root=${encodeURIComponent(root)}`
    : '/databases';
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
  const url = root
    ? `${dbUrl(dbPath)}/rows?root=${encodeURIComponent(root)}`
    : `${dbUrl(dbPath)}/rows`;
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
  const url = root
    ? `${dbUrl(dbPath)}/rows/${encodeURIComponent(rowId)}?root=${encodeURIComponent(root)}`
    : `${dbUrl(dbPath)}/rows/${encodeURIComponent(rowId)}`;
  return request<DatabaseRow>(url, {
    method: 'PUT',
    body: JSON.stringify({ fields } as UpdateRowRequest),
  });
}

/** Delete a row from a database. Optionally scoped to a workspace root. */
export async function deleteRow(
  dbPath: string,
  rowId: string,
  root?: string,
): Promise<void> {
  const url = root
    ? `${dbUrl(dbPath)}/rows/${encodeURIComponent(rowId)}?root=${encodeURIComponent(root)}`
    : `${dbUrl(dbPath)}/rows/${encodeURIComponent(rowId)}`;
  return request<void>(url, { method: 'DELETE' });
}

/** Reorder rows in a database. Optionally scoped to a workspace root. */
export async function reorderRows(
  dbPath: string,
  rowIds: string[],
  root?: string,
): Promise<void> {
  const url = root
    ? `${dbUrl(dbPath)}/reorder?root=${encodeURIComponent(root)}`
    : `${dbUrl(dbPath)}/reorder`;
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
  const url = root
    ? `${dbUrl(dbPath)}/query?root=${encodeURIComponent(root)}`
    : `${dbUrl(dbPath)}/query`;
  const body: DbQueryRequest = { sql };
  if (opts?.from && opts.from.length > 0) body.from = opts.from;
  if (opts?.onMissing) body.on_missing = opts.onMissing;
  return request<DbQueryResponse>(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

// ============================================================
// Whiteboards (.whiteboard / Fabric.js)
// ============================================================

/** Encode a whiteboard file path for URL use, preserving '/' separators.
 *  The path includes the .whiteboard extension. */
function encodeWhiteboardPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** Build the URL for a whiteboard path with optional root scoping. */
function whiteboardUrl(path: string, root?: string): string {
  const encoded = encodeWhiteboardPath(path);
  return root
    ? `/whiteboards/${encoded}?root=${encodeURIComponent(root)}`
    : `/whiteboards/${encoded}`;
}

/** Create a new .whiteboard file. Returns its relative path (with extension). */
export async function createWhiteboard(
  name?: string,
  parentPath?: string,
  root?: string,
): Promise<CreateWhiteboardResponse> {
  const url = root
    ? `/whiteboards?root=${encodeURIComponent(root)}`
    : '/whiteboards';
  const body: CreateWhiteboardRequest = {};
  if (name) body.name = name;
  if (parentPath) body.parent_path = parentPath;
  return request<CreateWhiteboardResponse>(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Get a whiteboard's JSON content by its file path (with .whiteboard extension). */
export async function getWhiteboard(
  path: string,
  root?: string,
): Promise<WhiteboardData> {
  return request<WhiteboardData>(whiteboardUrl(path, root));
}

/** Overwrite a whiteboard with new JSON. `data` is the full document as a
 *  JSON string; the backend validates it parses with kind:"whiteboard". */
export async function updateWhiteboard(
  path: string,
  data: string,
  root?: string,
): Promise<void> {
  return request<void>(whiteboardUrl(path, root), {
    method: 'PUT',
    body: JSON.stringify({ data }),
  });
}

// ============================================================
// Diagrams (.diagram / Svelte Flow)
// ============================================================

/** Encode a diagram file path for URL use, preserving '/' separators.
 *  The path includes the .diagram extension. */
function encodeDiagramPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** Build the URL for a diagram path with optional root scoping. */
function diagramUrl(path: string, root?: string): string {
  const encoded = encodeDiagramPath(path);
  return root
    ? `/diagrams/${encoded}?root=${encodeURIComponent(root)}`
    : `/diagrams/${encoded}`;
}

/** Create a new .diagram file. Returns its relative path (with extension). */
export async function createDiagram(
  name?: string,
  parentPath?: string,
  root?: string,
): Promise<CreateDiagramResponse> {
  const url = root
    ? `/diagrams?root=${encodeURIComponent(root)}`
    : '/diagrams';
  const body: CreateDiagramRequest = {};
  if (name) body.name = name;
  if (parentPath) body.parent_path = parentPath;
  return request<CreateDiagramResponse>(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Get a diagram's JSON content by its file path (with .diagram extension). */
export async function getDiagram(
  path: string,
  root?: string,
): Promise<DiagramData> {
  return request<DiagramData>(diagramUrl(path, root));
}

/** Overwrite a diagram with new JSON. `data` is the full document as a
 *  JSON string; the backend validates it parses with kind:"diagram". */
export async function updateDiagram(
  path: string,
  data: string,
  root?: string,
): Promise<void> {
  return request<void>(diagramUrl(path, root), {
    method: 'PUT',
    body: JSON.stringify({ data }),
  });
}

// ============================================================
// Template API
// ============================================================

/** List all templates, optionally scoped to a workspace root. */
export async function listTemplates(root?: string): Promise<ListTemplatesResponse> {
  const url = root
    ? `/templates?root=${encodeURIComponent(root)}`
    : '/templates';
  return request<ListTemplatesResponse>(url);
}

/** Create a template from an existing note, database, or folder.
 *  Returns the created template metadata. */
export async function createTemplate(
  sourcePath: string,
  sourceType: 'note' | 'database' | 'folder',
  root?: string,
): Promise<CreateTemplateResponse> {
  const url = root
    ? `/templates?root=${encodeURIComponent(root)}`
    : '/templates';
  return request<CreateTemplateResponse>(url, {
    method: 'POST',
    body: JSON.stringify({
      source_path: sourcePath,
      source_type: sourceType,
    } as CreateTemplateRequest),
  });
}

/** Delete a template by its path. Template deletion is permanent (no trash). */
export async function deleteTemplate(templatePath: string, root?: string): Promise<void> {
  const encoded = templatePath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  const url = root
    ? `/templates/${encoded}?root=${encodeURIComponent(root)}`
    : `/templates/${encoded}`;
  return request<void>(url, { method: 'DELETE' });
}

/** Instantiate a template — creates a new note, database, or folder from a template.
 *  Returns the path of the newly created item. */
export async function instantiateTemplate(
  data: InstantiateTemplateRequest,
  root?: string,
): Promise<InstantiateTemplateResponse> {
  const url = root
    ? `/templates/instantiate?root=${encodeURIComponent(root)}`
    : '/templates/instantiate';
  return request<InstantiateTemplateResponse>(url, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

// ============================================================
// Icons
// ============================================================

/** Encode a file tree path for use in icon URL segments.
 *  Each path component is individually encoded, preserving '/' separators. */
function encodeIconPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** Get all icon mappings as a flat path→emoji map. */
export async function getIcons(root?: string): Promise<IconsMap> {
  const url = root ? `/icons?root=${encodeURIComponent(root)}` : '/icons';
  return request<IconsMap>(url);
}

/** Set or remove an icon for a path.
 *  Set icon to a string to assign it, or null to remove it.
 *  Returns the updated IconEntry. */
export async function setIcon(
  path: string,
  icon: string | null,
  root?: string,
): Promise<IconEntry> {
  const encoded = encodeIconPath(path);
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<IconEntry>(`/icons/${encoded}${query}`, {
    method: 'PUT',
    body: JSON.stringify({ icon } as SetIconRequest),
  });
}

/** Remove an icon for a path. */
export async function removeIcon(path: string, root?: string): Promise<void> {
  const encoded = encodeIconPath(path);
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<void>(`/icons/${encoded}${query}`, {
    method: 'DELETE',
  });
}

// ============================================================
// Emoji Sets
// ============================================================

/** List all emoji sets (summaries). Includes the default set. */
export async function listEmojiSets(root?: string): Promise<EmojiSetSummary[]> {
  const url = root ? `/emoji-sets?root=${encodeURIComponent(root)}` : '/emoji-sets';
  return request<EmojiSetSummary[]>(url);
}

/** Get a full emoji set by ID. The "default" set is always available. */
export async function getEmojiSet(id: string, root?: string): Promise<EmojiSet> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<EmojiSet>(`/emoji-sets/${encodeURIComponent(id)}${query}`);
}

/** Create a custom emoji set. ID "default" is reserved. */
export async function createEmojiSet(
  data: CreateEmojiSetRequest,
  root?: string,
): Promise<EmojiSet> {
  const url = root ? `/emoji-sets?root=${encodeURIComponent(root)}` : '/emoji-sets';
  return request<EmojiSet>(url, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Update a custom emoji set (name and/or groups). Cannot update "default". */
export async function updateEmojiSet(
  id: string,
  data: UpdateEmojiSetRequest,
  root?: string,
): Promise<EmojiSet> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<EmojiSet>(`/emoji-sets/${encodeURIComponent(id)}${query}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Delete a custom emoji set. Cannot delete "default". */
export async function deleteEmojiSet(id: string, root?: string): Promise<void> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<void>(`/emoji-sets/${encodeURIComponent(id)}${query}`, {
    method: 'DELETE',
  });
}

// ============================================================
// API Keys
// ============================================================

/** List all API keys (masked). Requires admin permission. */
export async function listApiKeys(root?: string): Promise<ListApiKeysResponse> {
  const url = root ? `/api-keys?root=${encodeURIComponent(root)}` : '/api-keys';
  return request<ListApiKeysResponse>(url);
}

/** Create a new API key. The raw key is returned once and cannot be retrieved again. */
export async function createApiKey(
  data: CreateApiKeyRequest,
  root?: string,
): Promise<CreateApiKeyResponse> {
  const url = root ? `/api-keys?root=${encodeURIComponent(root)}` : '/api-keys';
  return request<CreateApiKeyResponse>(url, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Revoke (delete) an API key by ID. Requires admin permission. */
export async function deleteApiKey(id: string, root?: string): Promise<void> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<void>(`/api-keys/${encodeURIComponent(id)}${query}`, {
    method: 'DELETE',
  });
}

// ============================================================
// Auth (pincode + session)
// ============================================================

/** Get auth status — whether a pincode has been set on this server.
 *  Always accessible (no auth required). */
export async function getAuthStatus(): Promise<AuthStatusResponse> {
  return request<AuthStatusResponse>('/auth/status');
}

/** Set the initial pincode on first run. Fails with 400 if already set.
 *  On success the response sets an `hnotes_session` HttpOnly cookie. */
export async function setupPincode(pin: string): Promise<AuthResponse> {
  const body: SetupPincodeRequest = { pin };
  return request<AuthResponse>('/auth/setup', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Verify a pincode and start a session. 401 on wrong pin.
 *  `remember` extends the session cookie to `session_max_age_hours`
 *  (default 30 days). */
export async function login(pin: string, remember: boolean = false): Promise<AuthResponse> {
  const body: LoginRequest = { pin, remember };
  return request<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** End the current session — clears the cookie server-side and on the client. */
export async function logout(): Promise<AuthResponse> {
  return request<AuthResponse>('/auth/logout', {
    method: 'POST',
  });
}

/** Change the pincode. Requires the current pincode and a valid session. */
export async function changePincode(currentPin: string, newPin: string): Promise<AuthResponse> {
  const body: ChangePincodeRequest = { current_pin: currentPin, new_pin: newPin };
  return request<AuthResponse>('/auth/change-pincode', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

// ============================================================
// Plugins
// ============================================================

/** List all installed plugins with status. */
export async function listPlugins(root?: string): Promise<ListPluginsResponse> {
  const url = root ? `/plugins?root=${encodeURIComponent(root)}` : '/plugins';
  return request<ListPluginsResponse>(url);
}

/** Get detailed info about a specific plugin including settings. */
export async function getPluginDetail(pluginId: string, root?: string): Promise<PluginDetailResponse> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<PluginDetailResponse>(`/plugins/${encodeURIComponent(pluginId)}${query}`);
}

/** Upload a plugin ZIP file for installation. */
export async function uploadPlugin(file: File, root?: string): Promise<PluginSummary> {
  const path = root ? `/plugins?root=${encodeURIComponent(root)}` : '/plugins';
  const formData = new FormData();
  formData.append('file', file);

  const url = `${API_BASE}${path}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    body: formData,
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response, url);
  }

  return response.json() as Promise<PluginSummary>;
}

/** Enable a plugin (loads WASM if present). */
export async function enablePlugin(pluginId: string, root?: string): Promise<PluginSummary> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<PluginSummary>(`/plugins/${encodeURIComponent(pluginId)}/enable${query}`, {
    method: 'PUT',
  });
}

/** Disable a plugin (unloads WASM). */
export async function disablePlugin(pluginId: string, root?: string): Promise<PluginSummary> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<PluginSummary>(`/plugins/${encodeURIComponent(pluginId)}/disable${query}`, {
    method: 'PUT',
  });
}

/** Remove (delete) a plugin by ID. */
export async function deletePlugin(pluginId: string, root?: string): Promise<void> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<void>(`/plugins/${encodeURIComponent(pluginId)}${query}`, {
    method: 'DELETE',
  });
}

/** Get plugin settings. */
export async function getPluginSettings(pluginId: string, root?: string): Promise<Record<string, string>> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<Record<string, string>>(`/plugins/${encodeURIComponent(pluginId)}/settings${query}`);
}

/** Update plugin settings. */
export async function updatePluginSettings(
  pluginId: string,
  settings: Record<string, string>,
  root?: string,
): Promise<void> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<void>(`/plugins/${encodeURIComponent(pluginId)}/settings${query}`, {
    method: 'PUT',
    body: JSON.stringify({ settings }),
  });
}
