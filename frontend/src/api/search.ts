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

/** What a rebuild did: notes found on disk, re-read, and dropped from the
 *  indexes because their file is gone. */
export interface IndexRebuildResult {
  scanned: number;
  updated: number;
  removed: number;
}

/** Re-read every note of the workspace into the tag, search and task
 *  indexes, dropping notes whose file is gone (`POST /index/rebuild`). For
 *  when notes were changed outside hnotes. Semantic search has its own
 *  reindex. */
export async function rebuildIndexes(root?: string): Promise<IndexRebuildResult> {
  const params = new URLSearchParams();
  if (root) params.set('root', root);
  const qs = params.toString();
  return request<IndexRebuildResult>(`/index/rebuild${qs ? `?${qs}` : ''}`, { method: 'POST' });
}
