/**
 * The margin of a note (Notebook layout): kept chat answers, margin pictures
 * and the place to ask something, each beside the paragraph it belongs to.
 * Without room for a margin they are under that paragraph. Tables, pictures,
 * diagrams and code use the width of the margin too, where it is free.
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

/** Where something is asked: not part of the note, but laid out with it. */
export interface MarginAsk {
  el: HTMLElement;
  /** The top-level block it is beside. */
  beside: number;
  /** Being used: it gets its own place, and other things make way. When not,
   *  it only takes what is free. */
  open: boolean;
}

export interface Margin {
  /** Place this, or nothing. While there is one, the margin is always kept. */
  ask: (next: MarginAsk | null) => void;
  stop: () => void;
}

/** Whether a block can use the margin's width as well as its own. */
export const isWide = (el: Element): boolean => el.matches('table, .tableWrapper, [class*="node-"]:not(.node-callout)');
export const isMarginItem = (el: Element): boolean => el.matches(ITEM) || [...el.children].some((c) => c.matches(ITEM));

/** The first place at or under `top` where `height` fits between `taken`,
 *  which is in order. */
export function firstFree(top: number, height: number, taken: { top: number; bottom: number }[], gap: number): number {
  for (const t of taken) if (top < t.bottom + gap && top + height + gap > t.top) top = t.bottom + gap;
  return top;
}

/** Keep the margin of `measure`, the column of text in the scrolling `page`,
 *  laid out. */
export function layOutMargin(editor: Editor, page: HTMLElement, measure: HTMLElement): Margin {
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  const text = editor.view.dom;
  let asking: MarginAsk | null = null;
  let wide = new Set<number>();
  let written = '';
  let placed = '';

  const write = (css: string): void => {
    if (css === written) return;
    written = css;
    sheet.replaceSync(css);
  };
  const itemRules = (at: number[], tops: number[]): string[] =>
    at.map((n, i) => `${TEXT} > :nth-child(${n + 1}) { position: absolute; right: 0; top: ${tops[i]}px; width: var(--margin-width); margin: 0; }`);
  const wideRules = (): string[] =>
    [...wide].map((n) => {
      const across = 'calc(100% + var(--margin-width) + 28px)';
      return `${TEXT} > :nth-child(${n + 1}) { max-width: ${across} !important; } ${TEXT} > :nth-child(${n + 1}):not(table) { width: ${across}; }`;
    });
  const put = (el: HTMLElement, place: 'margin' | 'under' | 'away', top = 0, left = 0, width = 0): void => {
    el.dataset.place = place;
    el.style.top = `${top}px`;
    el.style.left = `${left}px`;
    el.style.width = `${width}px`;
  };

  /** No margin: only something being asked needs room, under its paragraph. */
  const layUnder = (blocks: HTMLElement[], isItem: boolean[]): void => {
    measure.removeAttribute('data-margin');
    placed = '';
    wide.clear();
    if (!asking?.open) {
      if (asking) put(asking.el, 'away');
      write('');
      return;
    }
    let last = Math.min(asking.beside, blocks.length - 1);
    while (isItem[last + 1]) last++;
    const width = text.clientWidth;
    put(asking.el, 'under', 0, text.offsetLeft, width);
    write(`[data-asking] .ProseMirror > :nth-child(${last + 1}) { margin-bottom: ${asking.el.offsetHeight + 2 * GAP}px !important; }`);
    const under = blocks[last].getBoundingClientRect().bottom - measure.getBoundingClientRect().top;
    put(asking.el, 'under', under + GAP / 2, text.offsetLeft, width);
  };

  const lay = (): void => {
    if (editor.isDestroyed) return;
    const blocks = [...text.children] as HTMLElement[];
    const isItem = blocks.map(isMarginItem);
    const at = blocks.flatMap((_, i) => (isItem[i] ? [i] : []));
    measure.toggleAttribute('data-asking', asking?.open === true);
    // With its scrollbar, which can come and go with the margin.
    if ((!at.length && !asking) || page.offsetWidth < MARGIN_ROOM || !blocks.length) {
      layUnder(blocks, isItem);
      return;
    }
    for (const el of blocks) sizes.observe(el);
    measure.setAttribute('data-margin', '');
    // Out of the text first, or the text can't be measured.
    if (at.join() !== placed) {
      placed = at.join();
      wide = new Set();
      write(itemRules(at, at.map(() => 0)).join('\n'));
    }
    // What stands in the margin, in order, and the block each is beside.
    const beside = (i: number): number => {
      while (i > 0 && isItem[i]) i--;
      return i;
    };
    const entries = at.map((i) => ({ item: i as number | null, beside: beside(i) }));
    if (asking?.open) {
      const after = entries.filter((e) => e.beside <= asking!.beside).length;
      entries.splice(after, 0, { item: null, beside: asking.beside });
    }
    const margin = parseFloat(getComputedStyle(text).paddingRight) - 28;
    const left = text.offsetLeft + text.clientWidth - margin;
    if (asking) put(asking.el, 'margin', asking.el.offsetTop, left, margin);

    // A block that gets wider or narrower moves what is under it, so again
    // until that settles.
    let tops: number[] = [];
    let heights: number[] = [];
    for (let pass = 0; pass < 4; pass++) {
      heights = entries.map((e) => (e.item === null ? asking!.el : blocks[e.item]).offsetHeight);
      tops = stack(
        entries.map((e, i) => ({ top: isItem[e.beside] ? 0 : blocks[e.beside].offsetTop, height: heights[i] })),
        GAP,
      );
      const next = new Set<number>();
      blocks.forEach((el, n) => {
        if (isItem[n] || !isWide(el)) return;
        if (!entries.some((e, i) => e.beside === n || (e.beside < n && tops[i] + heights[i] > el.offsetTop))) next.add(n);
      });
      const same = next.size === wide.size && [...next].every((n) => wide.has(n));
      wide = next;
      const end = tops.length ? tops.at(-1)! + heights.at(-1)! : 0;
      const items = entries.flatMap((e, i) => (e.item === null ? [] : itemRules([e.item], [tops[i]])));
      write([...items, ...wideRules(), `${TEXT} { min-height: ${end}px; }`].join('\n'));
      if (same) break;
    }

    if (!asking) return;
    const mine = entries.findIndex((e) => e.item === null);
    const taken = tops.map((top, i) => ({ top, bottom: top + heights[i] }));
    const block = blocks[Math.min(asking.beside, blocks.length - 1)];
    const top = asking.open ? tops[mine] : firstFree(block.offsetTop, asking.el.offsetHeight, taken, GAP);
    put(asking.el, 'margin', text.offsetTop + top, left, margin);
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
  return {
    ask(next) {
      if (asking && asking.el !== next?.el) sizes.unobserve(asking.el);
      if (next && asking?.el !== next.el) sizes.observe(next.el);
      asking = next;
      lay();
    },
    stop() {
      editor.off('transaction', changed);
      cancelAnimationFrame(frame);
      sizes.disconnect();
      measure.removeAttribute('data-margin');
      measure.removeAttribute('data-asking');
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    },
  };
}
