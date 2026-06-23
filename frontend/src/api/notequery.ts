// §60 Notes-as-Database Queries — run a read-only SELECT over the projected
// `notes` table (built server-side from the workspace's note frontmatter).

import { rootQuery } from './url';
import { request } from './http';
import type { NoteQueryResponse, UnifiedQueryResponse } from '@app-types/index';

/** POST /notequery — `sql` is a SELECT over the `notes` table (the frontend
 *  builds it from the notequery fence's YAML config). */
export async function runNoteQuery(sql: string, root?: string): Promise<NoteQueryResponse> {
  return request<NoteQueryResponse>(`/notequery${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ sql }),
  });
}

/** §67 POST /query — unified query over a source (`from`: `notes` or a database
 *  path). Returns the database-shaped result with a `source` discriminator. */
export async function runUnifiedQuery(
  from: string,
  sql: string,
  root?: string,
): Promise<UnifiedQueryResponse> {
  return request<UnifiedQueryResponse>(`/query${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ from, sql }),
  });
}
