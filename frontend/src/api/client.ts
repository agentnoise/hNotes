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
import { rootQuery, encodePathSegments } from './url';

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
/** Prefix for endpoints whose 401s are the calling form's responsibility,
 *  not "session expired". Computed once so the path-prefix check below
 *  doesn't reconstruct it on every request. */
const AUTH_PREFIX = `${API_BASE}/auth/`;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_DELAY_MS = 200;

/** Per-request knobs for the fetch wrapper.
 *  All fields are optional; omit to inherit the defaults (10s timeout,
 *  no retries). Pass on individual `request<T>()` calls when a specific
 *  endpoint needs longer than the global default (AI streaming,
 *  asset uploads) or warrants automatic retry on transient failure
 *  (idempotent reads behind a flaky network). */
export interface RequestOptions {
  /** Override the default 10s timeout. Aborts the underlying fetch via
   *  `AbortController` when exceeded. AbortError is NOT treated as a
   *  retryable failure — when the caller's own timeout fires, more
   *  time clearly isn't the answer. */
  timeoutMs?: number;
  /** Total number of retry attempts after the initial try. `0` (the
   *  default) means "no retries — fail fast". Retries apply only on
   *  transient failures: TypeError from fetch (network error) and
   *  HTTP 502/503/504. 4xx and 500 are surfaced unchanged. */
  retries?: number;
  /** Base delay between retry attempts in milliseconds. Doubles per
   *  attempt (200ms → 400ms → 800ms with the default). Total wall-clock
   *  retry budget is bounded by `retries × timeoutMs + Σ backoff`. */
  retryDelayMs?: number;
}

/** True for HTTP statuses that signal a transient upstream problem worth
 *  retrying when the caller opted in. Tied to 5xx that imply "try again"
 *  semantics — 500 is excluded because it usually means a deterministic
 *  server bug a retry won't fix. */
function isTransientStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

/** True for thrown errors that signal a transient client/network blip
 *  worth retrying. AbortError is excluded so timeout overrides aren't
 *  silently extended into multi-attempt waits. */
function isTransientError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return false;
  // `fetch` throws TypeError on network failure (DNS, refused, offline).
  return err instanceof TypeError;
}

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
 *  global lock screen — the calling form surfaces the error itself.
 *
 *  Uses a path-prefix check rather than substring `includes` so a
 *  hypothetical `/authors/...` endpoint, or a query string that happens
 *  to mention `/auth/`, can't accidentally inherit auth-endpoint semantics.
 *  All callers pass URLs built as `${API_BASE}${path}`, so a prefix check
 *  is exact. */
export function isAuthEndpoint(url: string): boolean {
  return url.startsWith(AUTH_PREFIX);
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

/** Wraps `fetchWithTimeout` with bounded retries on transient failures
 *  (network errors + 5xx gateway statuses). The default `config.retries`
 *  is `0`, so callers that don't opt in see the same single-attempt
 *  behavior as before.
 *
 *  Backoff is exponential off `retryDelayMs` (200 → 400 → 800 …). The
 *  unconsumed transient response is explicitly cancelled between
 *  attempts so the underlying connection can be released — browsers
 *  usually GC the body but it's polite to be explicit. */
async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  config: RequestOptions = {},
): Promise<Response> {
  const retries = config.retries ?? 0;
  const baseDelay = config.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      const delay = baseDelay * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    try {
      const response = await fetchWithTimeout(url, options, config.timeoutMs);
      if (attempt < retries && isTransientStatus(response.status)) {
        response.body?.cancel().catch(() => {
          /* releasing the body is best-effort */
        });
        continue;
      }
      return response;
    } catch (err) {
      if (attempt < retries && isTransientError(err)) {
        continue;
      }
      throw err;
    }
  }
  // Unreachable: the loop always returns or throws on the final attempt.
  throw new Error('fetchWithRetry exhausted without returning');
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
  config: RequestOptions = {},
): Promise<T> {
  const url = `${API_BASE}${path}`;
  const response = await fetchWithRetry(
    url,
    {
      ...options,
      cache: 'no-store',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    },
    config,
  );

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
  config: RequestOptions = {},
): Promise<string> {
  const url = `${API_BASE}${path}`;
  const response = await fetchWithRetry(url, options, config);

  if (!response.ok) {
    return handleErrorResponse(response, url);
  }

  return response.text();
}

async function requestStream(
  path: string,
  options: RequestInit = {},
  config: RequestOptions = {},
): Promise<{ content: string; modified: number | null; banner: string | null }> {
  const url = `${API_BASE}${path}`;
  // Force no-cache to prevent stale X-Modified-Time from browser HTTP cache
  // (causes false 409 Conflict on OCC-protected saves)
  const response = await fetchWithRetry(
    url,
    {
      ...options,
      cache: 'no-store',
    },
    config,
  );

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
  return request<FileNode[]>(`/files${rootQuery(rootPath)}`);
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
  const query = rootQuery(root);
  return requestStream(`/notes/${encodePathSegments(path)}${query}`);
}

