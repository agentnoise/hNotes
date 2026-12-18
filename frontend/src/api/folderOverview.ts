// Live statistics for a folder's overview page:
// `GET /api/v1/folder-overview?path=&root=`. Read-only on the backend.

import { request } from './http';
import { rootQuery } from './url';

export interface FolderFileCounts {
  notes: number;
  databases: number;
  whiteboards: number;
  written_notes: number;
  pdfs: number;
}

export interface FolderRecentNote {
  path: string;
  name: string;
  /** Unix milliseconds. */
  modified: number;
}

export interface FolderSubfolder {
  name: string;
  path: string;
  /** Notes anywhere below it. */
  notes: number;
  last_modified: number | null;
  overview_path: string | null;
  /** Open tasks below it: markdown checkboxes and task-database rows. */
  open_tasks: number;
}

export interface FolderDatabase {
  name: string;
  path: string;
  /** Null when the file could not be read as a database. */
  rows: number | null;
}

export interface FolderOpenTask {
  /** The note, or the database file. */
  path: string;
  text: string;
  /** A `- [ ]` line in a note, or an open row of a task database (§71). */
  source: 'markdown' | 'database';
  /** Markdown tasks only: 1-based line. */
  line_number?: number;
  /** Database tasks only. */
  row_id?: string;
  /** Database tasks only; absent when no status is set. */
  status?: string;
  /** Database tasks only: `YYYY-MM-DD`, when set. */
  due?: string;
}

export interface FolderOverview {
  /** Workspace-relative folder path (`''` = workspace root). */
  folder: string;
  name: string;
  /** Everything below the folder, recursively. */
  counts: FolderFileCounts;
  last_modified: number | null;
  /** Newest first, at most 8. */
  recent: FolderRecentNote[];
  /** Immediate subfolders, by name. */
  subfolders: FolderSubfolder[];
  /** Every database below the folder, by path. */
  databases: FolderDatabase[];
  /** Markdown checkboxes and task-database rows below the folder. `open_items`
   *  (at most 10): due within 7 days or overdue first, then most recently changed. */
  tasks: { open: number; done: number; open_items: FolderOpenTask[] };
}

/** Task filters (only tasks are filtered; files are always counted). */
export interface FolderOverviewOptions {
  /** Leave out tasks under folders named `Archived` (any depth). */
  skipArchivedTasks?: boolean;
  /** Only tasks under these folders (empty = everywhere). */
  taskFolders?: string[];
  /** Leave out tasks under these folders. */
  skipTaskFolders?: string[];
}

export async function getFolderOverview(
  folder: string,
  root?: string,
  options: FolderOverviewOptions = {},
): Promise<FolderOverview> {
  const params = new URLSearchParams({ path: folder });
  if (root) params.set('root', root);
  if (options.skipArchivedTasks) params.set('skip_archived_tasks', 'true');
  // Lists travel newline-separated (folder names can contain commas).
  if (options.taskFolders?.length) params.set('task_folders', options.taskFolders.join('\n'));
  if (options.skipTaskFolders?.length) params.set('skip_task_folders', options.skipTaskFolders.join('\n'));
  return request<FolderOverview>(`/folder-overview?${params.toString()}`);
}

/** What `POST /database-tasks/done` changed. */
export interface TaskStatusChange {
  status: string;
  /** The status before; null when the cell was empty. */
  previous: string | null;
}

/** Tick a task-database row done (or open it again with `done: false`, or
 *  set `status` exactly, e.g. to undo). */
export async function setDatabaseTaskDone(
  path: string,
  rowId: string,
  opts: { done?: boolean; status?: string } = {},
  root?: string,
): Promise<TaskStatusChange> {
  return request<TaskStatusChange>(`/database-tasks/done${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ path, row_id: rowId, done: opts.done ?? true, status: opts.status }),
  });
}
