/**
 * CreateWhiteboardModal store — state for the "create whiteboard" modal.
 *
 * Built on `createCanvasModalStore`, which bakes in the shared flow with
 * createDiagramModal: open with optional parent path + afterCreate
 * callback, confirm with name → default-name fallback → backend create →
 * strip extension → callback → refreshTree → navigate.
 */

import { createWhiteboard } from './whiteboard.svelte';
import { openTab } from './tabs.svelte';
import { createCanvasModalStore } from './canvasModalStore.svelte';

const store = createCanvasModalStore({
  defaultName: 'Untitled Whiteboard',
  extension: 'whiteboard',
  create: createWhiteboard,
  // The open tab decides what is shown, and sets the address.
  navigate: (path) => openTab(path),
});

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

export function getParentPath(): string | undefined {
  return store.getParentPath();
}

export function openCreateWhiteboardModal(
  folderPath?: string,
  callback?: (whiteboardName: string) => void,
): void {
  store.open(folderPath, callback);
}

export function closeCreateWhiteboardModal(): void {
  store.close();
}

export async function confirmCreateWhiteboard(name: string): Promise<void> {
  await store.confirm(name);
}

export function resetStore(): void {
  store.resetStore();
}
