import type {
  Workspace,
  ActiveWorkspace,
  CreateWorkspaceRequest,
  UpdateWorkspaceRequest,
} from '@app-types/index';
import { request } from './client';

/** List all workspaces */
export async function getWorkspaces(): Promise<Workspace[]> {
  return request<Workspace[]>('/workspaces');
}

/** Get the active workspace preference */
export async function getActiveWorkspace(): Promise<ActiveWorkspace> {
  return request<ActiveWorkspace>('/workspaces/active');
}

/** Set the active workspace */
export async function setActiveWorkspace(workspaceId: string): Promise<void> {
  return request<void>('/workspaces/active', {
    method: 'PUT',
    body: JSON.stringify({ workspace_id: workspaceId }),
  });
}

/** Create a new workspace */
export async function createWorkspace(
  name: string,
  rootPath: string,
  settings?: Record<string, string>,
): Promise<Workspace> {
  const body: CreateWorkspaceRequest = { name, root_path: rootPath };
  if (settings !== undefined) {
    body.settings = settings;
  }
  return request<Workspace>('/workspaces', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Update an existing workspace (partial update) */
export async function updateWorkspace(
  id: string,
  updates: UpdateWorkspaceRequest,
): Promise<Workspace> {
  return request<Workspace>(`/workspaces/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
}

/** Delete a workspace */
export async function deleteWorkspace(id: string): Promise<void> {
  return request<void>(`/workspaces/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
