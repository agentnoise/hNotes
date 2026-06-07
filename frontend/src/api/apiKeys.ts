// API key surface: list/create/delete keys. All require admin permission.

import { rootQuery } from './url';
import { request } from './http';
import type {
  ListApiKeysResponse,
  CreateApiKeyRequest,
  CreateApiKeyResponse,
} from '@app-types/index';

/** List all API keys (masked). Requires admin permission. */
export async function listApiKeys(root?: string): Promise<ListApiKeysResponse> {
  return request<ListApiKeysResponse>(`/api-keys${rootQuery(root)}`);
}

/** Create a new API key. The raw key is returned once and cannot be retrieved again. */
export async function createApiKey(
  data: CreateApiKeyRequest,
  root?: string,
): Promise<CreateApiKeyResponse> {
  const url = `/api-keys${rootQuery(root)}`;
  return request<CreateApiKeyResponse>(url, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Revoke (delete) an API key by ID. Requires admin permission. */
export async function deleteApiKey(id: string, root?: string): Promise<void> {
  const query = rootQuery(root);
  return request<void>(`/api-keys/${encodeURIComponent(id)}${query}`, {
    method: 'DELETE',
  });
}
