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

  return response.json() as Promise<T>;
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
): Promise<{ content: string; modified: number | null; banner: string | null }> {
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

/** Join a workspace root path with a relative note path.
 *  Strips leading and trailing slashes from workspaceRoot to produce clean relative paths. */
export function joinWorkspacePath(workspaceRoot: string, relativePath: string): string {
  const root = workspaceRoot.replace(/^\/+|\/+$/g, '');   // strip leading and trailing slashes
  if (!root) return relativePath;
  return `${root}/${relativePath}`;
}

/** Read a note's content with modification time and banner path for optimistic concurrency.
 *  Returns content, modified timestamp, and banner path (from X-Banner header).
 *  If workspaceRoot is provided, the path is prefixed with the workspace root. */
export async function getNote(
  path: string,
  workspaceRoot?: string,
): Promise<{ content: string; modified: number | null; banner: string | null }> {
  const fullPath = workspaceRoot ? joinWorkspacePath(workspaceRoot, path) : path;
  return requestStream(`/notes/${fullPath.split('/').map(encodeURIComponent).join('/')}`);
}

/** Create a new note or folder.
 *  If workspaceRoot is provided, the path in the request body is prefixed with it. */
export async function createNote(
  data: CreateNoteRequest,
  workspaceRoot?: string,
): Promise<CreateNoteResponse> {
  const fullData = workspaceRoot
    ? { ...data, path: joinWorkspacePath(workspaceRoot, data.path) }
    : data;
  return request<CreateNoteResponse>('/notes', {
    method: 'POST',
    body: JSON.stringify(fullData),
  });
}

/** Update a note's content (supports optimistic concurrency via expected_modified).
 *  If workspaceRoot is provided, the path is prefixed with it. */
export async function updateNote(
  path: string,
  data: UpdateNoteRequest,
  workspaceRoot?: string,
): Promise<UpdateNoteResponse> {
  const fullPath = workspaceRoot ? joinWorkspacePath(workspaceRoot, path) : path;
  return request<UpdateNoteResponse>(`/notes/${fullPath.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Delete a note or folder (moves to trash).
 *  If workspaceRoot is provided, the path is prefixed with it. */
export async function deleteNote(path: string, workspaceRoot?: string): Promise<TrashEntry> {
  const fullPath = workspaceRoot ? joinWorkspacePath(workspaceRoot, path) : path;
  return request<TrashEntry>(`/notes/${fullPath.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'DELETE',
  });
}

// ============================================================
// Move / Rename
// ============================================================

/** Move or rename a note or folder.
 *  If workspaceRoot is provided, both old_path and new_path are prefixed with it. */
export async function moveNote(data: MoveRequest, workspaceRoot?: string): Promise<MoveResponse> {
  const fullData = workspaceRoot
    ? {
        old_path: joinWorkspacePath(workspaceRoot, data.old_path),
        new_path: joinWorkspacePath(workspaceRoot, data.new_path),
      }
    : data;
  return request<MoveResponse>('/notes/move', {
    method: 'PUT',
    body: JSON.stringify(fullData),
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
export async function getTags(workspaceRoot?: string): Promise<TagCount[]> {
  const path = workspaceRoot
    ? `/tags?root=${encodeURIComponent(workspaceRoot)}`
    : '/tags';
  return request<TagCount[]>(path);
}

/** Get notes for a specific tag. Optionally scoped to a workspace root. */
export async function getTagNotes(tag: string, workspaceRoot?: string): Promise<TagNote[]> {
  let path = `/tags/${encodeURIComponent(tag)}`;
  if (workspaceRoot) {
    path += `?root=${encodeURIComponent(workspaceRoot)}`;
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
  workspaceRoot?: string,
): Promise<AssetUploadResponse> {
  const path = workspaceRoot
    ? `/assets/upload?root=${encodeURIComponent(workspaceRoot)}`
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
  workspaceRoot?: string,
): Promise<AssetListResponse> {
  const path = workspaceRoot
    ? `/assets/list?root=${encodeURIComponent(workspaceRoot)}`
    : '/assets/list';
  return request<AssetListResponse>(path);
}
