// Icons: per-path color+glyph mappings driving the file-tree tile renderer.

import { rootQuery, encodePathSegments } from './url';
import { request } from './http';
import type { IconsMap, IconEntry, IconMeta, SetIconRequest } from '@app-types/index';

/** Get all icon mappings as a flat path→IconMeta map. */
export async function getIcons(root?: string): Promise<IconsMap> {
  return request<IconsMap>(`/icons${rootQuery(root)}`);
}

/** Set or remove an icon for a path.
 *  Pass an IconMeta to assign, or null to remove.
 *  Returns the updated IconEntry. */
export async function setIcon(
  path: string,
  icon: IconMeta | null,
  root?: string,
): Promise<IconEntry> {
  return request<IconEntry>(`/icons/${encodePathSegments(path)}${rootQuery(root)}`, {
    method: 'PUT',
    body: JSON.stringify({ icon } as SetIconRequest),
  });
}

/** Remove an icon for a path. */
export async function removeIcon(path: string, root?: string): Promise<void> {
  return request<void>(`/icons/${encodePathSegments(path)}${rootQuery(root)}`, {
    method: 'DELETE',
  });
}
