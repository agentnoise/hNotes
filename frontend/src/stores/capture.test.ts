import { beforeEach, describe, expect, it, vi } from 'vitest';

const tree = vi.hoisted(() => ({ paths: new Set<string>() }));
vi.mock('@api/client', () => ({ createNote: vi.fn(), getNote: vi.fn(), updateNote: vi.fn() }));
vi.mock('./fileTree.svelte', () => ({
  getTree: () => [...tree.paths].filter((p) => !p.includes('/')).map((p) => ({ name: p, path: p, is_dir: !p.endsWith('.md') })),
  pathExists: (p: string) => tree.paths.has(p),
  getCurrentRootPath: () => '/ws',
  refreshTree: vi.fn(async () => {}),
  deleteNode: vi.fn(async () => 'trash-id'),
}));
vi.mock('./dailyNote.svelte', () => ({ ensureDailyNote: vi.fn(async () => 'Daily/d.md'), getDailyNotePath: () => 'Daily/d.md' }));
vi.mock('./newNotePicture', () => ({ newNoteContent: async (body: string) => body }));
vi.mock('./notesRevision.svelte', () => ({ bumpNotesRevision: vi.fn() }));
vi.mock('./tabs.svelte', () => ({ openTab: vi.fn() }));
vi.mock('./tags.svelte', () => ({ refreshTags: vi.fn() }));

import { createNote, getNote, updateNote } from '@api/client';
import { deleteNode } from './fileTree.svelte';
import { openTab } from './tabs.svelte';
import { getToast, handleUndo, resetStore as resetToast } from './toast.svelte';
import {
  closeSlip,
  createFromFind,
  getDestination,
  getSlipProblem,
  getSlipText,
  inboxFolder,
  isSlipOpen,
  keepSlip,
  openSlip,
  resetStore,
  setDestination,
  setSlipText,
  throwSlipAway,
} from './capture.svelte';

const create = vi.mocked(createNote);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetStore();
  resetToast();
  tree.paths = new Set(['Inbox', 'Garden']);
  create.mockResolvedValue({} as never);
});

describe('the slip', () => {
  it('goes to the Inbox, without leaving the open page', async () => {
    openSlip();
    setSlipText('Ask Ana\nabout the kiln');
    expect(await keepSlip()).toBe(true);
    expect(create).toHaveBeenCalledWith({ path: 'Inbox/Ask Ana.md', content: 'about the kiln' }, '/ws');
    expect(openTab).not.toHaveBeenCalled();
    expect(isSlipOpen()).toBe(false);
    expect(getSlipText()).toBe('');
    expect(getToast()?.message).toBe('Kept in Inbox');
    getToast()!.also!.run();
    expect(openTab).toHaveBeenCalledWith('Inbox/Ask Ana.md');
  });

  it('undo gives the writing back', async () => {
    setDestination({ folder: 'Garden' });
    setSlipText('Beds');
    await keepSlip();
    await handleUndo();
    expect(deleteNode).toHaveBeenCalledWith('Garden/Beds.md');
    expect(getSlipText()).toBe('Beds');
    expect(getDestination()).toEqual({ folder: 'Garden' });
    expect(isSlipOpen()).toBe(true);
  });

  it('makes the Inbox when there is none, and finds one in any case', async () => {
    tree.paths = new Set();
    setSlipText('x');
    await keepSlip();
    expect(create.mock.calls.map(([d]) => d.path)).toEqual(['Inbox', 'Inbox/x.md']);
    tree.paths = new Set(['inbox']);
    expect(inboxFolder()).toBe('inbox');
  });

  it('never writes over a note with that name', async () => {
    tree.paths.add('Inbox/x.md');
    create.mockRejectedValueOnce({ status: 409 });
    setSlipText('x');
    await keepSlip();
    expect(create.mock.calls.map(([d]) => d.path)).toEqual(['Inbox/x - 2.md', 'Inbox/x - 3.md']);
  });

  it('stays, with the writing, when it could not be kept', async () => {
    create.mockRejectedValue(new Error('No connection'));
    openSlip();
    setSlipText('x');
    expect(await keepSlip()).toBe(false);
    expect(isSlipOpen()).toBe(true);
    expect(getSlipText()).toBe('x');
    expect(getSlipProblem()).toContain('No connection');
  });

  it('is added at the end of today\'s note', async () => {
    vi.mocked(getNote).mockResolvedValue({ content: 'Morning.\n', modified: 3, banner: null });
    setDestination({ today: true });
    setSlipText('one\ntwo');
    await keepSlip();
    expect(updateNote).toHaveBeenCalledWith('Daily/d.md', { content: 'Morning.\n\none\n\ntwo\n', expected_modified: 3 }, '/ws');
    vi.mocked(getNote).mockResolvedValue({ content: 'Morning.\n\none\n\ntwo\n', modified: 4, banner: null });
    await handleUndo();
    expect(updateNote).toHaveBeenLastCalledWith('Daily/d.md', { content: 'Morning.\n', expected_modified: 4 }, '/ws');
  });

  it('keeps an unfinished slip until it is thrown away', () => {
    openSlip();
    setSlipText('half a th');
    closeSlip();
    expect(getSlipText()).toBe('half a th');
    expect(localStorage.getItem('hnotes-slip')).toBe('half a th');
    throwSlipAway();
    expect(localStorage.getItem('hnotes-slip')).toBeNull();
  });
});

describe('Find', () => {
  it('makes a note and opens it', async () => {
    await createFromFind('Garden', 'Kiln');
    expect(openTab).toHaveBeenCalledWith('Garden/Kiln.md');
  });
});
