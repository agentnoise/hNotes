/**
 * Asset URL builder — constructs URLs for serving uploaded assets
 * (images, banners) via the backend /api/v1/assets endpoint.
 *
 * Routes the segment encoding + optional `?root=` suffix through
 * the shared helpers in `@api/url` so behavior stays in lockstep
 * with how the API client itself builds URLs.
 */

import { encodePathSegments, rootQuery } from '@api/url';

export function getAssetUrl(path: string, root?: string): string {
  return `/api/v1/assets/${encodePathSegments(path)}${rootQuery(root)}`;
}