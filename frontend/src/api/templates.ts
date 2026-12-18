// Template surface: list/create/delete templates + instantiate.

import { rootQuery, encodePathSegments } from './url';
import { request } from './http';
import type {
  ListTemplatesResponse,
  CreateTemplateRequest,
  CreateTemplateResponse,
  InstantiateTemplateRequest,
  InstantiateTemplateResponse,
  CreateProjectResponse,
} from '@app-types/index';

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

/** §74 — make `parentPath/name` from the workspace's "Project" folder
 *  template (the backend creates a built-in one when there is none). */
export async function createProject(
  name: string,
  parentPath: string,
  root?: string,
): Promise<CreateProjectResponse> {
  return request<CreateProjectResponse>(`/projects${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ name, parent_path: parentPath }),
  });
}
