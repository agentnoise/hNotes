// §60 Notes-as-Database Queries — run a read-only SELECT over the projected
// `notes` table (built server-side from the workspace's note frontmatter).

import { rootQuery } from './url';
import { request } from './http';
import type { UnifiedQueryResponse } from '@app-types/index';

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
