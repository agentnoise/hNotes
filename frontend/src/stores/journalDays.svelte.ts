/**
 * Journal days store — the daily notes by date, for the calendar on the
 * Notebook layout's Journal page. `loadJournalDays` asks the server, which
 * reads dates out of every naming style.
 */
import { listDailyNotes, type DailyNoteEntry } from '@api/dailyNotes';
import { getDailyNoteConfig } from '@stores/dailyNote.svelte';
import { getActiveWorkspace } from '@stores/workspaceStore.svelte';

let days = $state.raw<DailyNoteEntry[] | null>(null);
let failed = $state(false);
let loadedFor: string | null = null;
let request = 0;
/** The month the Journal page should show first. */
let month: string | null = null;

/** Newest first; null until they are loaded. */
export function getJournalDays(): DailyNoteEntry[] | null {
  return days;
}

export function journalDaysFailed(): boolean {
  return failed;
}

/** The daily-note folder; '' when daily notes are kept at the top level. */
export function getJournalFolder(): string {
  return getDailyNoteConfig().folder.replace(/^\/+|\/+$/g, '');
}

/** The folder whose page is the journal: the one around the daily-note folder
 *  (`Journal` for `Journal/Daily`), or that folder itself at the top level. */
export function getJournalHome(): string {
  const folder = getJournalFolder();
  return folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : folder;
}

/** Have the Journal page open at a month (YYYY-MM). */
export function turnToMonth(next: string): void {
  month = next;
}

export function takeMonth(): string | null {
  const asked = month;
  month = null;
  return asked;
}

export async function loadJournalDays(): Promise<void> {
  const root = getActiveWorkspace()?.root_path;
  const folder = getJournalFolder();
  const source = `${root}\n${folder}`;
  if (source !== loadedFor) days = null;
  loadedFor = source;
  const mine = ++request;
  try {
    const list = await listDailyNotes(folder, root);
    if (mine !== request) return;
    days = list.notes;
    failed = false;
  } catch {
    if (mine === request) failed = true;
  }
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  days = null;
  failed = false;
  loadedFor = null;
  month = null;
  request++;
}
