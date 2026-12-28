/**
 * Note outline store — the headings of the note in the editor, and which one
 * is being read. The editor fills it (`trackOutline`). Notebook lists it on the
 * left page, or beside a note that uses both pages; Classic under the note's
 * line in the file tree, where it can be folded. Also the way back into the
 * note for the keyboard (`trackFocus`).
 *
 * The headings of a note that is not open can be unfolded too: they are read
 * from its Markdown (`toggleOutline`), and choosing one opens the note there
 * (`chooseHeading`).
 */
import type { Editor } from '@tiptap/core';
import { getNote } from '@api/client';
import { getCurrentRootPath, noteHeadings } from '@stores/fileTree.svelte';
import { showToast } from '@stores/toast.svelte';
import type { FileNode } from '@app-types/index';
import { currentHeading, headingsIn, headingsOf, sameHeading, type Heading } from '@utils/outline';
import { safeGetItem, safeSetItem } from '@utils/storage';

/** Room left above a heading that was jumped to. */
const HEADROOM = 16;
/** Per device, like the other choices about the sidebar's looks. */
export const TREE_HEADINGS_KEY = 'hnotes-tree-headings';

let path = $state<string | null>(null);
let headings = $state.raw<Heading[]>([]);
let current = $state(-1);
let jump: ((index: number) => void) | null = null;
let focus: (() => void) | null = null;
/** Unfolded by hand, per note (with its workspace), until a reload. */
let unfolded = $state.raw<Record<string, Heading[]>>({});
const reading = new Set<string>();
/** The heading a note is being opened at. */
let wanted: { note: string; from: Heading[]; index: number } | null = null;
let inTree = $state(safeGetItem(TREE_HEADINGS_KEY) !== 'off');

/** The headings of `note`, or none while another note is in the editor. */
export function getHeadings(note: string | null): Heading[] {
  return note !== null && note === path ? headings : [];
}

/** Index of the heading of `note` being read; -1 above the first one, and for
 *  a note that is not open. */
export function getCurrentHeading(note: string): number {
  return note === path ? current : -1;
}

const keyOf = (note: string): string => `${getCurrentRootPath()}\n${note}`;

function setUnfolded(note: string, list: Heading[] | null): void {
  const { [keyOf(note)]: _, ...rest } = unfolded;
  unfolded = list ? { ...rest, [keyOf(note)]: list } : rest;
}

/** The headings to list under `note`, open or not. */
export function getOutline(note: string): Heading[] {
  return note === path ? headings : (unfolded[keyOf(note)] ?? []);
}

/** Whether a note has headings to unfold: two or more, as one says little. */
export function hasOutline(node: FileNode): boolean {
  return node.path === path ? headings.length > 1 : !!node.has_headings;
}

/** Whether the headings are listed under `note`. Those of the open note are
 *  there by themselves (`own`), unless the user folded them: one choice for
 *  all notes, remembered on this device. */
export function isOutlineShown(note: string, own: boolean): boolean {
  return (own && inTree) || keyOf(note) in unfolded;
}

export async function toggleOutline(note: string, own: boolean): Promise<void> {
  if (own || isOutlineShown(note, own)) {
    const show = !isOutlineShown(note, own);
    setUnfolded(note, null);
    if (own && inTree !== show) {
      inTree = show;
      safeSetItem(TREE_HEADINGS_KEY, show ? 'on' : 'off');
    }
    return;
  }
  if (note === path) return setUnfolded(note, headings);
  const key = keyOf(note);
  if (reading.has(key)) return;
  reading.add(key);
  try {
    const list = headingsIn((await getNote(note, getCurrentRootPath())).content);
    if (keyOf(note) !== key) return; // another workspace by now
    if (list.length > 1) setUnfolded(note, list);
    else noteHeadings(note, false);
  } catch {
    showToast('Could not read the headings of that note.');
  } finally {
    reading.delete(key);
  }
}

