// Search surface: full-text search across workspace notes.

import { request } from './http';
import type { SearchMode, SearchResponse } from '@app-types/index';

/** Full-text search across all notes in the workspace.
 *  Returns ranked results with highlighted snippets.
 *  Empty query returns 400 Bad Request — caller should guard against empty input.
 *  If root is provided, sends ?root= query parameter to scope results.
 *  `mode` (§51) selects lexical/semantic/hybrid; ignored (treated as lexical)
 *  by the backend when semantic search is disabled for the workspace. */
export async function searchNotes(
  query: string,
  root?: string,
  mode?: SearchMode,
): Promise<SearchResponse> {
  const params = new URLSearchParams({ q: query });
  if (root) {
    params.set('root', root);
  }
  if (mode) {
    params.set('mode', mode);
  }
  return request<SearchResponse>(`/search?${params.toString()}`);
}
