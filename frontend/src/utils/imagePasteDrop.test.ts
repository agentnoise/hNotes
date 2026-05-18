/**
 * Handler-level tests for the ImagePaste / ImageDrop extensions.
 * Builds a real editor, pulls each ProseMirror plugin by key, and invokes
 * its handlePaste/handleDrop with stub view+event objects. The shared
 * upload helper is mocked so we assert wiring + guard logic only.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@stores/imageUpload.svelte', () => ({
  uploadAndInsertImage: vi.fn(),
}));

import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { uploadAndInsertImage } from '@stores/imageUpload.svelte';
import { ImagePaste, IMAGE_PASTE_PLUGIN_KEY } from '@utils/imagePaste';
import { ImageDrop, IMAGE_DROP_PLUGIN_KEY } from '@utils/imageDrop';

function makeEditor() {
  return new Editor({ extensions: [StarterKit, ImagePaste, ImageDrop] });
}

function imageFile() {
  return new File(['x'], 'a.png', { type: 'image/png' });
}

function fakeDataTransfer(opts: {
  files?: File[];
  types?: string[];
}): DataTransfer {
  return {
    files: (opts.files ?? []) as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    types: opts.types ?? [],
  } as unknown as DataTransfer;
}

describe('ImagePaste handlePaste', () => {
  let editor: Editor;
  beforeEach(() => {
    vi.clearAllMocks();
    editor = makeEditor();
  });

  function handlePaste(event: unknown): boolean {
    const plugin = IMAGE_PASTE_PLUGIN_KEY.get(editor.state);
    const fn = plugin?.props.handlePaste as
      | undefined
      | ((view: unknown, ev: unknown, slice: unknown) => boolean);
    return fn
      ? fn.call(
          plugin,
          editor.view,
          event,
          editor.state.selection.content(),
        )
      : false;
  }

  it('intercepts an image paste, uploads, returns true', () => {
    const preventDefault = vi.fn();
    const handled = handlePaste({
      preventDefault,
      clipboardData: fakeDataTransfer({ files: [imageFile()] }),
    });
    expect(handled).toBe(true);
    expect(preventDefault).toHaveBeenCalled();
    expect(uploadAndInsertImage).toHaveBeenCalledTimes(1);
  });

  it('does NOT intercept a non-image paste (text)', () => {
    const txt = new File(['hi'], 'n.txt', { type: 'text/plain' });
    const handled = handlePaste({
      preventDefault: vi.fn(),
      clipboardData: fakeDataTransfer({ files: [txt] }),
    });
    expect(handled).toBe(false);
    expect(uploadAndInsertImage).not.toHaveBeenCalled();
  });
});

describe('ImageDrop handleDrop', () => {
  let editor: Editor;
  beforeEach(() => {
    vi.clearAllMocks();
    editor = makeEditor();
  });

  function handleDrop(event: unknown): boolean {
    const plugin = IMAGE_DROP_PLUGIN_KEY.get(editor.state);
    const view = {
      posAtCoords: () => ({ pos: 1, inside: -1 }),
      state: editor.state,
    };
    const fn = plugin?.props.handleDrop as
      | undefined
      | ((view: unknown, ev: unknown, slice: unknown, moved: boolean) => boolean);
    return fn
      ? fn.call(
          plugin,
          view,
          event,
          editor.state.selection.content(),
          false,
        )
      : false;
  }

  it('intercepts an external image drop, uploads, returns true', () => {
    const preventDefault = vi.fn();
    const handled = handleDrop({
      preventDefault,
      clientX: 10,
      clientY: 10,
      dataTransfer: fakeDataTransfer({
        files: [imageFile()],
        types: ['Files'],
      }),
    });
    expect(handled).toBe(true);
    expect(preventDefault).toHaveBeenCalled();
    expect(uploadAndInsertImage).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(File),
      1,
    );
  });

  it('does NOT intercept an internal file-tree drag (text/plain present)', () => {
    const handled = handleDrop({
      preventDefault: vi.fn(),
      clientX: 0,
      clientY: 0,
      dataTransfer: fakeDataTransfer({
        files: [imageFile()],
        types: ['Files', 'text/plain'],
      }),
    });
    expect(handled).toBe(false);
    expect(uploadAndInsertImage).not.toHaveBeenCalled();
  });

  it('does NOT intercept a drop with no image files', () => {
    const handled = handleDrop({
      preventDefault: vi.fn(),
      clientX: 0,
      clientY: 0,
      dataTransfer: fakeDataTransfer({ files: [], types: ['Files'] }),
    });
    expect(handled).toBe(false);
    expect(uploadAndInsertImage).not.toHaveBeenCalled();
  });
});