/** Go to a heading of the open note. For another note, `open` has to open
 *  it, and it is shown at that heading. */
export function chooseHeading(note: string, index: number, open: () => void): void {
  if (note === path) return goToHeading(index);
  wanted = { note, from: getOutline(note), index };
  open();
}

export function goToHeading(index: number): void {
  jump?.(index);
}

/** Put the focus in the note, at its cursor, without scrolling. Focusing its
 *  element instead would bring back where the cursor was before a jump.
 *  False when there is no note in the editor. */
export function focusNote(): boolean {
  focus?.();
  return focus !== null;
}

/** Follow the headings of an editor in its scrolling page. Returns a cleanup
 *  function, which only clears what this editor put here. */
export function trackOutline(note: string, editor: Editor, page: HTMLElement): () => void {
  let frame = 0;
  let own: Heading[] = [];
  /** The heading jumped to, and the scroll position that gave. It counts as
   *  the one being read until the page is scrolled on, also when the note
   *  ends too soon to bring it to the top. */
  let chosen: { index: number; at: number } | null = null;
  const heading = (h: Heading): HTMLElement | null => {
    const dom = editor.isDestroyed ? null : editor.view.nodeDOM(h.pos);
    return dom instanceof HTMLElement ? dom : null;
  };
  /** Height of the title block when it stays in view. */
  const covered = (): number => page.querySelector<HTMLElement>('.masthead.frozen')?.offsetHeight ?? 0;
  const follow = (): void => {
    frame = 0;
    if (editor.isDestroyed) return;
    if (chosen && Math.abs(page.scrollTop - chosen.at) < 2) {
      current = chosen.index;
      return;
    }
    chosen = null;
    const top = page.getBoundingClientRect().top + covered();
    const tops = headings.map((h) => (heading(h)?.getBoundingClientRect().top ?? Infinity) - top);
    const atEnd = page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
    current = currentHeading(tops, page.clientHeight, atEnd);
  };
  const later = (): void => {
    frame ||= requestAnimationFrame(follow);
  };
  const read = (): void => {
    headings = own = headingsOf(editor.state.doc);
    chosen = null;
    later();
  };
  const go = (index: number): void => {
    const h = headings[index];
    const dom = h && heading(h);
    if (!dom) return;
    // Moves the caret too, without taking the focus: on a phone that would
    // bring up the keyboard.
    editor.commands.setTextSelection(h.pos + 1);
    page.scrollTop += dom.getBoundingClientRect().top - page.getBoundingClientRect().top - covered() - HEADROOM;
    current = index;
    chosen = { index, at: page.scrollTop };
  };

  path = note;
  jump = go;
  read();
  if (wanted?.note === note) go(sameHeading(wanted.from, wanted.index, headings));
  wanted = null;
  editor.on('update', read);
  page.addEventListener('scroll', later, { passive: true });
  return () => {
    cancelAnimationFrame(frame);
    editor.off('update', read);
    page.removeEventListener('scroll', later);
    const last = editor.isDestroyed ? own : headingsOf(editor.state.doc);
    noteHeadings(note, last.length > 1);
    if (keyOf(note) in unfolded) setUnfolded(note, last.length > 1 ? last : null);
    if (jump !== go) return;
    path = null;
    headings = [];
    current = -1;
    jump = null;
  };
}

/** Let `focusNote` find this editor, in both layouts. Returns a cleanup
 *  function, which only clears what this editor put here. */
export function trackFocus(editor: Editor): () => void {
  const take = (): void => {
    if (!editor.isDestroyed) editor.view.focus();
  };
  focus = take;
  return () => {
    if (focus === take) focus = null;
  };
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  path = null;
  headings = [];
  current = -1;
  jump = null;
  focus = null;
  unfolded = {};
  wanted = null;
  inTree = safeGetItem(TREE_HEADINGS_KEY) !== 'off';
}
