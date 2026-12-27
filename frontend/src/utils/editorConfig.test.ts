/**
 * Unit tests for the TipTap editor configuration utility.
 * Tests: createHnotesEditor, getMarkdownFromEditor, setMarkdownContent, getHnotesExtensions
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createHnotesEditor, getMarkdownFromEditor, setMarkdownContent, getHnotesExtensions } from '@utils/editorConfig';
import type { Editor } from '@tiptap/core';

describe('editorConfig', () => {
  let editor: Editor;

  beforeEach(() => {
    editor = createHnotesEditor('# Test\n\nHello **world**');
  });

  describe('createHnotesEditor', () => {
    it('creates a TipTap editor instance', () => {
      expect(editor).toBeDefined();
      expect(editor).toBeInstanceOf(Object);
    });

    it('initializes with the provided markdown content', () => {
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('Test');
      expect(md).toContain('world');
    });

    it('creates an editor with empty content when no initial content is provided', () => {
      const emptyEditor = createHnotesEditor();
      const md = getMarkdownFromEditor(emptyEditor);
      expect(md).toBe('');
      emptyEditor.destroy();
    });

    it('fires onChange callback when content is updated', () => {
      let capturedMarkdown = '';
      const onChangeEditor = createHnotesEditor('initial', (md) => {
        capturedMarkdown = md;
      });

      // Insert content to trigger onUpdate
      onChangeEditor.commands.insertContent(' new');
      expect(capturedMarkdown).toContain('new');

      onChangeEditor.destroy();
    });
  });

  describe('getMarkdownFromEditor', () => {
    it('returns a markdown string', () => {
      const md = getMarkdownFromEditor(editor);
      expect(typeof md).toBe('string');
    });

    it('serializes bold text as **text**', () => {
      const boldEditor = createHnotesEditor('<p>This is <strong>bold</strong> text.</p>');
      const md = getMarkdownFromEditor(boldEditor);
      expect(md).toContain('**bold**');
      boldEditor.destroy();
    });

    it('serializes italic text as *text*', () => {
      const italicEditor = createHnotesEditor('<p>This is <em>italic</em> text.</p>');
      const md = getMarkdownFromEditor(italicEditor);
      expect(md).toContain('*italic*');
      italicEditor.destroy();
    });

    it('serializes headings with # prefix', () => {
      const headingEditor = createHnotesEditor('<h1>Heading 1</h1><h2>Heading 2</h2><h3>Heading 3</h3>');
      const md = getMarkdownFromEditor(headingEditor);
      expect(md).toContain('# Heading 1');
      expect(md).toContain('## Heading 2');
      expect(md).toContain('### Heading 3');
      headingEditor.destroy();
    });

    it('serializes bullet lists with - prefix', () => {
      const listEditor = createHnotesEditor('<ul><li><p>item 1</p></li><li><p>item 2</p></li></ul>');
      const md = getMarkdownFromEditor(listEditor);
      expect(md).toContain('-');
      expect(md).toContain('item 1');
      listEditor.destroy();
    });

    it('serializes ordered lists with 1. prefix', () => {
      const listEditor = createHnotesEditor('<ol><li><p>first</p></li><li><p>second</p></li></ol>');
      const md = getMarkdownFromEditor(listEditor);
      expect(md).toContain('1.');
      expect(md).toContain('first');
      listEditor.destroy();
    });

    it('serializes blockquotes with > prefix', () => {
      const quoteEditor = createHnotesEditor('<blockquote><p>quoted text</p></blockquote>');
      const md = getMarkdownFromEditor(quoteEditor);
      expect(md).toContain('>');
      expect(md).toContain('quoted text');
      quoteEditor.destroy();
    });

    it('serializes horizontal rules as ---', () => {
      const hrEditor = createHnotesEditor('<p>before</p><hr><p>after</p>');
      const md = getMarkdownFromEditor(hrEditor);
      expect(md).toContain('---');
      hrEditor.destroy();
    });

    it('serializes code blocks with ``` fence', () => {
      const codeEditor = createHnotesEditor('<pre><code class="language-javascript">var x = 1;</code></pre>');
      const md = getMarkdownFromEditor(codeEditor);
      expect(md).toContain('```javascript');
      expect(md).toContain('var x = 1;');
      expect(md).toContain('```');
      codeEditor.destroy();
    });

    it('round-trips a dbquery fence preserving language and body', () => {
      const source = '```dbquery\n-- @from projects/tracker\nSELECT * FROM data\n```';
      const dbqueryEditor = createHnotesEditor(source);
      const md = getMarkdownFromEditor(dbqueryEditor);
      expect(md).toContain('```dbquery');
      expect(md).toContain('-- @from projects/tracker');
      expect(md).toContain('SELECT * FROM data');
      dbqueryEditor.destroy();
    });

    it('serializes links as [text](url)', () => {
      const linkEditor = createHnotesEditor('<p><a href="https://example.com">click here</a></p>');
      const md = getMarkdownFromEditor(linkEditor);
      expect(md).toContain('[click here]');
      expect(md).toContain('(https://example.com)');
      linkEditor.destroy();
    });

    it('serializes strikethrough as ~~text~~', () => {
      const strikeEditor = createHnotesEditor('<p><s>deleted</s></p>');
      const md = getMarkdownFromEditor(strikeEditor);
      expect(md).toContain('~~deleted~~');
      strikeEditor.destroy();
    });
  });

  describe('setMarkdownContent', () => {
    it('sets editor content from markdown string', () => {
      setMarkdownContent(editor, '# New Heading\n\nNew paragraph.');
      const html = editor.getHTML();
      expect(html).toContain('New Heading');
      expect(html).toContain('New paragraph');
    });

    it('overwrites previous content', () => {
      setMarkdownContent(editor, '# Replacement');
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('Replacement');
      expect(md).not.toContain('Test');
    });

    it('handles empty content', () => {
      setMarkdownContent(editor, '');
      const md = getMarkdownFromEditor(editor);
      expect(md.trim()).toBe('');
    });
  });

  describe('getHnotesExtensions', () => {
    it('returns an array of extensions', () => {
      const extensions = getHnotesExtensions();
      expect(Array.isArray(extensions)).toBe(true);
      expect(extensions.length).toBeGreaterThan(0);
    });

    it('uses the default placeholder unless one is given', () => {
      const placeholderOf = (exts: ReturnType<typeof getHnotesExtensions>) =>
        (exts.find((e) => e.name === 'placeholder') as { options: { placeholder: string } }).options.placeholder;
      expect(placeholderOf(getHnotesExtensions())).toBe('Begin writing');
      expect(placeholderOf(getHnotesExtensions({ placeholder: 'Notes about this folder' }))).toBe('Notes about this folder');
    });

    it('includes StarterKit extensions', () => {
      const extensionsEditor = createHnotesEditor('');
      // StarterKit provides: bold, italic, heading, bulletList, orderedList, blockquote, hr, code, document, text, paragraph, hardBreak, history
      expect(extensionsEditor.commands.setBold).toBeDefined();
      expect(extensionsEditor.commands.setItalic).toBeDefined();
      extensionsEditor.destroy();
    });

    it('includes strike extension', () => {
      const extEditor = createHnotesEditor('');
      expect(extEditor.commands.setStrike).toBeDefined();
      extEditor.destroy();
    });

    it('includes underline extension', () => {
      const extEditor = createHnotesEditor('');
      expect(extEditor.commands.setUnderline).toBeDefined();
      extEditor.destroy();
    });

    it('includes link extension', () => {
      const extEditor = createHnotesEditor('');
      expect(extEditor.commands.setLink).toBeDefined();
      extEditor.destroy();
    });

    it('includes code block with lowlight', () => {
      const extEditor = createHnotesEditor('```typescript\nconst x = 1;\n```');
      const html = extEditor.getHTML();
      expect(html).toContain('x');
      extEditor.destroy();
    });

    it('includes TaskList extension', () => {
      const extEditor = createHnotesEditor('');
      expect(extEditor.commands.toggleTaskList).toBeDefined();
      extEditor.destroy();
    });

    it('includes Table extensions', () => {
      const extEditor = createHnotesEditor('');
      expect(extEditor.commands.insertTable).toBeDefined();
      extEditor.destroy();
    });

    it('includes SlashCommand extension', () => {
      const extEditor = createHnotesEditor('');
      expect(
        extEditor.extensionManager.extensions.find(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (e: any) => e.name === 'slashCommand',
        ),
      ).toBeDefined();
      extEditor.destroy();
    });

    it('includes Wikilink extension', () => {
      const extEditor = createHnotesEditor('');
      expect(
        extEditor.extensionManager.extensions.find(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (e: any) => e.name === 'wikilink',
        ),
      ).toBeDefined();
      extEditor.destroy();
    });
  });

  describe('markdown roundtrip', () => {
    it('roundtrips basic markdown: set md -> get md', () => {
      const original = '# Title\n\nParagraph with **bold** and *italic*.\n\n- List item\n\n> Quote\n\n---\n\n```js\nconsole.log("hi");\n```';
      const rtEditor = createHnotesEditor(original);
      const result = getMarkdownFromEditor(rtEditor);
      
      expect(result).toContain('# Title');
      expect(result).toContain('**bold**');
      expect(result).toContain('*italic*');
      expect(result).toContain('-');
      expect(result).toContain('>');
      expect(result).toContain('---');
    });

    it('preserves wikilink brackets through editor round-trip (P1-002 fix)', () => {
      // v0.7.3 fix: WikilinkMark now serializes [[target]] without escaping.
      // Previously tiptap-markdown escaped [[ as \[\[, breaking wikilinks on save.
      const original = 'Hello [[My Note]] world';
      const rtEditor = createHnotesEditor(original);
      const result = getMarkdownFromEditor(rtEditor);
      
      // Wikilinks should now round-trip without bracket escaping
      expect(result).toContain('[[My Note]]');
      expect(result).not.toContain('\\[\\[');
      rtEditor.destroy();
    });

    it('preserves multiple wikilinks through editor round-trip', () => {
      const original = 'See [[A]] and [[B]] for details';
      const rtEditor = createHnotesEditor(original);
      const result = getMarkdownFromEditor(rtEditor);
      
      expect(result).toContain('[[A]]');
      expect(result).toContain('[[B]]');
      expect(result).not.toContain('\\[\\[');
      rtEditor.destroy();
    });
  });
});

describe('code blocks in a language that is not known', () => {
  it('still open', () => {
    // highlight.js knows "gcode", lowlight's common set doesn't.
    const editor = createHnotesEditor('```gcode\nG1 X10\n```', () => {});
    expect(editor.getText()).toContain('G1 X10');
    editor.destroy();
  });
});
