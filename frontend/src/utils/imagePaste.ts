/**
 * ImagePaste — TipTap extension that intercepts paste of image data,
 * auto-uploads it to `.assets/images/`, and inserts an image node at the
 * cursor. Multiple pasted images are uploaded/inserted in order.
 *
 * Non-image pastes (text, HTML, files of other types) are NOT intercepted
 * — `handlePaste` returns false so the default paste/markdown handling
 * runs unchanged.
 */

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { extractImageFiles } from '@utils/imageFiles';
import { uploadAndInsertImage } from '@stores/imageUpload.svelte';

export const IMAGE_PASTE_PLUGIN_KEY = new PluginKey('imagePaste');

export const ImagePaste = Extension.create({
  name: 'imagePaste',

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: IMAGE_PASTE_PLUGIN_KEY,
        props: {
          handlePaste(_view, event) {
            const files = extractImageFiles(event.clipboardData);
            if (files.length === 0) return false; // let default paste run
            event.preventDefault();
            for (const file of files) {
              void uploadAndInsertImage(editor, file);
            }
            return true;
          },
        },
      }),
    ];
  },
});
