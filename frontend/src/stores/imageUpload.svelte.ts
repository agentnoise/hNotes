/**
 * imageUpload store — tracks in-flight image uploads (paste/drop) so the
 * editor can show an "Uploading image…" indicator, and owns the shared
 * `uploadAndInsertImage` helper used by the imagePaste/imageDrop
 * extensions.
 *
 * Lives in a `.svelte.ts` store (not pure utils) because it touches
 * reactive state and other stores; the paste/drop extensions import the
 * helper from here.
 */

import type { Editor } from '@tiptap/core';
import { uploadAsset } from '@api/client';
import { getCurrentRootPath } from '@stores/fileTree.svelte';

/** Number of uploads currently in flight (supports concurrent files). */
let activeCount = $state(0);

/** Last upload error message (null when none / cleared). */
let error = $state<string | null>(null);

export function isUploading(): boolean {
  return activeCount > 0;
}

export function getError(): string | null {
  return error;
}

export function clearError(): void {
  error = null;
}

/** Reset store state (for testing). */
export function resetStore(): void {
  activeCount = 0;
  error = null;
}

/**
 * Upload `file` to `.assets/images/` and insert an image node into the
 * editor. When `insertPos` is given the node is inserted at that document
 * position (drop target); otherwise at the current selection (paste).
 *
 * Errors are surfaced via the store rather than thrown — callers fire
 * this without awaiting from synchronous ProseMirror event handlers.
 */
export async function uploadAndInsertImage(
  editor: Editor,
  file: File,
  insertPos?: number,
): Promise<void> {
  activeCount += 1;
  error = null;
  try {
    const root = getCurrentRootPath() || undefined;
    const result = await uploadAsset(file, root);
    const content = {
      type: 'image',
      attrs: { src: result.path, alt: '', width: '100%', alignment: 'left' },
    };
    if (typeof insertPos === 'number') {
      editor.chain().focus().insertContentAt(insertPos, content).run();
    } else {
      editor.chain().focus().insertContent(content).run();
    }
  } catch (err) {
    error = err instanceof Error ? err.message : 'Image upload failed';
  } finally {
    activeCount = Math.max(0, activeCount - 1);
  }
}
