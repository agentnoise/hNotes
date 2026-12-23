/**
 * Puts kept chat answers and margin pictures beside the paragraph before
 * them, in the margin of a note (Notebook layout). Without room for a margin
 * they stay under that paragraph.
 *
 * The positions go in a style sheet of their own: the editor would take a
 * style set on its elements for an edit.
 */
import type { Editor } from '@tiptap/core';

/** Narrower pages have no margin. */
export const MARGIN_ROOM = 600;
const GAP = 18;

const ITEM = '.callout[data-callout="chat" i], .image-align-margin';
const TEXT = '[data-margin] .ProseMirror';

/** Tops for things that each want one, in order, without overlap. */
export function stack(wanted: { top: number; height: number }[], gap: number): number[] {
  let free = 0;
  return wanted.map(({ top, height }) => {
    const at = Math.max(top, free);
    free = at + height + gap;
    return at;
  });
}

/** Keep the margin of `measure`, the column of text in the scrolling `page`,
 *  laid out. Returns a cleanup function. */
export function layOutMargin(editor: Editor, page: HTMLElement, measure: HTMLElement): () => void {
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  const text = editor.view.dom;
  let written = '';
  let placed = '';

  const write = (css: string): void => {
    if (css === written) return;
    written = css;
    sheet.replaceSync(css);
  };
  const rules = (at: number[], tops: number[]): string =>
    at
      .map((n, i) => `${TEXT} > :nth-child(${n + 1}) { position: absolute; right: 0; top: ${tops[i]}px; width: var(--margin-width); margin: 0; }`)
      .join('\n');

  const lay = (): void => {
    if (editor.isDestroyed) return;
    const blocks = [...text.children] as HTMLElement[];
    const isItem = blocks.map((el) => el.matches(ITEM) || [...el.children].some((c) => c.matches(ITEM)));
    const at = blocks.flatMap((_, i) => (isItem[i] ? [i] : []));
    // With its scrollbar, which can come and go with the margin.
    if (!at.length || page.offsetWidth < MARGIN_ROOM) {
      measure.removeAttribute('data-margin');
      placed = '';
      write('');
      return;
    }
    for (const el of blocks) sizes.observe(el);
    measure.setAttribute('data-margin', '');
    // Out of the text first, or the text can't be measured.
    if (at.join() !== placed) {
      placed = at.join();
      write(rules(at, at.map(() => 0)));
    }
    const beside = (i: number): number => {
      while (i >= 0 && isItem[i]) i--;
      return i < 0 ? 0 : blocks[i].offsetTop;
    };
    const wanted = at.map((i) => ({ top: beside(i), height: blocks[i].offsetHeight }));
    const tops = stack(wanted, GAP);
    const end = tops.at(-1)! + wanted.at(-1)!.height;
    write(`${rules(at, tops)}\n${TEXT} { min-height: ${end}px; }`);
  };

  // Also once the changed parts are drawn: a picture sent to the margin is
  // only marked so a moment later.
  let frame = 0;
  const changed = (): void => {
    lay();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(lay);
  };

  const sizes = new ResizeObserver(lay);
  sizes.observe(page);
  sizes.observe(text);
  editor.on('transaction', changed);
  lay();
  return () => {
    editor.off('transaction', changed);
    cancelAnimationFrame(frame);
    sizes.disconnect();
    measure.removeAttribute('data-margin');
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  };
}
