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
): Promise<{ content: string; modified: number | null }> {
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
  console.debug('[requestStream]', path, 'X-Modified-Time:', modifiedHeader);
  // P2-001: Guard against NaN from non-numeric header values
  const parsed = modifiedHeader ? parseInt(modifiedHeader, 10) : null;
  const modified = parsed !== null && Number.isNaN(parsed) ? null : parsed;

  return { content, modified };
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

/** Get the full folder/file tree */
export async function getFileTree(): Promise<FileNode[]> {
  return request<FileNode[]>('/files');
}

// ============================================================
// Notes CRUD
// ============================================================

/** Read a note's content with modification time for optimistic concurrency */
export async function getNote(
  path: string,
): Promise<{ content: string; modified: number | null }> {
  return requestStream(`/notes/${encodeURIComponent(path)}`);
}

/** Create a new note or folder */
export async function createNote(
  data: CreateNoteRequest,
): Promise<CreateNoteResponse> {
  return request<CreateNoteResponse>('/notes', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Update a note's content (supports optimistic concurrency via expected_modified) */
export async function updateNote(
  path: string,
  data: UpdateNoteRequest,
): Promise<UpdateNoteResponse> {
  return request<UpdateNoteResponse>(`/notes/${encodeURIComponent(path)}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Delete a note or folder (moves to trash) */
export async function deleteNote(path: string): Promise<TrashEntry> {
  return request<TrashEntry>(`/notes/${encodeURIComponent(path)}`, {
    method: 'DELETE',
  });
}

// ============================================================
// Move / Rename
// ============================================================

/** Move or rename a note or folder */
export async function moveNote(data: MoveRequest): Promise<MoveResponse> {
  return request<MoveResponse>('/notes/move', {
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

/** Get all tags with note counts */
export async function getTags(): Promise<TagCount[]> {
  return request<TagCount[]>('/tags');
}

/** Get notes for a specific tag */
export async function getTagNotes(tag: string): Promise<TagNote[]> {
  return request<TagNote[]>(`/tags/${encodeURIComponent(tag)}`);
}

export { ApiRequestError };
