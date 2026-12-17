// Live statistics for a folder's overview page:
// `GET /api/v1/folder-overview?path=&root=`. Read-only on the backend.

import { request } from './http';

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
  /** Open markdown tasks below it. */
  open_tasks: number;
}

export interface FolderDatabase {
  name: string;
  path: string;
  /** Null when the file could not be read as a database. */
  rows: number | null;
}

export interface FolderOpenTask {
  path: string;
  line_number: number;
  text: string;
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
  /** Markdown checkbox tasks below the folder; `open_items` capped at 10. */
  tasks: { open: number; done: number; open_items: FolderOpenTask[] };
}

export async function getFolderOverview(folder: string, root?: string): Promise<FolderOverview> {
  const params = new URLSearchParams({ path: folder });
  if (root) params.set('root', root);
  return request<FolderOverview>(`/folder-overview?${params.toString()}`);
}
