/**
 * Folder overview notes: each folder's hidden note `a/b/.b.md`, created by the
 * backend alongside the folder (mirrors `overview_note_name` in Rust). The app
 * shows it as the folder's page, under the folder's own name.
 */

function normalize(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/** Workspace-relative path of a folder's overview note
 *  (`projects` → `projects/.projects.md`). */
export function overviewNotePath(folderPath: string): string {
  const norm = normalize(folderPath);
  const name = norm.split('/').pop() ?? norm;
  return `${norm}/.${name}.md`;
}

/** The folder whose overview note `path` is (`a/b/.b.md` → `a/b`), else null. */
export function overviewFolderOf(path: string): string | null {
  const norm = normalize(path);
  const slash = norm.lastIndexOf('/');
  if (slash === -1) return null;
  const folder = norm.slice(0, slash);
  return overviewNotePath(folder) === norm ? folder : null;
}

/** True when `path` is a folder's overview note (`a/b/.b.md`). */
export function isOverviewNotePath(path: string): boolean {
  return overviewFolderOf(path) !== null;
}

/** Display name for a note path: the folder's name for an overview note,
 *  otherwise null (the caller uses its usual file-name label). */
export function overviewDisplayName(path: string): string | null {
  const folder = overviewFolderOf(path);
  return folder === null ? null : (folder.split('/').pop() ?? folder);
}

/** Where `path` ends up after `oldPath` (a file or folder) moved to `newPath`,
 *  or null when the move doesn't affect it. A renamed folder's page moves with
 *  it: the backend renames `a/.a.md` to `b/.b.md`. */
export function pathAfterMove(path: string, oldPath: string, newPath: string): string | null {
  if (path === oldPath) return newPath;
  if (path === overviewNotePath(oldPath)) return overviewNotePath(newPath);
  if (path.startsWith(`${oldPath}/`)) return newPath + path.slice(oldPath.length);
  return null;
}
