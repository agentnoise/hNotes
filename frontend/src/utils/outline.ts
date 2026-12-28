/** The headings of a note, for a list to jump around in. */
import { isChatNote } from '@utils/marginNotes';
import { stripFrontmatter } from '@utils/sectionSlice';
import type { Node } from '@tiptap/pm/model';

export interface Heading {
  text: string;
  /** Depth in the list from 0: the note's highest level of heading is 0. */
  depth: number;
  /** Where the heading starts in the document. */
  pos: number;
}

/** A line of text without its marks, as the editor shows it. */
function plain(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|==|`)(.+?)\1/g, '$2')
    .replace(/(?<![\w*])([*_])(\S(?:.*?\S)?)\1(?![\w*])/g, '$2')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .trim();
}

/** The headings of a note that is not in the editor, from its Markdown. `pos`
 *  is then only their place in the list. */
export function headingsIn(markdown: string): Heading[] {
  const found: { text: string; level: number }[] = [];
  let fence = '';
  for (const line of stripFrontmatter(markdown).split(/\r?\n/)) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (mark && (!fence || fence === mark)) fence = fence ? '' : mark;
    else if (!fence) {
      const [, marks, rest] = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line) ?? [];
      const text = rest && plain(rest);
      if (text) found.push({ text, level: marks.length });
    }
  }
  const top = Math.min(...found.map((h) => h.level));
  return found.map(({ text, level }, pos) => ({ text, pos, depth: level - top }));
}

/** Where a heading of one list is in another: the same text, as often seen. */
export function sameHeading(from: Heading[], index: number, to: Heading[]): number {
  const text = from[index]?.text;
  let nth = from.slice(0, index).filter((h) => h.text === text).length;
  const at = to.findIndex((h) => h.text === text && nth-- === 0);
  return at === -1 ? Math.min(index, to.length - 1) : at;
}

export function headingsOf(doc: Node): Heading[] {
  const found: { text: string; level: number; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (isChatNote(node)) return false;
    if (node.type.name !== 'heading') return !node.isTextblock;
    const text = node.textContent.trim();
    if (text) found.push({ text, level: Number(node.attrs.level) || 1, pos });
    return false;
  });
  const top = Math.min(...found.map((h) => h.level));
  return found.map(({ text, level, pos }) => ({ text, pos, depth: level - top }));
}

/** Which heading is being read, from their distances to the top of the page:
 *  the last one in the upper third, or the last one there is at the end. */
export function currentHeading(tops: number[], pageHeight: number, atEnd: boolean): number {
  if (atEnd) return tops.findLastIndex((top) => top < pageHeight);
  return tops.findLastIndex((top) => top < pageHeight / 3);
}
