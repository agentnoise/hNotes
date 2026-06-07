/**
 * WikilinkCreate store — shared state for the "create note from wikilink" modal.
 *
 * Both NoteEditor and NoteViewer handle wikilink clicks that may
 * reference a non-existent note. This store centralizes the confirm/cancel
 * modal state so the ConfirmModal only needs to be rendered once.
 *
 * Only one of NoteEditor or NoteViewer is mounted at a time (edit vs view mode),
 * so there is no conflict from shared state.
 */

import { getTree, createNewNote } from '@stores/fileTree.svelte';
import { openTab } from '@stores/tabs.svelte';
import { resolveWikilink } from '@utils/wikilinkResolver';
import { showToast } from '@stores/toast.svelte';
import { createModalStore } from './modalStore.svelte';

const store = createModalStore<string>();

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

export function getTargetName(): string {
  return store.getPayload() ?? '';
}

export function openWikilinkCreate(name: string): void {
  store.open(name);
}

/** Resolve a wikilink target: navigate if it exists, otherwise open the create modal.
 *  Returns true if the target existed and navigation occurred. */
export function resolveWikilinkClick(wikilinkTarget: string): boolean {
  const tree = getTree();
  const resolution = resolveWikilink(wikilinkTarget, tree);

  if (resolution && resolution.exists) {
    // One path for all kinds: openTab() with the full path including its
    // extension (.hnotesdb / .whiteboard / .diagram, or none for notes).
    // App.svelte's activeTab → tabKind dispatch then calls the right
    // navigateTo*() and loads content. Calling navigateToDatabase etc.
    // directly here only pushed the URL and never opened a tab, so
    // wikilinks to databases/whiteboards/diagrams appeared to do nothing.
    openTab(resolution.path);
    return true;
  }

  openWikilinkCreate(wikilinkTarget);
  return false;
}

/** Confirm creation — create the note and navigate to it */
export function handleConfirmCreate(): void {
  const name = store.getPayload() ?? '';
  store.close();
  createNewNote(null, name).then((newPath: string | null) => {
    if (newPath) {
      openTab(newPath);
    } else {
      showToast(`Failed to create note "${name}"`);
    }
  });
}

/** Cancel the modal */
export function handleCancelCreate(): void {
  store.close();
}
