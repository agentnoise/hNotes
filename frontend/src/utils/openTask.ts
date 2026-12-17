// Display helpers for the open tasks listed by `GET /folder-overview`
// (Today page, folder overview panel): markdown checkboxes and task-database
// rows (§71).

import type { FolderOpenTask } from '@api/folderOverview';

/** Stable key for `{#each}`. */
export function openTaskKey(task: FolderOpenTask): string {
  return task.source === 'database'
    ? `${task.path}#${task.row_id ?? ''}`
    : `${task.path}:${task.line_number ?? 0}`;
}

/** Local calendar date as `YYYY-MM-DD`. */
export function isoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Due-date state relative to `today` (`YYYY-MM-DD`). */
export function dueState(task: FolderOpenTask, today: string): 'overdue' | 'today' | 'later' | null {
  const due = task.due?.slice(0, 10);
  if (!due) return null;
  if (due < today) return 'overdue';
  return due === today ? 'today' : 'later';
}

/** "due Oct 24", "due today", "overdue · Oct 2", or '' when no due date. */
export function dueLabel(task: FolderOpenTask, today: string): string {
  const state = dueState(task, today);
  if (!state) return '';
  if (state === 'today') return 'due today';
  const [y, m, d] = task.due!.slice(0, 10).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const sameYear = y === Number(today.slice(0, 4));
  const text = date.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  return state === 'overdue' ? `overdue · ${text}` : `due ${text}`;
}

/** Where the task lives, for a list row: a database task's folder (the
 *  project — task databases are usually all called "Task"), else the note. */
export function taskLocation(task: FolderOpenTask): string {
  const parts = task.path.split('/');
  if (task.source === 'database' && parts.length > 1) return parts[parts.length - 2];
  return parts[parts.length - 1].replace(/\.md$/i, '');
}

/** Metadata line: status · due · location (empty parts left out). */
export function openTaskMeta(task: FolderOpenTask, today: string, withLocation = true): string {
  return [task.status ?? '', dueLabel(task, today), withLocation ? taskLocation(task) : '']
    .filter(Boolean)
    .join(' · ');
}
