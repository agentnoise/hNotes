/**
 * Mindmap store (§34 Workspace Mindmap).
 *
 * Holds the ephemeral state for the radial workspace mindmap overlay:
 *   - open/close
 *   - which folders are collapsed (reset each time the overlay opens)
 *   - the asynchronously-loaded backlink (cross-link) edges
 *   - the hovered node (for highlighting its backlink connections)
 *
 * The graph itself is derived in the component from the live file tree plus
 * these backlink edges — nothing is persisted and no `.mindmap` file exists.
 */

import { SvelteSet } from 'svelte/reactivity';
import { getTree, getCurrentRootPath } from './fileTree.svelte';
import { getActiveWorkspace } from './workspaceStore.svelte';
import { getNote } from '@api/client';
import {
  buildBacklinkEdges,
  collectNotePaths,
  type MindmapGraphEdge,
} from '@utils/mindmapLayout';

let open = $state(false);
let collapsed = new SvelteSet<string>();
let backlinkEdges = $state<MindmapGraphEdge[]>([]);
let backlinksLoading = $state(false);
let hoveredId = $state<string | null>(null);

/** Monotonic token so a stale async backlink scan can't overwrite a newer one. */
let scanToken = 0;

/** Whether the mindmap overlay is open. */
export function isOpen(): boolean {
  return open;
}

/** Backlink (dashed cross-link) edges, populated after an async scan. */
export function getBacklinkEdges(): MindmapGraphEdge[] {
  return backlinkEdges;
}

/** Whether the backlink scan is in flight. */
export function isBacklinksLoading(): boolean {
  return backlinksLoading;
}

/** Currently hovered node id (for backlink highlighting), or null. */
export function getHoveredId(): string | null {
  return hoveredId;
}

export function setHoveredId(id: string | null): void {
  hoveredId = id;
}

/** Whether a given folder path is collapsed in the mindmap. */
export function isCollapsed(path: string): boolean {
  return collapsed.has(path);
}

/** Read-only view of the collapsed set (reactive). */
export function getCollapsed(): SvelteSet<string> {
  return collapsed;
}

/** Toggle a folder's collapsed state. */
export function toggleCollapse(path: string): void {
  if (collapsed.has(path)) collapsed.delete(path);
  else collapsed.add(path);
}

/** Display label for the workspace (center node). */
export function getWorkspaceName(): string {
  const ws = getActiveWorkspace();
  if (ws?.name) return ws.name;
  const root = getCurrentRootPath();
  if (root) {
    const base = root.replace(/\/+$/, '').split('/').pop();
    if (base) return base;
  }
  return 'Workspace';
}

/**
 * Open the overlay. State is recomputed fresh: the collapsed set is cleared
 * (fully expanded) and a backlink scan kicks off in the background.
 */
export function openMindmap(): void {
  open = true;
  collapsed.clear();
  hoveredId = null;
  backlinkEdges = [];
  void loadBacklinks();
}

/** Close the overlay and discard ephemeral state. */
export function closeMindmap(): void {
  open = false;
  collapsed.clear();
  hoveredId = null;
  backlinkEdges = [];
  scanToken++; // invalidate any in-flight scan
  backlinksLoading = false;
}

/**
 * Scan every note in the tree for wikilinks and build the backlink edge set.
 * There is no global backlink index, so this loads each note once (the same
 * cost as the per-note backlinks panel). Runs after the tree is already
 * rendered, so the map appears immediately and cross-links fill in.
 */
export async function loadBacklinks(): Promise<void> {
  const token = ++scanToken;
  const tree = getTree();
  const notePaths = collectNotePaths(tree);
  if (notePaths.length === 0) {
    backlinkEdges = [];
    return;
  }

  backlinksLoading = true;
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

  backlinkEdges = buildBacklinkEdges(contents, tree);
  backlinksLoading = false;
}

/** Reset store state (for testing). */
export function resetStore(): void {
  open = false;
  collapsed.clear();
  backlinkEdges = [];
  backlinksLoading = false;
  hoveredId = null;
  scanToken = 0;
}
