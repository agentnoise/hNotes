/**
 * Global graph store (§66 Global Graph View).
 *
 * Holds the ephemeral state for the vault-wide force-directed graph overlay:
 *   - open/close
 *   - the asynchronously-loaded graph data (nodes + wikilink edges)
 *   - view controls (folder/tag filter, orphan toggle, search highlight,
 *     local-graph focus + depth)
 *
 * Like the mindmap (§34), nothing is persisted and no `.graph` file exists —
 * the graph is rebuilt from the live tree + note contents each time it opens
 * (or on an explicit rebuild). Layout + rendering live in the overlay component.
 */

import { getTree, getCurrentRootPath } from './fileTree.svelte';
import { getNote } from '@api/client';
import {
  buildGraphData,
  collectNotePaths,
  type GraphData,
} from '@utils/globalGraph';

let open = $state(false);
let loading = $state(false);
let data = $state<GraphData>({ nodes: [], edges: [] });

/** View controls. */
let folderFilter = $state<string>(''); // '' = all folders
let tagFilter = $state<string>(''); // '' = all tags
let hideOrphans = $state(false);
let search = $state('');
let focusId = $state<string | null>(null); // local-graph focus (null = whole vault)
let focusDepth = $state(1);

/** Monotonic token so a stale async scan can't overwrite a newer one. */
let scanToken = 0;

export function isOpen(): boolean {
  return open;
}

export function isLoading(): boolean {
  return loading;
}

export function getGraphData(): GraphData {
  return data;
}

export function getFolderFilter(): string {
  return folderFilter;
}
export function setFolderFilter(v: string): void {
  folderFilter = v;
}

export function getTagFilter(): string {
  return tagFilter;
}
export function setTagFilter(v: string): void {
  tagFilter = v;
}

export function getHideOrphans(): boolean {
  return hideOrphans;
}
export function setHideOrphans(v: boolean): void {
  hideOrphans = v;
}

export function getSearch(): string {
  return search;
}
export function setSearch(v: string): void {
  search = v;
}

export function getFocusId(): string | null {
  return focusId;
}
export function setFocusId(id: string | null): void {
  focusId = id;
}

export function getFocusDepth(): number {
  return focusDepth;
}
export function setFocusDepth(n: number): void {
  focusDepth = Math.max(1, Math.min(5, Math.round(n)));
}

/** Sorted, de-duplicated list of every folder that contains a note. */
export function getFolders(): string[] {
  const set = new Set<string>();
  for (const n of data.nodes) if (n.folder) set.add(n.folder);
  return [...set].sort();
}

/** Sorted, de-duplicated list of every tag used across the vault. */
export function getTags(): string[] {
  const set = new Set<string>();
  for (const n of data.nodes) for (const t of n.tags) set.add(t);
  return [...set].sort();
}

/**
 * Open the overlay. View controls reset and the graph rebuilds in the
 * background (the overlay shows a loading state until the scan resolves).
 */
export function openGraph(): void {
  open = true;
  folderFilter = '';
  tagFilter = '';
  hideOrphans = false;
  search = '';
  focusId = null;
  focusDepth = 1;
  data = { nodes: [], edges: [] };
  void rebuild();
}

export function closeGraph(): void {
  open = false;
  data = { nodes: [], edges: [] };
  scanToken++; // invalidate any in-flight scan
  loading = false;
}

/**
 * Rebuild the graph from the current tree: load every note once and assemble
 * the node/edge set. There is no global link index, so this loads each note
 * (the same cost as the mindmap's backlink scan).
 */
export async function rebuild(): Promise<void> {
  const token = ++scanToken;
  const tree = getTree();
  const notePaths = collectNotePaths(tree);
  if (notePaths.length === 0) {
    data = { nodes: [], edges: [] };
    loading = false;
    return;
  }

  loading = true;
  const root = getCurrentRootPath() || undefined;

  const results = await Promise.allSettled(
    notePaths.map(async (path) => {
      const res = await getNote(path, root);
      return { path, content: res.content };
    }),
  );

  // A newer scan (or a close) superseded us — drop these results.
  if (token !== scanToken) return;

  const contents: { path: string; content: string }[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') contents.push(r.value);
  }

  data = buildGraphData(tree, contents);
  loading = false;
}

/** Reset store state (for testing). */
export function resetStore(): void {
  open = false;
  loading = false;
  data = { nodes: [], edges: [] };
  folderFilter = '';
  tagFilter = '';
  hideOrphans = false;
  search = '';
  focusId = null;
  focusDepth = 1;
  scanToken = 0;
}
