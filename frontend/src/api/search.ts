// Search surface: full-text search across workspace notes.

import { request } from './http';
import type { SearchResponse } from '@app-types/index';

/** Full-text search across all notes in the workspace.
 *  Returns ranked results with highlighted snippets.
 *  Empty query returns 400 Bad Request — caller should guard against empty input.
 *  If root is provided, sends ?root= query parameter to scope results. */
export async function searchNotes(
  query: string,
  root?: string,
): Promise<SearchResponse> {
  const params = new URLSearchParams({ q: query });
  if (root) {
    params.set('root', root);
  }
  return request<SearchResponse>(`/search?${params.toString()}`);
}
