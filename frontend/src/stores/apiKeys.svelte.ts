import { listApiKeys, createApiKey, deleteApiKey } from '@api/client';
import type { ApiKeySummary, ApiKeyPermission, CreateApiKeyRequest } from '@app-types/index';
import { getCurrentRootPath } from './fileTree.svelte';

let keys = $state<ApiKeySummary[]>([]);
let loaded = $state<boolean>(false);

export function getApiKeys(): ApiKeySummary[] {
  return keys;
}

export function isApiKeysLoaded(): boolean {
  return loaded;
}

export async function loadApiKeys(): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    const response = await listApiKeys(root);
    keys = response.keys;
    loaded = true;
  } catch (err) {
    console.error('Failed to load API keys:', err);
  }
}

export async function createNewApiKey(
  label: string,
  permissions: ApiKeyPermission[],
  expiresAt?: string | null,
): Promise<{ id: string; key: string }> {
  const root = getCurrentRootPath() || undefined;
  const data: CreateApiKeyRequest = { label, permissions };
  if (expiresAt !== undefined && expiresAt !== null) {
    data.expires_at = expiresAt;
  }
  const response = await createApiKey(data, root);
  await loadApiKeys();
  return response;
}

export async function revokeApiKey(id: string): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  await deleteApiKey(id, root);
  keys = keys.filter((k) => k.id !== id);
}

export function resetApiKeysStore(): void {
  keys = [];
  loaded = false;
}