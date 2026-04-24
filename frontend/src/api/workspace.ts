import type { Workspace, ActiveWorkspace } from '@app-types/index';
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
