// Written-note surface (.wnote files — restricted Fabric.js canvas
// for hand-written notes). Same JSON shape as whiteboards, distinct
// file extension + a `mode: 'notebook'` field embedded in the data.
// (The `mode` value is still "notebook" — kept stable across the §59
// rename for compatibility with the editor's branching.)

import { rootQuery, encodePathSegments } from './url';
import { request } from './http';
import type {
  CreateWrittenNoteRequest,
  CreateWrittenNoteResponse,
  WrittenNoteData,
} from '@app-types/index';

/** Build the URL for a written-note path (with .wnote extension) with optional root scoping. */
function writtenNoteUrl(path: string, root?: string): string {
  return `/written-notes/${encodePathSegments(path)}${rootQuery(root)}`;
}

/** Create a new .wnote file. Returns its relative path (with extension). */
export async function createWrittenNote(
  name?: string,
  parentPath?: string,
  root?: string,
): Promise<CreateWrittenNoteResponse> {
  const url = `/written-notes${rootQuery(root)}`;
  const body: CreateWrittenNoteRequest = {};
  if (name) body.name = name;
  if (parentPath) body.parent_path = parentPath;
  return request<CreateWrittenNoteResponse>(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Get a written note's JSON content by its file path (with .wnote extension). */
export async function getWrittenNote(
  path: string,
  root?: string,
): Promise<WrittenNoteData> {
  return request<WrittenNoteData>(writtenNoteUrl(path, root));
}

/** Overwrite a written note with new JSON. `data` is the full document as a
 *  JSON string; the backend validates it parses with kind:"whiteboard"
 *  (written notes share the whiteboard JSON shape). */
export async function updateWrittenNote(
  path: string,
  data: string,
  root?: string,
): Promise<void> {
  return request<void>(writtenNoteUrl(path, root), {
    method: 'PUT',
    body: JSON.stringify({ data }),
  });
}
