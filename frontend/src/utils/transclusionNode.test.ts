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
});
