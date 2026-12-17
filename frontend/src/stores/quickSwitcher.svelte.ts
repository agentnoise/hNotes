/**
 * §65 Quick Switcher (Ctrl/⌘+O).
 *
 * A leaner sibling of the ⌘/ command palette: fuzzy-jump to any note by
 * path/title. Reuses the already-loaded file tree (no backend round-trip) and
 * opens the pick as a tab. When the query is empty it lists the currently-open
 * tabs as a "recent" set. ⌘K full-text search stays the heavier surface.
 */

import type { FileNode } from '@app-types/index';
import { getTree } from '@stores/fileTree.svelte';
import { getOpenTabs, openTab } from '@stores/tabs.svelte';

/** A jump target: an openable leaf file in the workspace tree. */
export interface NoteEntry {
  /** Workspace-relative path (the tab id). */
  path: string;
  /** Basename shown as the primary label. */
  name: string;
}

/** Max rows rendered — keeps the list snappy on large workspaces. */
const MAX_RESULTS = 50;

let open = $state(false);

// --- Open state ---

export function isSwitcherOpen(): boolean {
  return open;
}

export function openSwitcher(): void {
  open = true;
}

export function closeSwitcher(): void {
  open = false;
}

export function toggleSwitcher(): void {
  open = !open;
}

// --- Note collection + fuzzy filtering (pure helpers, exported for tests) ---

/** Depth-first collect every openable leaf file (skips directories). */
export function flattenNotes(nodes: FileNode[]): NoteEntry[] {
  const out: NoteEntry[] = [];
  const walk = (list: FileNode[]): void => {
    for (const node of list) {
      if (node.is_dir) {
        if (node.children) walk(node.children);
      } else {
        out.push({ path: node.path, name: node.name });
      }
    }
  };
  walk(nodes);
  return out;
}

/** Whether every char of `needle` appears in order within `haystack`. */
function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j++) {
    if (haystack[j] === needle[i]) i++;
  }
  return i === needle.length;
}

/**
 * Rank notes against `query`. Empty query → the `recent` set (in order),
 * capped. Otherwise every whitespace term must hit the "name path" haystack;
 * results are ranked by how directly the query lands on the basename (an exact
 * / prefix / substring name hit beats a path-only or subsequence match).
 */
export function rankNotes(
  query: string,
  notes: NoteEntry[],
  recent: NoteEntry[],
): NoteEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return recent.slice(0, MAX_RESULTS);

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: { note: NoteEntry; score: number }[] = [];
  for (const note of notes) {
    const name = note.name.toLowerCase();
    const path = note.path.toLowerCase();
    const hay = `${name} ${path}`;
    // Each term must appear somewhere (substring) or as a subsequence of name.
    if (!tokens.every((t) => hay.includes(t) || isSubsequence(t, name))) continue;

    let score: number;
    if (name === q) score = 120;
    else if (name.startsWith(q)) score = 100;
    else if (name.includes(q)) score = 80;
    else if (path.includes(q)) score = 50;
    else if (isSubsequence(q, name)) score = 30;
    else score = 10;
    scored.push({ note, score });
  }
  // Stable-ish: higher score first, then shorter path (closer to root) first.
  scored.sort((a, b) => b.score - a.score || a.note.path.length - b.note.path.length);
  return scored.slice(0, MAX_RESULTS).map((s) => s.note);
}

/**
 * The visible result list for the current `query`, pulled live from the file
 * tree + open tabs. Empty query lists the open tabs as the recent set.
 */
export function filterNotes(query: string): NoteEntry[] {
  const notes = flattenNotes(getTree());
  const byPath = new Map(notes.map((n) => [n.path, n]));
  // Open tabs, most-recent last in the bar → show most-recent first.
  const recent: NoteEntry[] = [];
  for (const path of [...getOpenTabs()].reverse()) {
    const entry = byPath.get(path);
    if (entry) recent.push(entry);
  }
  return rankNotes(query, notes, recent);
}

/** Open the chosen note as a tab and close the switcher. */
export function selectNote(path: string): void {
  openTab(path, { preview: true });
  closeSwitcher();
}

/** Test isolation: close the switcher. */
export function resetStore(): void {
  open = false;
}
