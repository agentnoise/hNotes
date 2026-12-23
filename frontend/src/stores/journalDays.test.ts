import { beforeEach, describe, it, expect, vi } from 'vitest';

const listDailyNotes = vi.hoisted(() => vi.fn());
const setup = vi.hoisted(() => ({ folder: 'Journal/Daily', root: '/a' }));
vi.mock('@api/dailyNotes', () => ({ listDailyNotes }));
vi.mock('@stores/dailyNote.svelte', () => ({ getDailyNoteConfig: () => ({ folder: setup.folder }) }));
vi.mock('@stores/workspaceStore.svelte', () => ({ getActiveWorkspace: () => ({ root_path: setup.root }) }));

import { getJournalDays, getJournalFolder, getJournalHome, journalDaysFailed, loadJournalDays, resetStore } from './journalDays.svelte';

const day = (date: string) => ({ date, path: `Journal/Daily/${date}.md` });

beforeEach(() => {
  resetStore();
  listDailyNotes.mockReset();
  setup.folder = 'Journal/Daily';
  setup.root = '/a';
});

describe('journal folder', () => {
  it('is shown on the page of the folder around it', () => {
    expect([getJournalFolder(), getJournalHome()]).toEqual(['Journal/Daily', 'Journal']);
    setup.folder = '/Daily/';
    expect([getJournalFolder(), getJournalHome()]).toEqual(['Daily', 'Daily']);
  });
});

describe('loadJournalDays', () => {
  it('keeps the days while they are asked for again, but not those of another workspace', async () => {
    listDailyNotes.mockResolvedValue({ notes: [day('2026-12-20')], unreadable: [] });
    await loadJournalDays();
    void loadJournalDays();
    expect(getJournalDays()).toHaveLength(1);
    setup.root = '/b';
    void loadJournalDays();
    expect(getJournalDays()).toBeNull();
  });
  it('ignores an answer that comes after a newer one', async () => {
    let answerFirst = (_: unknown): void => {};
    listDailyNotes.mockReturnValueOnce(new Promise((r) => (answerFirst = r)));
    listDailyNotes.mockResolvedValueOnce({ notes: [day('2026-12-21')], unreadable: [] });
    const first = loadJournalDays();
    await loadJournalDays();
    answerFirst({ notes: [], unreadable: [] });
    await first;
    expect(getJournalDays()).toHaveLength(1);
  });
  it('says when the days could not be loaded', async () => {
    listDailyNotes.mockRejectedValue(new Error('no'));
    await loadJournalDays();
    expect(journalDaysFailed()).toBe(true);
  });
});
