/**
 * The table of contents of the Notebook layout: a line for each
 * top-level folder, which unfolds to what is in it. Pure functions over the file tree.
 */
import type { FileNode } from '@app-types/index';
import { holdsAny } from '@utils/notebookPages';

/** More lines than this in a folder, and the rest waits behind "n more". */
export const CHAPTER_LINES = 10;

export interface Chapter {
  /** The folder's path; '' for the files that are in no folder. */
  path: string;
  name: string;
  folder: FileNode | null;
  nodes: FileNode[];
  /** Files in it, in all folders below too. */
  files: number;
}

/** How many files are in these, in all folders below too. Every count of a
 *  folder in the Notebook layout is this one. */
export function countFiles(nodes: FileNode[]): number {
  return nodes.reduce((n, node) => n + (node.is_dir ? countFiles(node.children ?? []) : 1), 0);
}

/** A chapter for each top-level folder, in tree order, then the loose files. */
export function chaptersOf(tree: FileNode[]): Chapter[] {
  const chapters = tree
    .filter((n) => n.is_dir)
    .map((folder): Chapter => {
      const nodes = folder.children ?? [];
      return { path: folder.path, name: folder.name, folder, nodes, files: countFiles(nodes) };
    });
  const loose = tree.filter((n) => !n.is_dir);
  if (loose.length) chapters.push({ path: '', name: 'Loose files', folder: null, nodes: loose, files: loose.length });
  return chapters;
}

/** The lines shown at first: all of them, unless that hides only one. */
export function firstLines<T>(lines: T[]): T[] {
  return lines.length > CHAPTER_LINES + 1 ? lines.slice(0, CHAPTER_LINES) : lines;
}

export interface JournalLine {
  name: 'month' | 'earlier';
  /** The month to turn to, as YYYY-MM. */
  month: string;
  days: number;
}

/** The journal's lines: its last three months, then all before them. */
export function journalLines(days: { date: string }[]): JournalLine[] {
  const count = new Map<string, number>();
  for (const { date } of days) count.set(date.slice(0, 7), (count.get(date.slice(0, 7)) ?? 0) + 1);
  const months = [...count.keys()].sort().reverse();
  const lines = months.slice(0, 3).map((month): JournalLine => ({ name: 'month', month, days: count.get(month)! }));
  const before = months.slice(3);
  if (before.length) lines.push({ name: 'earlier', month: before[0], days: before.reduce((n, m) => n + count.get(m)!, 0) });
  return lines;
}

/** What is in the journal's folder besides the days and the folders they are
 *  kept in. `inside` is the daily-note folder. */
export function besideDays(nodes: FileNode[], inside: string, days: { path: string }[]): FileNode[] {
  const paths = new Set(days.map((d) => d.path));
  return nodes
    .flatMap((n) => (n.is_dir && n.path === inside ? (n.children ?? []) : [n]))
    .filter((n) => !holdsAny(n, paths));
}

/** "1 file", "4 files", "No files". */
export function filesLabel(n: number): string {
  return n === 0 ? 'No files' : n === 1 ? '1 file' : `${n} files`;
}
