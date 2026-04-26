/**
 * Multi-select store — tracks selected file tree items for bulk operations.
 * Separate from single-note selection (selectedNote.svelte.ts).
 * Uses SvelteSet for the selection set (provides fine-grained reactivity for
 * add/delete/clear operations) and $state for scalar values like lastClickedPath
 * (the correct Svelte 5 pattern for non-collection reactive state).
 */
import type { FileNode } from '@app-types/index';
import { SvelteSet } from 'svelte/reactivity';

/** Reactive set of selected paths. SvelteSet triggers granular UI updates on add/delete. */
const selectedPaths = new SvelteSet<string>();

/** Path of the last-clicked item (anchor for Shift+Click range selection).
 *  Uses $state because it's a scalar value, not a collection. */
let lastClickedPath: string | null = $state<string | null>(null);

export function getLastClickedPath(): string | null {
  return lastClickedPath;
}

export function setLastClickedPath(path: string | null): void {
  lastClickedPath = path;
}

export function isMultiSelected(path: string): boolean {
  return selectedPaths.has(path);
}

export function addToSelection(path: string): void {
  selectedPaths.add(path);
}

export function removeFromSelection(path: string): void {
  selectedPaths.delete(path);
}

export function toggleInSelection(path: string): void {
  if (selectedPaths.has(path)) {
    selectedPaths.delete(path);
  } else {
    selectedPaths.add(path);
  }
}

export function clearMultiSelection(): void {
  selectedPaths.clear();
  lastClickedPath = null;
}

export function getMultiSelectedPaths(): string[] {
  return [...selectedPaths];
}

export function getMultiSelectionCount(): number {
  return selectedPaths.size;
}

/**
 * Flatten tree nodes to depth-first ordered paths,
 * only including items whose parent folders are expanded.
 */
export function flattenTree(
  nodes: FileNode[],
  isExpandedFn: (path: string) => boolean,
): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    result.push(node.path);
    if (node.is_dir && node.children && isExpandedFn(node.path)) {
      result.push(...flattenTree(node.children, isExpandedFn));
    }
  }
  return result;
}

/** Select all paths in the given array */
export function selectAll(paths: string[]): void {
  for (const p of paths) {
    selectedPaths.add(p);
  }
}

/**
 * Select a range from `from` to `to` (inclusive) in a flat path array.
 * Order doesn't matter — start/end are computed from min/max indices.
 */
export function selectRange(flatPaths: string[], from: string, to: string): void {
  const fromIdx = flatPaths.indexOf(from);
  const toIdx = flatPaths.indexOf(to);
  if (fromIdx === -1 || toIdx === -1) return;
  const start = Math.min(fromIdx, toIdx);
  const end = Math.max(fromIdx, toIdx);
  for (let i = start; i <= end; i++) {
    selectedPaths.add(flatPaths[i]);
  }
}

/** Reset store (for testing) */
export function resetMultiSelect(): void {
  selectedPaths.clear();
  lastClickedPath = null;
}