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

/** Create a new workspace. Pass `initialize: true` when the call originates
 *  from a UI flow where the user explicitly picked the folder — that opts
 *  the backend in to writing the `.hnotes-workspace` marker for them.
 *  API clients that don't pass it will get `code: "MARKER_MISSING"` for
 *  any directory that hasn't been initialized yet. */
export async function createWorkspace(
  name: string,
  rootPath: string,
  opts?: { settings?: Record<string, string>; initialize?: boolean; starterFolders?: boolean },
): Promise<Workspace> {
  const body: CreateWorkspaceRequest = { name, root_path: rootPath };
  if (opts?.settings !== undefined) {
    body.settings = opts.settings;
  }
  if (opts?.initialize) {
    body.initialize = true;
  }
  if (opts?.starterFolders) {
    body.starter_folders = true;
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
