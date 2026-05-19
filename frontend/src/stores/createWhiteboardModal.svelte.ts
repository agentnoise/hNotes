/**
 * CreateWhiteboardModal store — state for the "create whiteboard" modal.
 *
 * Follows the createItemModal pattern: open/close state, parent path,
 * and an optional afterCreate callback that fires BEFORE navigation
 * (so the caller can insert a [[wikilink]] into the current editor).
 */

import { createWhiteboard } from './whiteboard.svelte';
import { refreshTree } from './fileTree.svelte';
import { navigateToWhiteboard } from './router.svelte';

let isOpen = $state(false);
let parentPath = $state<string | undefined>(undefined);
let afterCreateCallback = $state<((whiteboardName: string) => void) | null>(null);

export function getIsOpen(): boolean {
  return isOpen;
}

export function getParentPath(): string | undefined {
  return parentPath;
}

export function openCreateWhiteboardModal(
  folderPath?: string,
  callback?: (whiteboardName: string) => void,
): void {
  parentPath = folderPath;
  afterCreateCallback = callback ?? null;
  isOpen = true;
}

export function closeCreateWhiteboardModal(): void {
  isOpen = false;
  parentPath = undefined;
  afterCreateCallback = null;
}

export async function confirmCreateWhiteboard(name: string): Promise<void> {
  isOpen = false;
  const cb = afterCreateCallback;
  afterCreateCallback = null;

  const rawName = name.trim() || 'Untitled Whiteboard';
  const res = await createWhiteboard(rawName, parentPath);
  if (!res) return;

  if (cb) {
    const wbName = res.path.split('/').pop()?.replace(/\.whiteboard$/, '') ?? rawName;
    cb(wbName);
  }

  await refreshTree();
  navigateToWhiteboard(res.path);
}

export function resetStore(): void {
  isOpen = false;
  parentPath = undefined;
  afterCreateCallback = null;
}