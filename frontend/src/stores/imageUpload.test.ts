import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Editor } from '@tiptap/core';

vi.mock('@api/client', () => ({ uploadAsset: vi.fn() }));
vi.mock('@stores/fileTree.svelte', () => ({
  getCurrentRootPath: () => '',
}));

import { uploadAsset } from '@api/client';
import {
  isUploading,
  getError,
  clearError,
  resetStore,
  uploadAndInsertImage,
} from './imageUpload.svelte';

function mockEditor() {
  const run = vi.fn();
  const insertContent = vi.fn().mockReturnThis();
  const insertContentAt = vi.fn().mockReturnThis();
  const focus = vi.fn().mockReturnThis();
  const chain = vi.fn(() => ({ focus, insertContent, insertContentAt, run }));
  return {
    editor: { chain } as unknown as Editor,
    insertContent,
    insertContentAt,
    run,
  };
}

const file = new File(['x'], 'p.png', { type: 'image/png' });

describe('imageUpload store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  it('starts idle with no error', () => {
    expect(isUploading()).toBe(false);
    expect(getError()).toBeNull();
  });

  it('uploads and inserts at the cursor (no pos)', async () => {
    vi.mocked(uploadAsset).mockResolvedValueOnce({
      path: '.assets/images/p.png',
    } as Awaited<ReturnType<typeof uploadAsset>>);
    const { editor, insertContent } = mockEditor();
    await uploadAndInsertImage(editor, file);
    expect(insertContent).toHaveBeenCalledWith({
      type: 'image',
      attrs: {
        src: '.assets/images/p.png',
        alt: '',
        width: '100%',
        alignment: 'left',
      },
    });
    expect(isUploading()).toBe(false);
    expect(getError()).toBeNull();
  });

  it('inserts at an explicit drop position', async () => {
    vi.mocked(uploadAsset).mockResolvedValueOnce({
      path: '.assets/images/q.png',
    } as Awaited<ReturnType<typeof uploadAsset>>);
    const { editor, insertContentAt } = mockEditor();
    await uploadAndInsertImage(editor, file, 12);
    expect(insertContentAt).toHaveBeenCalledWith(12, expect.objectContaining({
      type: 'image',
    }));
  });

  it('records an error (not thrown) when upload fails', async () => {
    vi.mocked(uploadAsset).mockRejectedValueOnce(new Error('too big'));
    const { editor, insertContent } = mockEditor();
    await expect(uploadAndInsertImage(editor, file)).resolves.toBeUndefined();
    expect(getError()).toBe('too big');
    expect(insertContent).not.toHaveBeenCalled();
    expect(isUploading()).toBe(false);
  });

  it('clearError / resetStore clear state', async () => {
    vi.mocked(uploadAsset).mockRejectedValueOnce(new Error('boom'));
    const { editor } = mockEditor();
    await uploadAndInsertImage(editor, file);
    expect(getError()).toBe('boom');
    clearError();
    expect(getError()).toBeNull();
  });
});
