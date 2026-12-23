/**
 * Tests for the custom block `image` node — schema, commands, and the
 * markdown round-trip. Width/alignment are persisted via an HTML comment
 * suffixed to the image syntax: `![alt](src)<!--hnote-img:width=50%;alignment=center-->`.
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

  it('serializes non-default width/alignment as an HTML comment', () => {
    const editor = createHnotesEditor('');
    editor.commands.setImage({
      src: '.assets/images/y.webp',
      alt: 'Y',
      width: '25%',
      alignment: 'center',
    });
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('![Y](.assets/images/y.webp)');
    expect(md).toContain('<!--hnote-img:width=25%;alignment=center-->');
  });

  it('does NOT emit comment when width/alignment are defaults', () => {
    const editor = createHnotesEditor('');
    editor.commands.setImage({
      src: '.assets/images/y.webp',
      alt: 'Y',
      width: '100%',
      alignment: 'left',
    });
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('![Y](.assets/images/y.webp)');
    expect(md).not.toContain('hnote-img');
  });

  it('updateImage changes width/alignment and serializes as comment', () => {
    const editor = createHnotesEditor(
      '![Z](.assets/images/z.jpg)',
    );
    editor.commands.selectAll();
    editor.commands.updateImage({ width: '50%', alignment: 'right' });
    let attrs: Record<string, unknown> | null = null;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') attrs = node.attrs;
    });
    expect(attrs).not.toBeNull();
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('![Z](.assets/images/z.jpg)');
    expect(md).toContain('<!--hnote-img:width=50%;alignment=right-->');
  });

  it('round-trips width/alignment from comment back to node attributes', () => {
    const editor = createHnotesEditor(
      '![R](.assets/images/r.png)<!--hnote-img:width=75%;alignment=center-->',
    );
    let found = false;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') {
        found = true;
        expect(node.attrs.src).toBe('.assets/images/r.png');
        expect(node.attrs.alt).toBe('R');
        expect(node.attrs.width).toBe('75%');
        expect(node.attrs.alignment).toBe('center');
      }
    });
    expect(found).toBe(true);
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('<!--hnote-img:width=75%;alignment=center-->');
  });

  it('round-trips only width (alignment left is default, omitted)', () => {
    const editor = createHnotesEditor(
      '![W](.assets/images/w.bmp)<!--hnote-img:width=50%-->',
    );
    let found = false;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') {
        found = true;
        expect(node.attrs.width).toBe('50%');
        expect(node.attrs.alignment).toBe('left');
      }
    });
    expect(found).toBe(true);
    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('<!--hnote-img:width=50%-->');
    expect(md).not.toContain('alignment');
  });
});

describe('pictures in the margin', () => {
  it('keep their place and size in the file', () => {
    const md = 'Text\n\n![A fern](.assets/fern.png)<!--hnote-img:width=50%;alignment=margin-->';
    const editor = createHnotesEditor(md);
    expect(getMarkdownFromEditor(editor)).toBe(md);
    editor.destroy();
  });
});

describe('what follows a picture', () => {
  it.each([
    'A\n\n![a](x.png)\n\n## Next\n\nText',
    'A\n\n![a](x.png)<!--hnote-img:width=50%-->\n\n- one\n- two',
    '![a](x.png)\n\n![b](y.png)\n\n> Quoted',
    '- item\n\n  ![a](x.png)\n\n  more',
    '> [!tip]\n> ![a](x.png)\n>\n> more',
  ])('stays a block of its own: %j', (md) => {
    const editor = createHnotesEditor(md);
    expect(getMarkdownFromEditor(editor)).toBe(md);
    editor.destroy();
  });
});
