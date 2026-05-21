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

import { getTree } from '@stores/fileTree.svelte';
import { openTab } from '@stores/tabs.svelte';
import { createNewNote } from '@stores/fileTree.svelte';
import { resolveWikilink } from '@utils/wikilinkResolver';
import { showToast } from '@stores/toast.svelte';
import { navigateToDatabase, navigateToWhiteboard, navigateToDiagram } from '@stores/router.svelte';

let isOpen = $state(false);
let targetName = $state('');

export function getIsOpen(): boolean {
  return isOpen;
}

export function getTargetName(): string {
  return targetName;
}

export function openWikilinkCreate(name: string): void {
  targetName = name;
  isOpen = true;
}

/** Resolve a wikilink target: navigate if it exists, otherwise open the create modal.
 *  Returns true if the target existed and navigation occurred. */
export function resolveWikilinkClick(wikilinkTarget: string): boolean {
  const tree = getTree();
  const resolution = resolveWikilink(wikilinkTarget, tree);

  if (resolution && resolution.exists) {
    if (resolution.path.endsWith('.hnotesdb')) {
      navigateToDatabase(resolution.path.replace(/\.hnotesdb$/, ''));
    } else if (resolution.path.endsWith('.whiteboard')) {
      navigateToWhiteboard(resolution.path);
    } else if (resolution.path.endsWith('.diagram')) {
      navigateToDiagram(resolution.path);
    } else {
      // openTab() — not setSelectedPath() — so the activeTab→loadNote
      // effect in App.svelte fires and the editor actually fetches the
      // content. setSelectedPath alone only updates the tree highlight
      // and the editor sits on "Preparing editor…" forever.
      openTab(resolution.path);
    }
    return true;
  }

  openWikilinkCreate(wikilinkTarget);
  return false;
}

/** Confirm creation — create the note and navigate to it */
export function handleConfirmCreate(): void {
  const name = targetName;
  isOpen = false;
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
  isOpen = false;
}