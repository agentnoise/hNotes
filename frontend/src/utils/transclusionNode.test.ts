/**
 * §61 Transclusion node — schema registration + markdown round-trip.
 * `![[Note]]` / `![[Note#Heading]]` ⇄ a `transclusion` block node.
 */
import { describe, it, expect } from 'vitest';
import {
  createHnotesEditor,
  getMarkdownFromEditor,
  getHnotesExtensions,
} from '@utils/editorConfig';
import { TransclusionNode } from '@utils/transclusionNode';

/** Simulate live typing so input rules fire (they hook `handleTextInput`,
 *  which `insertContent`/`setContent` bypass). */
function typeText(editor: ReturnType<typeof createHnotesEditor>, text: string): void {
  const view = editor.view;
  for (const ch of text) {
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (f: any) => f && f(view, from, to, ch));
    if (!handled) view.dispatch(view.state.tr.insertText(ch, from, to));
  }
}

function firstTransclusion(editor: ReturnType<typeof createHnotesEditor>) {
  let attrs: { target: string; anchor: string | null } | null = null;
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'transclusion' && !attrs) {
      attrs = { target: node.attrs.target, anchor: node.attrs.anchor };
    }
  });
  return attrs;
}

describe('TransclusionNode', () => {
  it('is registered in the hnotes extension set as "transclusion"', () => {
    expect(TransclusionNode.name).toBe('transclusion');
    expect(getHnotesExtensions().map((e) => e.name)).toContain('transclusion');
  });

  it('parses `![[Note]]` into a transclusion node (no anchor)', () => {
    const editor = createHnotesEditor('![[Other Note]]');
    expect(firstTransclusion(editor)).toEqual({ target: 'Other Note', anchor: null });
  });

  it('parses `![[Note#Heading]]` into target + anchor', () => {
    const editor = createHnotesEditor('![[Other Note#Section Two]]');
    expect(firstTransclusion(editor)).toEqual({ target: 'Other Note', anchor: 'Section Two' });
  });

  it('round-trips a whole-note embed back to markdown', () => {
    const editor = createHnotesEditor('![[Other Note]]');
    expect(getMarkdownFromEditor(editor)).toContain('![[Other Note]]');
  });

  it('round-trips a section embed back to markdown', () => {
    const editor = createHnotesEditor('![[Other Note#Section Two]]');
    expect(getMarkdownFromEditor(editor)).toContain('![[Other Note#Section Two]]');
  });

  it('leaves an ordinary image `![alt](src)` alone', () => {
    const editor = createHnotesEditor('![alt](pic.png)');
    expect(firstTransclusion(editor)).toBeNull();
  });

  it('typing `![[Note]]` live converts to a transclusion (input rule)', () => {
    const editor = createHnotesEditor('');
    typeText(editor, '![[Other Note]]');
    expect(firstTransclusion(editor)).toEqual({ target: 'Other Note', anchor: null });
  });

  it('typing `![[Note#Section]]` live converts whole thing, anchor included', () => {
    const editor = createHnotesEditor('');
    typeText(editor, '![[Other Note#Section Two]]');
    expect(firstTransclusion(editor)).toEqual({ target: 'Other Note', anchor: 'Section Two' });
    // No stray `![[` / `#Section` text left around the node.
    expect(editor.getText()).not.toContain('[[');
    expect(editor.getText()).not.toContain('#Section');
  });
});
