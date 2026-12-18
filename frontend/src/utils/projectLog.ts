/**
 * §76 log to project — pure helpers: the date an entry is logged under, and
 * the project folders to offer.
 */
import type { FileNode } from '../types';
import { isoDate } from './openTask';

/** The day to log under: the note's own date when its name is one
 *  (`2026-12-18.md`, a daily note), else `today`. */
export function logDateFor(path: string | null, today: Date = new Date()): string {
  const name = (path ?? '').split('/').pop() ?? '';
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:\.md)?$/i.exec(name);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return isoDate(today);
}

export interface ProjectChoice {
  path: string;
  name: string;
  modified: number;
}

/** The visible subfolders of the projects folder, most recently changed first. */
export function projectChoices(folder: FileNode | null): ProjectChoice[] {
  return (folder?.children ?? [])
    .filter((c) => c.is_dir && !c.name.startsWith('.'))
    .map((c) => ({ path: c.path, name: c.name, modified: c.modified ?? 0 }))
    .sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
}

/** Choices whose name contains every word of `query` (case-insensitive). */
export function filterProjects(choices: ProjectChoice[], query: string): ProjectChoice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return choices;
  return choices.filter((c) => words.every((w) => c.name.toLowerCase().includes(w)));
}

/** The text without the `→ [[…/Log#YYYY-MM-DD|Name]]` links earlier logs
 *  added after it, so logging a paragraph again doesn't copy them. */
export function withoutLogLinks(text: string): string {
  return text.replace(/[ \t]*→ \[\[[^\]|]*\/Log#\d{4}-\d{2}-\d{2}(?:\|[^\]]*)?\]\]/g, '').trim();
}
