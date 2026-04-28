/**
 * Asset URL builder — constructs URLs for serving uploaded assets
 * (images, banners) via the backend /api/v1/assets endpoint.
 *
 * The path is appended directly (not encodeURIComponent on the whole path)
 * because it contains slashes that must remain as URL path separators.
 * The root query parameter is encoded because it may contain special characters.
 */

export function getAssetUrl(path: string, root?: string): string {
  if (root) {
    return `/api/v1/assets/${path}?root=${encodeURIComponent(root)}`;
  }
  return `/api/v1/assets/${path}`;
}