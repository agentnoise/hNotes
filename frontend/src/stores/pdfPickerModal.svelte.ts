/**
 * PDF picker modal (§55 Phase 2c) — the `/pdf` slash command opens this to
 * choose a workspace PDF and insert a `[[path]]` wikilink. The chosen path is
 * delivered to the caller-supplied callback.
 */
import { createModalStore } from './modalStore.svelte';

type OnPick = (path: string) => void;

const store = createModalStore<OnPick>();

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

/** Open the picker; `onPick` receives the selected PDF's workspace path. */
export function openPdfPicker(onPick: OnPick): void {
  store.open(onPick);
}

export function closePdfPicker(): void {
  store.close();
}

/** Choose a PDF: close the modal and invoke the pending callback. */
export function pickPdf(path: string): void {
  const onPick = store.getPayload();
  store.close();
  onPick?.(path);
}
