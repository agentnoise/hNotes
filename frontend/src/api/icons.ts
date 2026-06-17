// Icons + emoji set surface: per-path icon mappings and the emoji-set library
// that drives the picker UI.

import { rootQuery, encodePathSegments } from './url';
import { request } from './http';
import type {
  IconsMap,
  IconEntry,
  IconMeta,
  SetIconRequest,
  EmojiSetSummary,
  EmojiSet,
  CreateEmojiSetRequest,
  UpdateEmojiSetRequest,
} from '@app-types/index';

/** Get all icon mappings as a flat path→emoji map. */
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

/** List all emoji sets (summaries). Includes the default set. */
export async function listEmojiSets(root?: string): Promise<EmojiSetSummary[]> {
  return request<EmojiSetSummary[]>(`/emoji-sets${rootQuery(root)}`);
}

/** Get a full emoji set by ID. The "default" set is always available. */
export async function getEmojiSet(id: string, root?: string): Promise<EmojiSet> {
  const query = rootQuery(root);
  return request<EmojiSet>(`/emoji-sets/${encodeURIComponent(id)}${query}`);
}

/** Create a custom emoji set. ID "default" is reserved. */
export async function createEmojiSet(
  data: CreateEmojiSetRequest,
  root?: string,
): Promise<EmojiSet> {
  const url = `/emoji-sets${rootQuery(root)}`;
  return request<EmojiSet>(url, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Update a custom emoji set (name and/or groups). Cannot update "default". */
export async function updateEmojiSet(
  id: string,
  data: UpdateEmojiSetRequest,
  root?: string,
): Promise<EmojiSet> {
  const query = rootQuery(root);
  return request<EmojiSet>(`/emoji-sets/${encodeURIComponent(id)}${query}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Delete a custom emoji set. Cannot delete "default". */
export async function deleteEmojiSet(id: string, root?: string): Promise<void> {
  const query = rootQuery(root);
  return request<void>(`/emoji-sets/${encodeURIComponent(id)}${query}`, {
    method: 'DELETE',
  });
}
