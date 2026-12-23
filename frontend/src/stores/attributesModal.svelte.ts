/**
 * AttributesModal store — manages the open/close state for the attributes modal.
 * It edits the note in the editor. Opened with a path, it waits until the
 * editor holds that note (the file tree opens the note it was clicked on).
 *
 * The attributes modal is accessible from:
 * - The "Attributes" toolbar button in EditorToolbar
 * - The /attributes slash command
 * - The "Attributes" context menu item on file tree nodes
 */
import { createModalStore } from './modalStore.svelte';

const store = createModalStore<string>();

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

/** The note it was opened for, or null for the one in the editor. */
export function getTargetPath(): string | null {
  return store.getPayload();
}

export function openAttributesModal(path?: string): void {
  if (path) store.open(path);
  else store.openEmpty();
}

export function closeAttributesModal(): void {
  store.close();
}

export function resetStore(): void {
  store.resetStore();
}
