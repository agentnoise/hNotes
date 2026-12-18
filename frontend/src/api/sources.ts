// §77 Sources: the Sources database beside your reading notes.
// `GET`/`POST /sources`, `GET`/`POST /sources/existing`.

import { request } from './http';
import { rootQuery } from './url';

export const SOURCE_STATUSES = ['To read', 'Reading', 'Read'] as const;
export const SOURCE_TYPES = ['Book', 'Article', 'Video', 'Course', 'Paper', 'Podcast'] as const;

export interface Source {
  row_id: string;
  title: string;
  /** The source's note ('' when the row has none). */
  note: string;
  type: string;
  author: string;
  status: string;
  /** `YYYY-MM-DD` or ''. */
  started: string;
  finished: string;
  link: string;
  rating: number | null;
}

export interface SourcesList {
  db_path: string | null;
  sources: Source[];
}

export interface NewSource {
  title: string;
  type?: string;
  author?: string;
  link?: string;
  status?: string;
}

export interface SourceCandidate {
  path: string;
  title: string;
  /** What its folders suggest. */
  status: string;
}

function params(root: string | undefined, extra: Record<string, string>): string {
  const q = new URLSearchParams(extra);
  if (root) q.set('root', root);
  return q.toString();
}

/** The Sources database in `folder` (Today's reading folder). */
export async function listSources(folder: string, root?: string): Promise<SourcesList> {
  return request<SourcesList>(`/sources?${params(root, { folder })}`);
}

/** A new source: its note in `notesFolder`, a row in `folder`'s database. */
export async function addSource(
  folder: string,
  notesFolder: string,
  source: NewSource,
  root?: string,
): Promise<{ note_path: string; db_path: string }> {
  return request(`/sources${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ folder, notes_folder: notesFolder, ...source }),
  });
}

/** Notes in `notesFolder` not yet in the database. */
export async function listSourceCandidates(folder: string, notesFolder: string, root?: string): Promise<SourceCandidate[]> {
  const r = await request<{ candidates: SourceCandidate[] }>(
    `/sources/existing?${params(root, { folder, notes_folder: notesFolder })}`,
  );
  return r.candidates;
}

export async function addExistingSources(
  folder: string,
  notes: { path: string; status: string }[],
  root?: string,
): Promise<{ db_path: string; added: number }> {
  return request(`/sources/existing${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ folder, notes }),
  });
}
