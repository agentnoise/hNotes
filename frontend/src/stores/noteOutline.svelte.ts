/**
 * Note outline store — the headings of the note in the editor, and which one
 * is being read. The editor fills it (`trackOutline`); the Notebook layout
 * lists it on the left page, or beside a note that uses both pages. Also the
 * way back into the note for the keyboard (`trackFocus`), in both layouts.
 */
import type { Editor } from '@tiptap/core';
import { currentHeading, headingsOf, type Heading } from '@utils/outline';

/** Room left above a heading that was jumped to. */
const HEADROOM = 16;

let path = $state<string | null>(null);
let headings = $state.raw<Heading[]>([]);
let current = $state(-1);
let jump: ((index: number) => void) | null = null;
let focus: (() => void) | null = null;

/** The headings of `note`, or none while another note is in the editor. */
export function getHeadings(note: string | null): Heading[] {
  return note !== null && note === path ? headings : [];
}

/** Index of the heading being read; -1 above the first one. */
export function getCurrentHeading(): number {
  return current;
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
    headings = headingsOf(editor.state.doc);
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
  editor.on('update', read);
  page.addEventListener('scroll', later, { passive: true });
  return () => {
    cancelAnimationFrame(frame);
    editor.off('update', read);
    page.removeEventListener('scroll', later);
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
}
