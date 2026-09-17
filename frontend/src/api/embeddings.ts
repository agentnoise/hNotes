// §51 Semantic Search — embeddings index status + reindex control.

import { request } from './http';
import type { EmbeddingsStatus, RelatedNote } from '@app-types/index';

/** Read the workspace's embeddings index status. Never errors server-side;
 *  returns { enabled: false, ... } when semantic search is off. */
export async function getEmbeddingsStatus(root?: string): Promise<EmbeddingsStatus> {
  const params = new URLSearchParams();
  if (root) params.set('root', root);
  const qs = params.toString();
  return request<EmbeddingsStatus>(`/embeddings/status${qs ? `?${qs}` : ''}`);
}

/** Kick off a background full reindex (202). Throws (409) if semantic search
 *  is disabled for the workspace — callers should only expose this when on. */
export async function reindexEmbeddings(root?: string): Promise<{ started: boolean }> {
  const params = new URLSearchParams();
  if (root) params.set('root', root);
  const qs = params.toString();
  return request<{ started: boolean }>(`/embeddings/reindex${qs ? `?${qs}` : ''}`, {
    method: 'POST',
  });
}

/** Notes most similar to `path` (by stored-vector centroid cosine). Returns an
 *  empty list when semantic search is off or the note isn't indexed yet. */
export async function getRelatedNotes(
  path: string,
  root?: string,
  limit?: number,
): Promise<RelatedNote[]> {
  const params = new URLSearchParams({ path });
  if (root) params.set('root', root);
  if (limit) params.set('limit', String(limit));
  const res = await request<{ related: RelatedNote[] }>(`/embeddings/related?${params.toString()}`);
  return res.related;
}
