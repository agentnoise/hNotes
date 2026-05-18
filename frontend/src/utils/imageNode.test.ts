/**
 * Tests for the custom block `image` node — schema, commands, and the
 * markdown round-trip (the load-bearing part: tiptap-markdown must
 * serialize/parse `![alt](src)` and editor-only width/alignment must
 * NOT leak into markdown).
 */
import { describe, it, expect } from 'vitest';
import {
  createHnotesEditor,
  getMarkdownFromEditor,
  getHnotesExtensions,
} from '@utils/editorConfig';
import { ImageNode } from '@utils/imageNode';

describe('ImageNode', () => {
  it('is registered in the hnotes extension set as a node named "image"', () => {
    expect(ImageNode.name).toBe('image');
    const names = getHnotesExtensions().map((e) => e.name);
    expect(names).toContain('image');
  });

  it('parses `![alt](src)` from markdown into an image node', () => {
    const editor = createHnotesEditor(
      '![A caption](.assets/images/photo.jpg)',
    );
    let found = false;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') {
        found = true;
        expect(node.attrs.src).toBe('.assets/images/photo.jpg');
        expect(node.attrs.alt).toBe('A caption');
      }
    });
    expect(found).toBe(true);
  });

  it('round-trips an image back to `![alt](src)` markdown', () => {
    const editor = createHnotesEditor(
      '![Design mockup](.assets/images/design.png)',
    );
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('![Design mockup](.assets/images/design.png)');
  });

  it('setImage command inserts an image that serializes to markdown', () => {
    const editor = createHnotesEditor('');
    editor.commands.setImage({ src: '.assets/images/x.gif', alt: 'X' });
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('![X](.assets/images/x.gif)');
  });

  it('does NOT serialize width/alignment into markdown (editor-only state)', () => {
    const editor = createHnotesEditor('');
    editor.commands.setImage({
      src: '.assets/images/y.webp',
      alt: 'Y',
      width: '25%',
      alignment: 'center',
    });
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('![Y](.assets/images/y.webp)');
    expect(md).not.toContain('25%');
    expect(md).not.toContain('center');
    expect(md).not.toContain('width');
  });

  it('updateImage changes width/alignment without affecting markdown', () => {
    const editor = createHnotesEditor(
      '![Z](.assets/images/z.jpg)',
    );
    // select the image node so updateAttributes targets it
    editor.commands.selectAll();
    editor.commands.updateImage({ width: '50%', alignment: 'right' });
    let attrs: Record<string, unknown> | null = null;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') attrs = node.attrs;
    });
    expect(attrs).not.toBeNull();
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('![Z](.assets/images/z.jpg)');
    expect(md).not.toContain('50%');
  });
});
