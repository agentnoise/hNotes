// §75 daily notes keyed by date: `GET /daily-notes` (the Journal page) and
// the tidy (`GET`/`POST /daily-notes/tidy`).

import { request } from './http';
import { rootQuery } from './url';

export interface DailyNoteEntry {
  /** `YYYY-MM-DD`. */
  date: string;
  /** The note (`.md`). */
  path: string;
  /** The day folder holding the note, when it is one. */
  folder?: string;
  /** Why the date might be wrong (a typo'd year, say). */
  flag?: string;
}

export interface UnreadableDailyNote {
  path: string;
  reason: string;
}

export interface DailyNotesList {
  /** Newest first. */
  notes: DailyNoteEntry[];
  unreadable: UnreadableDailyNote[];
}

export interface TidyMove {
  date: string;
  /** The note, or its day folder. */
  from: string;
  to: string;
  note_from: string;
  note_to: string;
  flag?: string;
}

export interface TidyPlan {
  moves: TidyMove[];
  /** Daily notes already named by the format. */
  tidy: number;
  skipped: UnreadableDailyNote[];
}

export interface TidyResult {
  moved: { from: string; to: string }[];
  failed: UnreadableDailyNote[];
  links_updated: string[];
  /** Notes and databases left with a link that no longer works. */
  links_broken: string[];
}

function params(root: string | undefined, extra: Record<string, string>): string {
  const q = new URLSearchParams(extra);
  if (root) q.set('root', root);
  return q.toString();
}

export async function listDailyNotes(folder: string, root?: string): Promise<DailyNotesList> {
  return request<DailyNotesList>(`/daily-notes?${params(root, { folder })}`);
}

export async function getTidyPlan(folder: string, format: string, root?: string): Promise<TidyPlan> {
  return request<TidyPlan>(`/daily-notes/tidy?${params(root, { folder, format })}`);
}

/** Rename the daily notes whose `from` is listed. */
export async function applyTidy(folder: string, format: string, moves: string[], root?: string): Promise<TidyResult> {
  return request<TidyResult>(`/daily-notes/tidy${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ folder, format, moves }),
  });
}
