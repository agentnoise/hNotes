// Notebook surface (.notebook files — restricted Fabric.js canvas for
// hand-written notes). Same JSON shape as whiteboards, distinct file
// extension + a `mode: 'notebook'` field embedded in the data.

import { rootQuery, encodePathSegments } from './url';
import { request } from './http';
import type {
  CreateNotebookRequest,
  CreateNotebookResponse,
  NotebookData,
} from '@app-types/index';

/** Build the URL for a notebook path (with .notebook extension) with optional root scoping. */
function notebookUrl(path: string, root?: string): string {
  return `/notebooks/${encodePathSegments(path)}${rootQuery(root)}`;
}

/** Create a new .notebook file. Returns its relative path (with extension). */
export async function createNotebook(
  name?: string,
  parentPath?: string,
  root?: string,
): Promise<CreateNotebookResponse> {
  const url = `/notebooks${rootQuery(root)}`;
  const body: CreateNotebookRequest = {};
  if (name) body.name = name;
  if (parentPath) body.parent_path = parentPath;
  return request<CreateNotebookResponse>(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Get a notebook's JSON content by its file path (with .notebook extension). */
export async function getNotebook(
  path: string,
  root?: string,
): Promise<NotebookData> {
  return request<NotebookData>(notebookUrl(path, root));
}

/** Overwrite a notebook with new JSON. `data` is the full document as a
 *  JSON string; the backend validates it parses with kind:"whiteboard"
 *  (notebooks share the whiteboard JSON shape). */
export async function updateNotebook(
  path: string,
  data: string,
  root?: string,
): Promise<void> {
  return request<void>(notebookUrl(path, root), {
    method: 'PUT',
    body: JSON.stringify({ data }),
  });
}
