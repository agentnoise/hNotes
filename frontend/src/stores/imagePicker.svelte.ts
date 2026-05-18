/**
 * ImagePicker store — open/close state for the in-note image picker modal.
 * Uses Svelte 5 runes. Mirrors attributesModal.svelte.ts.
 *
 * The TipTap editor instance is NOT held here — it is recreated on every
 * note switch, so a module-level ref would go stale. NoteEditor.svelte
 * owns the live `editor` and passes it to `<ImagePicker>`, which calls
 * `insertImage(editor, …)` at insert time.
 *
 * Opened from the `/image` slash command and the editor toolbar button.
 */

import type { Editor } from '@tiptap/core';
import type { ImageAlignment } from '@utils/imageNode';

/** Whether the image picker modal is open. */
let isOpen = $state<boolean>(false);

/** Get whether the image picker modal is open. */
export function getIsOpen(): boolean {
  return isOpen;
}

/** Open the image picker modal. */
export function openImagePicker(): void {
  isOpen = true;
}

/** Close the image picker modal. */
export function closeImagePicker(): void {
  isOpen = false;
}

/**
 * Insert an image node at the current selection and close the picker.
 * `src` is the workspace-relative asset path (e.g. `.assets/images/x.jpg`).
 */
export function insertImage(
  editor: Editor,
  src: string,
  alt = '',
  attrs?: { width?: string; alignment?: ImageAlignment },
): void {
  editor
    .chain()
    .focus()
    .setImage({
      src,
      alt,
      width: attrs?.width ?? '100%',
      alignment: attrs?.alignment ?? 'left',
    })
    .run();
  isOpen = false;
}

/** Reset store state (for testing). */
export function resetStore(): void {
  isOpen = false;
}
