// Asset surface: image upload + listing for the workspace .assets/images/ directory.

import { rootQuery } from './url';
import { request, fetchWithTimeout, handleErrorResponse, API_BASE } from './http';
import type {
  AssetUploadResponse,
  AssetListResponse,
} from '@app-types/index';

/** Upload an image file to the workspace's `.assets/images/` directory.
 *  The file is copied to the backend and a relative path is returned
 *  that can be used directly in the `banner` frontmatter field.
 *  Supported types: JPEG, PNG, GIF, WebP, SVG (max 10 MB).
 *  If a file with the same name already exists, a numeric suffix is appended. */
export async function uploadAsset(
  file: File,
  root?: string,
): Promise<AssetUploadResponse> {
  const formData = new FormData();
  formData.append('file', file);

  const url = `${API_BASE}/assets/upload${rootQuery(root)}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    body: formData,
    // Do NOT set Content-Type header — the browser sets it automatically
    // with the correct multipart/form-data boundary
  });

  if (!response.ok) {
    return handleErrorResponse(response, url);
  }

  return response.json() as Promise<AssetUploadResponse>;
}

/** List image assets in the workspace's `.assets/images/` directory.
 *  Returns entries with relative paths, filenames, and sizes.
 *  Only files with supported image extensions are included. */
export async function listAssets(
  root?: string,
): Promise<AssetListResponse> {
  return request<AssetListResponse>(`/assets/list${rootQuery(root)}`);
}
