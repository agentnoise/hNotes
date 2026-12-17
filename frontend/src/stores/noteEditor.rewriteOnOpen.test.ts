/**
 * Regression: opening a note must never write it.
 *
 * TipTap's trailing-node plugin appends an empty paragraph on the first
 * transaction (NoteEditor focuses the editor on mount) for any note that does
 * not end in a paragraph. That fires an editor update whose markdown is
 * byte-identical to the loaded body. The store used to treat every update as
 * an edit, so opening such a note rewrote the file and bumped its mtime.
 *
 * This wires the real editor to the real store, the way NoteEditor does.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { createHnotesEditor } from '@utils/editorConfig';
import {
  startEditing,
  setEditorContent,
  getBodyContent,
  hasUnsavedChanges,
  resetStore,
} from '@stores/noteEditor.svelte';

vi.mock('@api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@api/client')>();
  return {
    updateNote: vi.fn(),
    getNote: vi.fn(),
    ApiRequestError: actual.ApiRequestError,
  };
});

import { updateNote } from '@api/client';

const mockedUpdateNote = vi.mocked(updateNote);

const FRONTMATTER = '---\ntags: [project]\nDate: 2026-10-03\n---\n';

const NOTES: Record<string, string> = {
  'ends in a table': `${FRONTMATTER}Intro paragraph.\n\n| Item | Link |\n| --- | --- |\n| Motors | https://example.com/a |`,
  'ends in a bullet list': `${FRONTMATTER}Intro paragraph.\n\n- first\n- second`,
  'ends in a heading': `${FRONTMATTER}Intro paragraph.\n\n## Next steps`,
  'ends in a callout': `${FRONTMATTER}Intro paragraph.\n\n> [!summary] Chapter 3\n> Debt came before money.`,
  'has a quote that is not a callout': `${FRONTMATTER}> Just a quote.\n\nAfter.`,
  'has a tight task list': `${FRONTMATTER}Today.\n\n- [ ] Buy oil\n- [x] Sand to 220\n- [ ] Wax`,
  'has a loose task list': `${FRONTMATTER}- [ ] Buy oil\n\n- [ ] Wax`,
  'ends in a code block': `${FRONTMATTER}Intro paragraph.\n\n\`\`\`\nsummary text\n\`\`\``,
  // Serializing this note changes it (double spaces collapse), so before the
  // fix, opening it would have saved altered markdown, not just bumped mtime.
  'has double spaces and ends in a list': `${FRONTMATTER}First sentence.  Second sentence. \n\n- item`,
};

describe('opening a note does not rewrite it', () => {
  let editor: Editor | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    resetStore();
    vi.clearAllMocks();
  });

  afterEach(() => {
    editor?.destroy();
    editor = null;
    vi.useRealTimers();
  });

  for (const [label, content] of Object.entries(NOTES)) {
    it(`no save for a note that ${label}`, () => {
      startEditing('Projects/note.md', content, 1000);
      editor = createHnotesEditor(getBodyContent(), (md) => setEditorContent(md, true));
      // NoteEditor focuses on mount; this is the transaction the
      // trailing-node plugin reacts to.
      editor.commands.focus();

      expect(hasUnsavedChanges()).toBe(false);
      vi.advanceTimersByTime(5000);
      expect(mockedUpdateNote).not.toHaveBeenCalled();
    });
  }

  it('still saves a real edit', () => {
    startEditing('Projects/note.md', NOTES['ends in a table'], 1000);
    editor = createHnotesEditor(getBodyContent(), (md) => setEditorContent(md, true));
    editor.commands.focus();
    mockedUpdateNote.mockResolvedValueOnce({ path: 'Projects/note.md', modified: 1001 });

    editor.commands.insertContentAt(1, 'Edited. ');

    expect(hasUnsavedChanges()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(mockedUpdateNote).toHaveBeenCalledTimes(1);
  });
});
