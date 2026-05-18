/**
 * ImageDrop — TipTap extension that intercepts drops of external image
 * files onto the editor, auto-uploads them, and inserts image nodes at
 * the drop position.
 *
 * Coexists with the file-tree drag-and-drop: `isExternalFileDrag()` is
 * false for internal note moves (those carry `text/plain`), so this
 * handler returns false and never interferes with moving notes. Drops
 * with no supported image files are also passed through.
 */

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { extractImageFiles } from '@utils/imageFiles';
import { isExternalFileDrag } from '@utils/filePicker';
import { uploadAndInsertImage } from '@stores/imageUpload.svelte';

export const IMAGE_DROP_PLUGIN_KEY = new PluginKey('imageDrop');

export const ImageDrop = Extension.create({
  name: 'imageDrop',

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: IMAGE_DROP_PLUGIN_KEY,
        props: {
          handleDrop(view, event) {
            const dt = event.dataTransfer;
            if (!dt) return false;
            // Internal editor node drags (e.g. reordering an image block)
            // are handled by ProseMirror's built-in drop handler —
            // never intercept those.
            const dragging = (view as unknown as { dragging?: unknown }).dragging;
            if (dragging) return false;
            if (!isExternalFileDrag(dt)) return false;
            const files = extractImageFiles(dt);
            if (files.length === 0) return false;
            event.preventDefault();
            const coords = view.posAtCoords({
              left: event.clientX,
              top: event.clientY,
            });
            const pos = coords ? coords.pos : view.state.selection.from;
            for (const file of files) {
              void uploadAndInsertImage(editor, file, pos);
            }
            return true;
          },
        },
      }),
    ];
  },
});
