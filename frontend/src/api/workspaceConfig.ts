// Per-workspace user config documents, stored by the backend at
// `<root>/.hnotes/config/<name>.json` (git-tracked). The frontend owns each
// document's shape; see `@stores/workspaceConfig.svelte`.

import { request } from './http';

function qs(root?: string): string {
  return root ? `?${new URLSearchParams({ root }).toString()}` : '';
}

/** Every config document in the workspace, keyed by name. */
export async function getWorkspaceConfig(root?: string): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>(`/workspace-config${qs(root)}`);
}

/** Replace one config document. `name` must match `[a-z0-9][a-z0-9-]{0,63}`. */
export async function putWorkspaceConfig(name: string, value: unknown, root?: string): Promise<void> {
  await request<void>(`/workspace-config/${encodeURIComponent(name)}${qs(root)}`, {
    method: 'PUT',
    body: JSON.stringify(value),
  });
}
