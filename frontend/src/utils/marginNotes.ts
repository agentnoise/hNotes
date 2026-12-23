/**
 * Chat answers kept in a note — a callout of type `chat`, right after the
 * paragraph it is about:
 *
 *     > [!chat] The question
 *     > The answer.
 *
 * The Notebook layout shows it in the margin beside that paragraph
 * (`@utils/marginLayout`). Classic and other apps show a box under it.
 */
import type { Editor } from '@tiptap/core';
import { DOMParser, Fragment, type Node as DocNode } from '@tiptap/pm/model';

/** The callout type of a kept answer. */
export const CHAT_NOTE = 'chat';

const MAX_QUESTION = 160;

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function isChatNote(node: DocNode | null | undefined): boolean {
  return node?.type.name === 'callout' && String(node.attrs.type).toLowerCase() === CHAT_NOTE;
}

/** Take a message to the chat apart: the passage it quotes, as "Ask chat"
 *  (`> …`) and the prompt buttons (`"""…"""`) put it there, and the question. */
export function readQuestion(message: string): { passage: string; question: string } {
  const fenced = /"""\n([\s\S]*?)\n"""/.exec(message);
  if (fenced) return { passage: fenced[1], question: shorten(message.replace(fenced[0], ' ')) };
  const lines = message.split('\n');
  const end = lines.findIndex((line) => !line.startsWith('>'));
  const quoted = end === -1 ? lines : lines.slice(0, end);
  return {
    passage: quoted.map((line) => line.replace(/^> ?/, '')).join('\n'),
    question: shorten(end === -1 ? '' : lines.slice(end).join(' ')),
  };
}

function shorten(question: string): string {
  const text = oneLine(question);
  return text.length > MAX_QUESTION ? `${text.slice(0, MAX_QUESTION - 1).trimEnd()}…` : text;
}

/** The top-level block where `passage` ends, or -1 when it isn't in the note. */
export function findPassage(doc: DocNode, passage: string): number {
  const last = passage.split('\n').map(oneLine).filter(Boolean).at(-1);
  if (!last) return -1;
  for (let i = 0; i < doc.childCount; i++) {
    const block = doc.child(i);
    if (!isChatNote(block) && oneLine(block.textBetween(0, block.content.size, ' ', ' ')).includes(last)) return i;
  }
  return -1;
}

/** Keep an answer beside the passage it is about, or beside the paragraph the
 *  cursor is in. Returns that paragraph's text and where the answer went. */
export function keepAnswer(editor: Editor, message: string, answer: string): { beside: string; pos: number } {
  const { doc, schema, selection } = editor.state;
  const { passage, question } = readQuestion(message);
  let index = findPassage(doc, passage);
  if (index === -1) index = Math.min(selection.$from.index(0), doc.childCount - 1);
  while (index > 0 && isChatNote(doc.child(index))) index--;
  const beside = oneLine(doc.child(index).textContent);
  // After the answers kept there before.
  let after = index + 1;
  while (after < doc.childCount && isChatNote(doc.child(after))) after++;
  let pos = 0;
  for (let i = 0; i < after; i++) pos += doc.child(i).nodeSize;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tiptap-markdown's storage is untyped
  const html = (editor.storage as any).markdown.parser.parse(answer) as string;
  const body = new window.DOMParser().parseFromString(html, 'text/html').body;
  const content = DOMParser.fromSchema(schema).parse(body).content;
  const paragraph = schema.nodes.paragraph.create(null, answer.trim() ? schema.text(answer.trim()) : null);
  const note = schema.nodes.callout.create(
    { type: CHAT_NOTE, title: question },
    content.size > 0 ? content : Fragment.from(paragraph),
  );
  editor.view.dispatch(editor.state.tr.insert(pos, note));
  return { beside, pos };
}
