/**
 * CreateNotebookModal store — state for the "create notebook" modal.
 *
 * Built on `createCanvasModalStore`, the shared factory that also
 * powers the whiteboard and diagram create modals. Wraps the notebook
 * create API + navigator with the same open/confirm/close lifecycle.
 */

import { createNotebook } from './notebook.svelte';
import { navigateToNotebook } from './router.svelte';
import { createCanvasModalStore } from './canvasModalStore.svelte';

const store = createCanvasModalStore({
  defaultName: 'Untitled Notebook',
  extension: 'notebook',
  create: createNotebook,
  navigate: navigateToNotebook,
});

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

export function getParentPath(): string | undefined {
  return store.getParentPath();
}

export function openCreateNotebookModal(
  folderPath?: string,
  callback?: (notebookName: string) => void,
): void {
  store.open(folderPath, callback);
}

export function closeCreateNotebookModal(): void {
  store.close();
}

export async function confirmCreateNotebook(name: string): Promise<void> {
  await store.confirm(name);
}

export function resetStore(): void {
  store.resetStore();
}
