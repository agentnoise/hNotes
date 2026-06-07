// Import/Export surface: multipart import + zip/markdown export.
// All three bypass `request<T>()` because they use multipart bodies or
// non-JSON returns (Blob, raw text).

import { rootQuery } from './url';
import { fetchWithTimeout, handleErrorResponse, API_BASE } from './http';
import type { ImportResponse } from '@app-types/index';

/** Import files into the workspace under a target folder.
 *  Sends multipart/form-data with target_path + file parts.
 *  Each file's `webkitRelativePath` (if available) is sent as the filename
 *  to preserve directory structure. Otherwise the file's name is used.
 *  Returns a list of imported and failed entries. */
export async function importNotes(
  files: File[],
  targetPath: string,
  root?: string,
): Promise<ImportResponse> {
  const formData = new FormData();
  formData.append('target_path', targetPath);

  for (const file of files) {
    const fwp = file as File & { _relativePath?: string; webkitRelativePath?: string };
    // new File() constructor resets webkitRelativePath to "" — use _relativePath
    // (set by readFilesFromDataTransfer) first, then fall back to webkitRelativePath
    // from directory picks, then file.name. The ?? operator ensures empty-string
    // webkitRelativePath doesn't silently skip to file.name.
    const relativePath = (fwp._relativePath ?? fwp.webkitRelativePath) || file.name;
    formData.append('file', file, relativePath);
  }

  const url = `${API_BASE}/notes/import${rootQuery(root)}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    body: formData,
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response, url);
  }

  return response.json() as Promise<ImportResponse>;
}

/** Export workspace or a subfolder/note as a ZIP archive of markdown files.
 *  Calls GET /api/v1/notes/export?format=zip&root=<root>&path=<path>
 *  Returns a Blob containing the ZIP data.
 *  @param root Optional workspace root path for scoping
 *  @param path Optional path within the workspace to scope the export.
 *              If a directory, exports all .md files under it.
 *              If a file, exports just that file in a ZIP. */
export async function exportWorkspace(root?: string, path?: string): Promise<Blob> {
  const params = new URLSearchParams({ format: 'zip' });
  if (root) {
    params.set('root', root);
  }
  if (path) {
    params.set('path', path);
  }

  const url = `${API_BASE}/notes/export?${params.toString()}`;
  const response = await fetchWithTimeout(url, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response, url);
  }

  return response.blob();
}

/** Export a single note as raw markdown.
 *  Calls GET /api/v1/notes/export?format=md&root=<root>&path=<path>
 *  Returns a string containing the markdown content.
 *  @param path The path of the note within the workspace (required)
 *  @param root Optional workspace root path for scoping */
export async function exportNote(path: string, root?: string): Promise<string> {
  const params = new URLSearchParams({ format: 'md', path });
  if (root) {
    params.set('root', root);
  }

  const url = `${API_BASE}/notes/export?${params.toString()}`;
  const response = await fetchWithTimeout(url, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response, url);
  }

  return response.text();
}
