// Diagram surface (.diagram files / Svelte Flow node-edge graphs).

import { rootQuery, encodePathSegments } from './url';
import { request } from './http';
import type {
  CreateDiagramRequest,
  CreateDiagramResponse,
  DiagramData,
} from '@app-types/index';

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
