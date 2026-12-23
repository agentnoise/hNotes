/** The headings of a note, for a list to jump around in. */
import { isChatNote } from '@utils/marginNotes';
import type { Node } from '@tiptap/pm/model';

export interface Heading {
  text: string;
  /** Depth in the list from 0: the note's highest level of heading is 0. */
  depth: number;
  /** Where the heading starts in the document. */
  pos: number;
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