/** Create a new note or folder.
 *  If root is provided, sends ?root= query parameter. The data.path stays relative. */
export async function createNote(
  data: CreateNoteRequest,
  root?: string,
): Promise<CreateNoteResponse> {
  const query = rootQuery(root);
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
  const query = rootQuery(root);
  return request<UpdateNoteResponse>(`/notes/${encodePathSegments(path)}${query}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Delete a note or folder (moves to trash).
 *  If root is provided, sends ?root= query parameter. */
export async function deleteNote(path: string, root?: string): Promise<TrashEntry> {
  const query = rootQuery(root);
  return request<TrashEntry>(`/notes/${encodePathSegments(path)}${query}`, {
    method: 'DELETE',
  });
}

// ============================================================
// Move / Rename
// ============================================================

/** Move or rename a note or folder.
 *  If root is provided, sends ?root= query parameter. old_path and new_path stay relative. */
export async function moveNote(data: MoveRequest, root?: string): Promise<MoveResponse> {
  const query = rootQuery(root);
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
  const query = rootQuery(root);
  return request<TrashEntry[]>(`/trash${query}`);
}

/** Restore an item from trash */
export async function restoreFromTrash(
  data: RestoreRequest,
  root?: string,
): Promise<RestoreResponse> {
  const query = rootQuery(root);
  return request<RestoreResponse>(`/trash/restore${query}`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Permanently delete all trash contents */
export async function emptyTrash(root?: string): Promise<void> {
  const query = rootQuery(root);
  return request<void>(`/trash/empty${query}`, {
    method: 'DELETE',
  });
}

// ============================================================
// Tags
// ============================================================

/** Get all tags with note counts. Optionally scoped to a workspace root. */
export async function getTags(root?: string): Promise<TagCount[]> {
  return request<TagCount[]>(`/tags${rootQuery(root)}`);
}

/** Get notes for a specific tag. Optionally scoped to a workspace root. */
export async function getTagNotes(tag: string, root?: string): Promise<TagNote[]> {
  return request<TagNote[]>(`/tags/${encodeURIComponent(tag)}${rootQuery(root)}`);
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
  return request<BatchTrashResponse>(`/batch/trash${rootQuery(root)}`, {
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
  return request<BatchMoveResponse>(`/batch/move${rootQuery(root)}`, {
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
  const formData = new FormData();
  formData.append('file', file);

  const url = `${API_BASE}/assets/upload${rootQuery(root)}`;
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
  return request<AssetListResponse>(`/assets/list${rootQuery(root)}`);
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

  const url = `${API_BASE}/notes/import${rootQuery(root)}`;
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

/** Delete a row from a database. Optionally scoped to a workspace root. */
export async function deleteRow(
  dbPath: string,
  rowId: string,
  root?: string,
): Promise<void> {
  const url = `${dbUrl(dbPath)}/rows/${encodeURIComponent(rowId)}${rootQuery(root)}`;
  return request<void>(url, { method: 'DELETE' });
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

// ============================================================
// Whiteboards (.whiteboard / Fabric.js)
// ============================================================

/** Build the URL for a whiteboard path (with .whiteboard extension) with optional root scoping. */
function whiteboardUrl(path: string, root?: string): string {
  return `/whiteboards/${encodePathSegments(path)}${rootQuery(root)}`;
}

/** Create a new .whiteboard file. Returns its relative path (with extension). */
export async function createWhiteboard(
  name?: string,
  parentPath?: string,
  root?: string,
): Promise<CreateWhiteboardResponse> {
  const url = `/whiteboards${rootQuery(root)}`;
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

/** Build the URL for a diagram path (with .diagram extension) with optional root scoping. */
function diagramUrl(path: string, root?: string): string {
  return `/diagrams/${encodePathSegments(path)}${rootQuery(root)}`;
}

/** Create a new .diagram file. Returns its relative path (with extension). */
export async function createDiagram(
  name?: string,
  parentPath?: string,
  root?: string,
): Promise<CreateDiagramResponse> {
  const url = `/diagrams${rootQuery(root)}`;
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
  return request<ListTemplatesResponse>(`/templates${rootQuery(root)}`);
}

/** Create a template from an existing note, database, or folder.
 *  Returns the created template metadata. */
export async function createTemplate(
  sourcePath: string,
  sourceType: 'note' | 'database' | 'folder',
  root?: string,
): Promise<CreateTemplateResponse> {
  const url = `/templates${rootQuery(root)}`;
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
  return request<void>(
    `/templates/${encodePathSegments(templatePath)}${rootQuery(root)}`,
    { method: 'DELETE' },
  );
}

/** Instantiate a template — creates a new note, database, or folder from a template.
 *  Returns the path of the newly created item. */
export async function instantiateTemplate(
  data: InstantiateTemplateRequest,
  root?: string,
): Promise<InstantiateTemplateResponse> {
  const url = `/templates/instantiate${rootQuery(root)}`;
  return request<InstantiateTemplateResponse>(url, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

// ============================================================
// Icons
// ============================================================

/** Get all icon mappings as a flat path→emoji map. */
export async function getIcons(root?: string): Promise<IconsMap> {
  return request<IconsMap>(`/icons${rootQuery(root)}`);
}

/** Set or remove an icon for a path.
 *  Set icon to a string to assign it, or null to remove it.
 *  Returns the updated IconEntry. */
export async function setIcon(
  path: string,
  icon: string | null,
  root?: string,
): Promise<IconEntry> {
  return request<IconEntry>(`/icons/${encodePathSegments(path)}${rootQuery(root)}`, {
    method: 'PUT',
    body: JSON.stringify({ icon } as SetIconRequest),
  });
}

/** Remove an icon for a path. */
export async function removeIcon(path: string, root?: string): Promise<void> {
  return request<void>(`/icons/${encodePathSegments(path)}${rootQuery(root)}`, {
    method: 'DELETE',
  });
}

// ============================================================
// Emoji Sets
// ============================================================

/** List all emoji sets (summaries). Includes the default set. */
export async function listEmojiSets(root?: string): Promise<EmojiSetSummary[]> {
  return request<EmojiSetSummary[]>(`/emoji-sets${rootQuery(root)}`);
}

/** Get a full emoji set by ID. The "default" set is always available. */
export async function getEmojiSet(id: string, root?: string): Promise<EmojiSet> {
  const query = rootQuery(root);
  return request<EmojiSet>(`/emoji-sets/${encodeURIComponent(id)}${query}`);
}

/** Create a custom emoji set. ID "default" is reserved. */
export async function createEmojiSet(
  data: CreateEmojiSetRequest,
  root?: string,
): Promise<EmojiSet> {
  const url = `/emoji-sets${rootQuery(root)}`;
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
  const query = rootQuery(root);
  return request<EmojiSet>(`/emoji-sets/${encodeURIComponent(id)}${query}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Delete a custom emoji set. Cannot delete "default". */
export async function deleteEmojiSet(id: string, root?: string): Promise<void> {
  const query = rootQuery(root);
  return request<void>(`/emoji-sets/${encodeURIComponent(id)}${query}`, {
    method: 'DELETE',
  });
}

// ============================================================
// API Keys
// ============================================================

/** List all API keys (masked). Requires admin permission. */
export async function listApiKeys(root?: string): Promise<ListApiKeysResponse> {
  return request<ListApiKeysResponse>(`/api-keys${rootQuery(root)}`);
}

/** Create a new API key. The raw key is returned once and cannot be retrieved again. */
export async function createApiKey(
  data: CreateApiKeyRequest,
  root?: string,
): Promise<CreateApiKeyResponse> {
  const url = `/api-keys${rootQuery(root)}`;
  return request<CreateApiKeyResponse>(url, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Revoke (delete) an API key by ID. Requires admin permission. */
export async function deleteApiKey(id: string, root?: string): Promise<void> {
  const query = rootQuery(root);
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
  return request<ListPluginsResponse>(`/plugins${rootQuery(root)}`);
}

/** Get detailed info about a specific plugin including settings. */
export async function getPluginDetail(pluginId: string, root?: string): Promise<PluginDetailResponse> {
  const query = rootQuery(root);
  return request<PluginDetailResponse>(`/plugins/${encodeURIComponent(pluginId)}${query}`);
}

/** Upload a plugin ZIP file for installation. */
export async function uploadPlugin(file: File, root?: string): Promise<PluginSummary> {
  const formData = new FormData();
  formData.append('file', file);

  const url = `${API_BASE}/plugins${rootQuery(root)}`;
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
  const query = rootQuery(root);
  return request<PluginSummary>(`/plugins/${encodeURIComponent(pluginId)}/enable${query}`, {
    method: 'PUT',
  });
}

/** Disable a plugin (unloads WASM). */
export async function disablePlugin(pluginId: string, root?: string): Promise<PluginSummary> {
  const query = rootQuery(root);
  return request<PluginSummary>(`/plugins/${encodeURIComponent(pluginId)}/disable${query}`, {
    method: 'PUT',
  });
}

/** Remove (delete) a plugin by ID. */
export async function deletePlugin(pluginId: string, root?: string): Promise<void> {
  const query = rootQuery(root);
  return request<void>(`/plugins/${encodeURIComponent(pluginId)}${query}`, {
    method: 'DELETE',
  });
}

/** Get plugin settings. */
export async function getPluginSettings(pluginId: string, root?: string): Promise<Record<string, string>> {
  const query = rootQuery(root);
  return request<Record<string, string>>(`/plugins/${encodeURIComponent(pluginId)}/settings${query}`);
}

/** Update plugin settings. */
export async function updatePluginSettings(
  pluginId: string,
  settings: Record<string, string>,
  root?: string,
): Promise<void> {
  const query = rootQuery(root);
  return request<void>(`/plugins/${encodeURIComponent(pluginId)}/settings${query}`, {
    method: 'PUT',
    body: JSON.stringify({ settings }),
  });
}
