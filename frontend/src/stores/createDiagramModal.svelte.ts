/**
 * CreateDiagramModal store — state for the "create diagram" modal.
 *
 * Built on `createCanvasModalStore`, which bakes in the shared flow with
 * createWhiteboardModal: open with optional parent path + afterCreate
 * callback, confirm with name → default-name fallback → backend create →
 * strip extension → callback → refreshTree → navigate.
 */

import { createDiagram } from './diagram.svelte';
import { navigateToDiagram } from './router.svelte';
import { createCanvasModalStore } from './canvasModalStore.svelte';

const store = createCanvasModalStore({
  defaultName: 'Untitled Diagram',
  extension: 'diagram',
  create: createDiagram,
  navigate: navigateToDiagram,
});

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

export function getParentPath(): string | undefined {
  return store.getParentPath();
}

export function openCreateDiagramModal(
  folderPath?: string,
  callback?: (diagramName: string) => void,
): void {
  store.open(folderPath, callback);
}

export function closeCreateDiagramModal(): void {
  store.close();
}

export async function confirmCreateDiagram(name: string): Promise<void> {
  await store.confirm(name);
}

export function resetStore(): void {
  store.resetStore();
}
