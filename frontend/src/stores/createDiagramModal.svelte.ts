/**
 * CreateDiagramModal store — state for the "create diagram" modal.
 *
 * Follows the createItemModal pattern: open/close state, parent path,
 * and an optional afterCreate callback that fires BEFORE navigation
 * (so the caller can insert a [[wikilink]] into the current editor).
 */

import { createDiagram } from './diagram.svelte';
import { refreshTree } from './fileTree.svelte';
import { navigateToDiagram } from './router.svelte';

let isOpen = $state(false);
let parentPath = $state<string | undefined>(undefined);
let afterCreateCallback = $state<((diagramName: string) => void) | null>(null);

export function getIsOpen(): boolean {
  return isOpen;
}

export function getParentPath(): string | undefined {
  return parentPath;
}

export function openCreateDiagramModal(
  folderPath?: string,
  callback?: (diagramName: string) => void,
): void {
  parentPath = folderPath;
  afterCreateCallback = callback ?? null;
  isOpen = true;
}

export function closeCreateDiagramModal(): void {
  isOpen = false;
  parentPath = undefined;
  afterCreateCallback = null;
}

export async function confirmCreateDiagram(name: string): Promise<void> {
  isOpen = false;
  const cb = afterCreateCallback;
  afterCreateCallback = null;

  const rawName = name.trim() || 'Untitled Diagram';
  const res = await createDiagram(rawName, parentPath);
  if (!res) return;

  if (cb) {
    const dgName = res.path.split('/').pop()?.replace(/\.diagram$/, '') ?? rawName;
    cb(dgName);
  }

  await refreshTree();
  navigateToDiagram(res.path);
}

export function resetStore(): void {
  isOpen = false;
  parentPath = undefined;
  afterCreateCallback = null;
}