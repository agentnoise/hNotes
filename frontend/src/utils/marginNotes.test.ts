/** Chat answers kept in a note: where they go, and what the file says. */
import { afterEach, describe, expect, it } from 'vitest';
import { tick } from 'svelte';
import { createHnotesEditor, getMarkdownFromEditor } from '@utils/editorConfig';
import { askAbout, askFurther, findPassage, keepAnswer, readQuestion } from '@utils/marginNotes';
import { stack } from '@utils/marginLayout';
import { headingsOf } from '@utils/outline';

const editors: ReturnType<typeof createHnotesEditor>[] = [];
afterEach(async () => {
  await tick(); // or the callouts are gone before they are drawn
  for (const e of editors.splice(0)) e.destroy();
});
function load(md: string) {
  const editor = createHnotesEditor(md);
  editors.push(editor);
  return editor;
}
const NOTE = 'Two kingfishers by the bridge.\n\nThe ferns are **still** green.\n\nNext time bring the lens.';

describe('readQuestion', () => {
  it('takes the quoted passage and the question apart', () => {
    expect(readQuestion('> The ferns\n> are green\n\nWhich fern\nis this?')).toEqual({
      passage: 'The ferns\nare green',
      question: 'Which fern is this?',
    });
    expect(readQuestion('Summarize this\n\n"""\nThe ferns\n"""')).toEqual({ passage: 'The ferns', question: 'Summarize this' });
  });
  it('manages without either, and shortens a long question', () => {
    expect(readQuestion('Why?')).toEqual({ passage: '', question: 'Why?' });
    expect(readQuestion('> Only this')).toEqual({ passage: 'Only this', question: '' });
    expect(readQuestion('a '.repeat(200)).question.length).toBeLessThanOrEqual(160);
  });
});

describe('askAbout', () => {
  it('is taken apart again, without what only the AI needs', () => {
    const message = askAbout('The ferns\nare green', 'Which fern?', true);
    expect(message).toContain('(Answer');
    expect(readQuestion(message)).toEqual({ passage: 'The ferns\nare green', question: 'Which fern?' });
    expect(askAbout('', 'Why?')).toBe('Why?');
  });
  it('goes on from a kept answer', () => {
    const message = askFurther({ note: null, passage: 'The ferns', question: 'Which?', answer: 'Christmas fern.' }, 'And in winter?');
    expect(message).toBe('> The ferns\n>\n> I asked: Which?\n>\n> You answered: Christmas fern.\n\nAnd in winter?');
    expect(readQuestion(message).question).toBe('And in winter?');
  });
});

describe('keepAnswer', () => {
  it('goes after the paragraph it is about, as a callout in the file', () => {
    const e = load(NOTE);
    const { beside } = keepAnswer(e, '> ferns are still green\n\nWhich fern?', 'Maybe *Christmas* fern.\n\n- Look for scales');
    expect(beside).toBe('The ferns are still green.');
    const md = getMarkdownFromEditor(e);
    expect(md).toBe(
      'Two kingfishers by the bridge.\n\nThe ferns are **still** green.\n\n> [!chat] Which fern?\n> Maybe *Christmas* fern.\n>\n> - Look for scales\n\nNext time bring the lens.',
    );
    expect(getMarkdownFromEditor(load(md))).toBe(md);
  });
  it('goes where the cursor is when the passage is gone, after answers kept before', () => {
    const e = load(NOTE);
    e.commands.setTextSelection(3);
    keepAnswer(e, 'First?', 'One.');
    keepAnswer(e, '> not in here\n\nSecond?', 'Two.');
    const titles = (e.getJSON().content ?? []).map((n) => n.attrs?.title ?? n.type);
    expect(titles).toEqual(['paragraph', 'First?', 'Second?', 'paragraph', 'paragraph']);
  });
  it('finds a passage of several paragraphs by its end, and never in an answer', () => {
    const e = load(`${NOTE}\n\n> [!chat] Q\n> Bring the lens cap.`);
    expect(findPassage(e.state.doc, 'The ferns are still green.\nNext time')).toBe(2);
    expect(findPassage(e.state.doc, 'lens cap')).toBe(-1);
  });
  it('leaves headings in an answer out of the outline', () => {
    const e = load('## Mine\n\nText\n\n> [!chat] Q\n> ## Its own');
    expect(headingsOf(e.state.doc).map((h) => h.text)).toEqual(['Mine']);
  });
});

describe('stack', () => {
  it('moves things down only when the one before is in the way', () => {
    expect(stack([{ top: 10, height: 100 }, { top: 40, height: 20 }, { top: 400, height: 5 }], 10)).toEqual([10, 120, 400]);
  });
});
