// System surface: backend filesystem browse + tree + health check.

import { rootQuery } from './url';
import { request, requestText } from './http';
import type {
  FileNode,
  ListDirectoryResponse,
  CreateDirectoryResponse,
  StorageCheck,
} from '@app-types/index';

/** Check server health — returns "OK" on success */
export async function healthCheck(): Promise<string> {
  return requestText('/health');
}

/** Get the backend's compiled version (from Cargo.toml). */
export async function getBackendVersion(): Promise<{ version: string }> {
  return request<{ version: string }>('/version');
}

/** List the contents of a directory on the **backend's** filesystem.
 *  When `path` is omitted, the backend defaults to its $HOME (or /). */
export async function listDirectory(path?: string): Promise<ListDirectoryResponse> {
  const qs = path ? `?path=${encodeURIComponent(path)}` : '';
  return request<ListDirectoryResponse>(`/system/list-directory${qs}`);
}

/** Whether notes in a folder outlast the container the server runs in. */
export async function checkStorage(path: string): Promise<StorageCheck> {
  return request<StorageCheck>(`/system/storage-check?path=${encodeURIComponent(path)}`);
}

/** Create a single-segment subdirectory inside `parent` on the backend. */
export async function createDirectory(parent: string, name: string): Promise<CreateDirectoryResponse> {
  return request<CreateDirectoryResponse>('/system/create-directory', {
    method: 'POST',
    body: JSON.stringify({ parent, name }),
  });
}

/** Get the full folder/file tree, optionally scoped to a workspace root */
export async function getFileTree(rootPath?: string): Promise<FileNode[]> {
  return request<FileNode[]>(`/files${rootQuery(rootPath)}`);
}
