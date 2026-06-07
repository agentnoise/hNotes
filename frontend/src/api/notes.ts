// Notes surface: CRUD + move + trash + tags + batch operations.
// All endpoints accept an optional `?root=` to scope to a workspace.

import { rootQuery, encodePathSegments } from './url';
import { request, requestStream } from './http';
import type {
  TrashEntry,
  CreateNoteRequest,
  CreateNoteResponse,
  UpdateNoteRequest,
  UpdateNoteResponse,
  MoveRequest,
  MoveResponse,
  RestoreRequest,
  RestoreResponse,
  TagCount,
  TagNote,
  BatchTrashResponse,
  BatchMoveResponse,
} from '@app-types/index';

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

/** Move or rename a note or folder.
 *  If root is provided, sends ?root= query parameter. old_path and new_path stay relative. */
export async function moveNote(data: MoveRequest, root?: string): Promise<MoveResponse> {
  const query = rootQuery(root);
  return request<MoveResponse>(`/notes/move${query}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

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

/** Get all tags with note counts. Optionally scoped to a workspace root. */
export async function getTags(root?: string): Promise<TagCount[]> {
  return request<TagCount[]>(`/tags${rootQuery(root)}`);
}

/** Get notes for a specific tag. Optionally scoped to a workspace root. */
export async function getTagNotes(tag: string, root?: string): Promise<TagNote[]> {
  return request<TagNote[]>(`/tags/${encodeURIComponent(tag)}${rootQuery(root)}`);
}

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
