// Whiteboard surface (.whiteboard files / Fabric.js canvases).

import { rootQuery, encodePathSegments } from './url';
import { request } from './http';
import type {
  CreateWhiteboardRequest,
  CreateWhiteboardResponse,
  WhiteboardData,
} from '@app-types/index';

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
