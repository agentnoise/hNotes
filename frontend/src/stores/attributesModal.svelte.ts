/**
 * AttributesModal store — manages the open/close state for the attributes modal.
 *
 * The attributes modal is accessible from:
 * - The "Attributes" toolbar button in EditorToolbar
 * - The /attributes slash command
 * - The "Attributes" context menu item on file tree nodes
 *
 * Pure open/close — no payload — so this is the canonical example of
 * the `createModalStore<void>` shape.
 */
import { createModalStore } from './modalStore.svelte';

const store = createModalStore<void>();

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

export function openAttributesModal(): void {
  store.openEmpty();
}

export function closeAttributesModal(): void {
  store.close();
}

export function resetStore(): void {
  store.resetStore();
}
