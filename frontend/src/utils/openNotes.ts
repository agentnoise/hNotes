/**
 * Changing a note that may be open in an editor: what is being typed there is
 * saved first, and the editor shows the change afterwards.
 */
import { getNote, updateNote } from '@api/client';

export interface OpenNote {
  /** Save what is waiting. */
  flush: () => Promise<void>;
  /** Read the note again. Must keep typing that couldn't be saved. */
  reload: () => Promise<void>;
}

const open = new Map<string, Set<OpenNote>>();

/** An editor shows `path`. Returns what to call when it no longer does. */
export function trackOpenNote(path: string, note: OpenNote): () => void {
  const editors = open.get(path) ?? new Set();
  editors.add(note);
  open.set(path, editors);
  return () => {
    editors.delete(note);
    if (!editors.size && open.get(path) === editors) open.delete(path);
  };
}

/** Save what is being typed in `path`. */
export async function flushOpenNote(path: string): Promise<void> {
  await Promise.all([...(open.get(path) ?? [])].map((n) => n.flush()));
}

/** Write `change(content)` to a note that exists. `change` returns null to
 *  leave it alone; then this returns false. */
export async function changeNote(path: string, change: (content: string) => string | null, root?: string): Promise<boolean> {
  await flushOpenNote(path);
  for (let tries = 0; ; tries++) {
    const { content, modified } = await getNote(path, root);
    const next = change(content);
    if (next === null) return false;
    try {
      await updateNote(path, { content: next, expected_modified: modified ?? undefined }, root);
      break;
    } catch (err) {
      // Someone else saved in between: once more, on what is there now.
      if ((err as { status?: number })?.status !== 409 || tries > 1) throw err;
    }
  }
  await Promise.all([...(open.get(path) ?? [])].map((n) => n.reload()));
  return true;
}
