/**
 * Asset URL builder — constructs URLs for serving uploaded assets
 * (images, banners) via the backend /api/v1/assets endpoint.
 *
 * Path segments are individually encoded with encodeURIComponent
 * (split-map-join) to preserve `/` separators while escaping
 * special characters like `#`, `?`, `%` in individual segment names.
 * The root query parameter is also encoded.
 */

export function getAssetUrl(path: string, root?: string): string {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  if (root) {
    return `/api/v1/assets/${encodedPath}?root=${encodeURIComponent(root)}`;
  }
  return `/api/v1/assets/${encodedPath}`;
}