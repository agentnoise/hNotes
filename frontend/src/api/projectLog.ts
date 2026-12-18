// §76 log to project: `POST /project-log` adds a dated entry to
// `<project>/Log.md`.

import { request } from './http';
import { rootQuery } from './url';

export interface LogEntryRequest {
  /** The project folder. */
  project: string;
  /** Markdown to log. */
  text: string;
  /** `YYYY-MM-DD`; the server's today when missing. */
  date?: string;
  /** The note the text came from, linked from the entry. */
  source?: string;
}

export interface LogEntryResult {
  log_path: string;
  date: string;
  /** Wikilink target of the entry's day: `<project>/Log#YYYY-MM-DD`. */
  link: string;
  project_name: string;
  created: boolean;
}

export async function logToProject(entry: LogEntryRequest, root?: string): Promise<LogEntryResult> {
  return request<LogEntryResult>(`/project-log${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}
