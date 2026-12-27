/**
 * Turning what is written on a slip (Notebook's "New") into a note: its name
 * from the first line, and Markdown that keeps the lines apart.
 */

const MAX_NAME = 80;

/** A line that is part of a list, quote or table, or continues one. */
const BLOCK_LINE = /^(\s+\S|[-*+] |\d+[.)] |>|\|)/;
const FENCE = /^\s*(```|~~~)/;

/** `text` as a note name: without Markdown marks and without what file names
 *  or links can't have. Empty when nothing is left. */
export function noteName(text: string): string {
  const plain = text
    .trim()
    .replace(/^(#{1,6}\s+|>\s*|([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?)/, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '');
  if (plain.length <= MAX_NAME) return plain;
  const cut = plain.slice(0, MAX_NAME + 1);
  const space = cut.lastIndexOf(' ');
  return (space > MAX_NAME / 2 ? cut.slice(0, space) : plain.slice(0, MAX_NAME)).replace(/[. ]+$/, '');
}

const QUESTION = /^(who|what|when|where|which|why|how|is|are|was|were|do|does|did|can|could|should|would|will)\s/i;

/** Whether `text` reads as something to ask, not as a name. */
export function isQuestion(text: string): boolean {
  return text.trim().endsWith('?') || QUESTION.test(text.trim());
}

/** Single line breaks don't show in Markdown: give plain lines a blank one. */
export function keepLines(text: string): string {
  const out: string[] = [];
  let code = false;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const last = out[out.length - 1];
    const fence = FENCE.test(line);
    if (!code && last?.trim() && line.trim() && !(BLOCK_LINE.test(last) && BLOCK_LINE.test(line))) out.push('');
    out.push(line.trimEnd());
    if (fence) code = !code;
  }
  return out.join('\n').trim();
}

/** The name and text of the note for a slip. The first line is only the name,
 *  unless the name can't say all of it. */
export function slipToNote(text: string): { name: string; body: string } {
  const trimmed = text.trim();
  const [first = '', ...rest] = trimmed.split('\n');
  const name = noteName(first);
  const whole = first.trim().replace(/^#{1,6}\s+/, '') === name;
  return { name: name || 'Untitled', body: keepLines(whole ? rest.join('\n') : trimmed) };
}

/** `content` with `text` added at the end, as a paragraph of its own. */
export function addToEnd(content: string, text: string): string {
  const before = content.trimEnd();
  return before ? `${before}\n\n${text}\n` : `${text}\n`;
}

/** `content` without the last place that has `text`; null when it is gone. */
export function takeOut(content: string, text: string): string | null {
  const at = content.lastIndexOf(text);
  if (at < 0) return null;
  const before = content.slice(0, at).trimEnd();
  const after = content.slice(at + text.length).trim();
  return [before, after].filter(Boolean).join('\n\n') + (before || after ? '\n' : '');
}
