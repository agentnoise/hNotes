import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import {
  getIsOpen,
  openImagePicker,
  closeImagePicker,
  insertImage,
  resetStore,
} from './imagePicker.svelte';

/** Minimal chainable TipTap editor mock: chain().focus().setImage().run() */
function mockEditor() {
  const setImage = vi.fn().mockReturnThis();
  const focus = vi.fn().mockReturnThis();
  const run = vi.fn().mockReturnValue(true);
  const chain = vi.fn(() => ({ focus, setImage, run }));
  return { editor: { chain } as unknown as Editor, setImage, run };
}

describe('imagePicker store', () => {
  beforeEach(() => {
    resetStore();
  });

  it('starts closed', () => {
    expect(getIsOpen()).toBe(false);
  });

  it('opens and closes', () => {
    openImagePicker();
    expect(getIsOpen()).toBe(true);
    closeImagePicker();
    expect(getIsOpen()).toBe(false);
  });

  it('insertImage calls setImage with src/alt/defaults and closes the modal', () => {
    openImagePicker();
    const { editor, setImage, run } = mockEditor();
    insertImage(editor, '.assets/images/p.jpg', 'Cap');
    expect(setImage).toHaveBeenCalledWith({
      src: '.assets/images/p.jpg',
      alt: 'Cap',
      width: '100%',
      alignment: 'left',
    });
    expect(run).toHaveBeenCalled();
    expect(getIsOpen()).toBe(false);
  });

  it('insertImage honors explicit width/alignment overrides', () => {
    const { editor, setImage } = mockEditor();
    insertImage(editor, '.assets/images/q.png', '', {
      width: '50%',
      alignment: 'center',
    });
    expect(setImage).toHaveBeenCalledWith({
      src: '.assets/images/q.png',
      alt: '',
      width: '50%',
      alignment: 'center',
    });
  });

  it('resetStore closes the modal', () => {
    openImagePicker();
    resetStore();
    expect(getIsOpen()).toBe(false);
  });
});
