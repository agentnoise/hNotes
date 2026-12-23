import type { IncomingLink } from '@app-types/index';
import { request } from './http';

/** Notes and databases with a link that opens the file at `path`. */
export async function getIncomingLinks(path: string, root?: string): Promise<IncomingLink[]> {
  const params = new URLSearchParams({ path });
  if (root) params.set('root', root);
  return request<IncomingLink[]>(`/links/incoming?${params.toString()}`);
}
