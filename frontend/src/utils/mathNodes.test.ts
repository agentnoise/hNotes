/**
 * §52 KaTeX math nodes — schema registration, markdown round-trip, and the
 * live input rules (`$…$` inline, `$$` block).
 */
import { describe, it, expect } from 'vitest';
import {
  createHnotesEditor,
  getMarkdownFromEditor,
  getHnotesExtensions,
} from '@utils/editorConfig';
import { MathInline, MathBlock } from '@utils/mathNodes';

function typeText(editor: ReturnType<typeof createHnotesEditor>, text: string): void {
  const view = editor.view;
  for (const ch of text) {
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (f: any) => f && f(view, from, to, ch));
    if (!handled) view.dispatch(view.state.tr.insertText(ch, from, to));
  }
}

function nodeOfType(editor: ReturnType<typeof createHnotesEditor>, name: string) {
  let attrs: Record<string, unknown> | null = null;
  editor.state.doc.descendants((node) => {
    if (node.type.name === name && !attrs) attrs = { ...node.attrs };
  });
  return attrs as { latex: string } | null;
}

describe('math nodes', () => {
  it('register MathInline + MathBlock in the extension set', () => {
    expect(MathInline.name).toBe('mathInline');
    expect(MathBlock.name).toBe('mathBlock');
    const names = getHnotesExtensions().map((e) => e.name);
    expect(names).toContain('mathInline');
    expect(names).toContain('mathBlock');
  });

  describe('markdown parse', () => {
    it('parses inline `$x^2$`', () => {
      const editor = createHnotesEditor('Energy $x^2$ here');
      expect(nodeOfType(editor, 'mathInline')).toEqual({ latex: 'x^2' });
    });

    it('parses a block `$$ … $$` (multi-line)', () => {
      const editor = createHnotesEditor('$$\nE = mc^2\n$$');
      expect(nodeOfType(editor, 'mathBlock')).toEqual({ latex: 'E = mc^2' });
    });

    it('parses a single-line block `$$ x $$`', () => {
      const editor = createHnotesEditor('$$ a+b $$');
      expect(nodeOfType(editor, 'mathBlock')).toEqual({ latex: 'a+b' });
    });
  });

  describe('markdown round-trip', () => {
    it('round-trips inline math', () => {
      const editor = createHnotesEditor('Energy $x^2$ here');
      expect(getMarkdownFromEditor(editor)).toContain('$x^2$');
    });

    it('round-trips block math', () => {
      const editor = createHnotesEditor('$$\nE = mc^2\n$$');
      expect(getMarkdownFromEditor(editor)).toContain('$$\nE = mc^2\n$$');
    });
  });

  describe('input rules (live typing)', () => {
    it('typing `$x^2$` becomes an inline math node', () => {
      const editor = createHnotesEditor('');
      typeText(editor, '$x^2$');
      expect(nodeOfType(editor, 'mathInline')).toEqual({ latex: 'x^2' });
      expect(editor.getText()).not.toContain('$');
    });

    it('typing `$$` on an empty line opens a block math node', () => {
      const editor = createHnotesEditor('');
      typeText(editor, '$$');
      expect(nodeOfType(editor, 'mathBlock')).toEqual({ latex: '' });
    });
  });
});
