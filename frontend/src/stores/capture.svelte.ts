/**
 * The slip of paper for writing something down from anywhere in Notebook
 * ("New"). It is kept as a note in the Inbox or another folder, or added to
 * today's note, without leaving the open page. What is on it stays there, also
 * after closing it or the app, until it is kept or thrown away.
 */
import { createNote } from '@api/client';
import type { FileNode } from '@app-types/index';
import { addToEnd, keepLines, slipToNote, takeOut } from '@utils/capture';
import { changeNote, flushOpenNote } from '@utils/openNotes';
import { safeGetItem, safeRemoveItem, safeSetItem } from '@utils/storage';
import { ensureDailyNote, getDailyNotePath } from './dailyNote.svelte';
import { deleteNode, getCurrentRootPath, getTree, pathExists, refreshTree } from './fileTree.svelte';
import { newNoteContent } from './newNotePicture';
import { bumpNotesRevision } from './notesRevision.svelte';
import { openTab } from './tabs.svelte';
import { refreshTags } from './tags.svelte';
import { showToast } from './toast.svelte';

/** What was being written, on this device. */
const DRAFT_KEY = 'hnotes-slip';
/** Long enough to read the message and think again. */
const UNDO_MS = 8000;

/** Where a slip goes: today's note, or a folder ('' for none). */
export type Destination = { today: true } | { folder: string };

let open = $state(false);
let text = $state(safeGetItem(DRAFT_KEY) ?? '');
let to = $state.raw<Destination | null>(null);
let busy = $state(false);
let problem = $state<string | null>(null);

export const isSlipOpen = (): boolean => open;
export const getSlipText = (): string => text;
export const isKeeping = (): boolean => busy;
export const getSlipProblem = (): string | null => problem;

/** The folder for what has no place yet, there or still to be made. */
export function inboxFolder(tree: FileNode[] = getTree()): string {
  return tree.find((n) => n.is_dir && n.name.toLowerCase() === 'inbox')?.path ?? 'Inbox';
}

/** The Inbox, unless something else was chosen. */
export function getDestination(): Destination {
  return to ?? { folder: inboxFolder() };
}

export function setDestination(next: Destination): void {
  to = next;
}

export function openSlip(): void {
  problem = null;
  open = true;
}

/** Put the slip away. What is on it is still there next time. */
export function closeSlip(): void {
  open = false;
}

export function setSlipText(next: string): void {
  text = next;
  if (next.trim()) safeSetItem(DRAFT_KEY, next);
  else safeRemoveItem(DRAFT_KEY);
}

export function throwSlipAway(): void {
  setSlipText('');
  to = null;
  open = false;
}

const rootOf = (): string | undefined => getCurrentRootPath() || undefined;
const statusOf = (err: unknown): number | undefined => (err as { status?: number })?.status;

/** Make a note called `name`, or `name - 2` and so on. Doesn't open it. */
async function makeNote(folder: string, name: string, body: string): Promise<string> {
  const root = rootOf();
  if (folder && !pathExists(folder)) {
    try {
      await createNote({ path: folder, is_folder: true }, root);
    } catch (err) {
      if (statusOf(err) !== 409) throw err; // Already there is fine.
    }
  }
  for (let n = 1; ; n++) {
    const path = `${folder ? `${folder}/` : ''}${n === 1 ? name : `${name} - ${n}`}.md`;
    if (n < 100 && pathExists(path)) continue;
    try {
      await createNote({ path, content: await newNoteContent(body, path, root) }, root);
      return path;
    } catch (err) {
      if (statusOf(err) !== 409 || n >= 100) throw err;
    }
  }
}

async function showInLists(): Promise<void> {
  await refreshTree();
  refreshTags();
  bumpNotesRevision();
}

/** Make a note from Find and open it. */
export async function createFromFind(folder: string, name: string): Promise<void> {
  try {
    const path = await makeNote(folder, name, '');
    await showInLists();
    openTab(path);
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'The note could not be made.');
  }
}

/** Keep the slip. With `show`, turn to where it went; otherwise the open page
 *  stays and a message offers to. Nothing on the slip is lost when it fails. */
export async function keepSlip(show = false): Promise<boolean> {
  if (busy || !text.trim()) return false;
  const written = text;
  const where = getDestination();
  busy = true;
  problem = null;
  try {
    let path: string;
    let place: string;
    let undo: () => Promise<void>;
    if ('today' in where) {
      const added = keepLines(written);
      // Typing in today's note may be what makes the file.
      await flushOpenNote(getDailyNotePath());
      const daily = await ensureDailyNote();
      if (!daily) throw new Error("Today's note could not be made.");
      const root = rootOf();
      await changeNote(daily, (content) => addToEnd(content, added), root);
      path = daily;
      place = "today's note";
      undo = async () => {
        if (!(await changeNote(daily, (content) => takeOut(content, added), root))) {
          throw new Error('That text was changed since.');
        }
        bumpNotesRevision();
      };
    } else {
      const { name, body } = slipToNote(written);
      path = await makeNote(where.folder, name, body);
      place = where.folder ? (where.folder.split('/').pop() ?? where.folder) : 'your notebook';
      undo = async () => {
        if ((await deleteNode(path)) === null) throw new Error('It could not be undone.');
      };
    }
    setSlipText('');
    to = null;
    open = false;
    await showInLists();
    if (show) {
      openTab(path);
      return true;
    }
    const again = async (): Promise<void> => {
      await undo();
      // Back to writing, unless something new is on the slip by now.
      if (!text.trim()) {
        setSlipText(written);
        to = where;
        openSlip();
      }
    };
    showToast(`Kept in ${place}`, again, UNDO_MS, undefined, { label: 'Open', run: () => openTab(path) });
    return true;
  } catch (err) {
    problem = `Not kept yet. ${err instanceof Error ? err.message : 'Try again.'}`;
    return false;
  } finally {
    busy = false;
  }
}

export function resetStore(): void {
  open = false;
  text = '';
  to = null;
  busy = false;
  problem = null;
}
