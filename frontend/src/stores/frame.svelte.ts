/**
 * Frame store — which frame the app is drawn in: AppShell (Classic) or
 * NotebookShell. It follows the layout, but only once the open page is safely
 * saved: a new frame opens the page afresh, so unsaved typing would be gone.
 */
import { showToast } from '@stores/toast.svelte';
import { isNotebookLayout } from '@stores/layout.svelte';
import { flushAutoSave, getEditingPath, hasUnsavedChanges } from '@stores/noteEditor.svelte';
import { loadNote } from '@stores/noteViewer.svelte';
import { flushSave as flushWhiteboard } from '@stores/whiteboard.svelte';
import { flushSave as flushWrittenNote } from '@stores/writtenNote.svelte';
import { flushAnnotations } from '@stores/pdfViewer.svelte';

let notebookFrame = $state(isNotebookLayout());
let changing = false;

/** Whether the Notebook frame is the one on screen. */
export function isNotebookFrame(): boolean {
  return notebookFrame;
}

/** Bring the frame in line with the layout. When the open note can't be saved,
 *  the old frame stays, with the text; call again once it is saved. */
export async function followLayout(): Promise<void> {
  if (changing || notebookFrame === isNotebookLayout()) return;
  changing = true;
  try {
    await Promise.all([flushWhiteboard(), flushWrittenNote(), flushAnnotations()]);
    const path = getEditingPath();
    if (path) {
      if (hasUnsavedChanges()) await flushAutoSave();
      if (hasUnsavedChanges()) {
        showToast("This note isn't saved yet. The layout changes once it is.");
        return;
      }
      await loadNote(path);
    }
    notebookFrame = isNotebookLayout();
  } finally {
    changing = false;
  }
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  notebookFrame = isNotebookLayout();
  changing = false;
}
