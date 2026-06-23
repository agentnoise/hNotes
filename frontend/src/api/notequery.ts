// §60 Notes-as-Database Queries — run a read-only SELECT over the projected
// `notes` table (built server-side from the workspace's note frontmatter).

import { rootQuery } from './url';
import { request } from './http';
import type { NoteQueryResponse } from '@app-types/index';

/** POST /notequery — `sql` is a SELECT over the `notes` table (the frontend
 *  builds it from the notequery fence's YAML config). */
export async function runNoteQuery(sql: string, root?: string): Promise<NoteQueryResponse> {
  return request<NoteQueryResponse>(`/notequery${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ sql }),
  });
}
