import { beforeEach, describe, it, expect, vi } from 'vitest';

const note = vi.hoisted(() => ({ path: 'a.md' as string | null, unsaved: false, saves: true, log: [] as string[] }));
vi.mock('@stores/noteEditor.svelte', () => ({
  getEditingPath: () => note.path,
  hasUnsavedChanges: () => note.unsaved,
  flushAutoSave: async () => {
    note.log.push('save');
    if (note.saves) note.unsaved = false;
  },
}));
vi.mock('@stores/noteViewer.svelte', () => ({
  loadNote: async (p: string) => {
    note.log.push(`load ${p}`);
  },
}));
vi.mock('@stores/whiteboard.svelte', () => ({ flushSave: async () => {} }));
vi.mock('@stores/writtenNote.svelte', () => ({ flushSave: async () => {} }));
vi.mock('@stores/pdfViewer.svelte', () => ({ flushAnnotations: async () => {} }));

import { followLayout, isNotebookFrame, resetStore } from './frame.svelte';
import { resetLayoutStore, storeLayout } from './layout.svelte';

beforeEach(() => {
  localStorage.clear();
  resetLayoutStore();
  resetStore();
  Object.assign(note, { path: 'a.md', unsaved: false, saves: true, log: [] });
});

describe('followLayout', () => {
  it('saves and reloads the open note before the frame changes', async () => {
    note.unsaved = true;
    storeLayout('notebook');
    expect(isNotebookFrame()).toBe(false);
    await followLayout();
    expect(note.log).toEqual(['save', 'load a.md']);
    expect(isNotebookFrame()).toBe(true);
  });

  it('keeps the frame, and the text in it, while the note cannot be saved', async () => {
    Object.assign(note, { unsaved: true, saves: false });
    storeLayout('notebook');
    await followLayout();
    expect(isNotebookFrame()).toBe(false);
    expect(note.log).toEqual(['save']);

    note.saves = true;
    await followLayout();
    expect(isNotebookFrame()).toBe(true);
  });

  it('does nothing when the frame already fits', async () => {
    await followLayout();
    expect(note.log).toEqual([]);
  });
});
