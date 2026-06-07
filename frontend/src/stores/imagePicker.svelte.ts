/**
 * ImagePicker store — open/close state for the in-note image picker modal.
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
import { createModalStore } from './modalStore.svelte';

const store = createModalStore<void>();

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

export function openImagePicker(): void {
  store.openEmpty();
}

export function closeImagePicker(): void {
  store.close();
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
  store.close();
}

export function resetStore(): void {
  store.resetStore();
}
