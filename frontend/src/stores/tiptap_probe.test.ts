/**
 * Probe test: Verify svelte-tiptap and tiptap-markdown work with Svelte 5.
 * Per Code Guidelines: 'Always check library functionality before implementing.'
 * Tests: 1) Editor creation, 2) Markdown serialization, 3) Markdown parsing, 4) Toolbar extensions
 * 
 * Uses the same editorConfig as the production editor to ensure consistency.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createHnotesEditor, getMarkdownFromEditor, setMarkdownContent } from '@utils/editorConfig';
import type { Editor } from '@tiptap/core';

describe('TipTap + tiptap-markdown probe', () => {
  let editor: Editor;

  beforeEach(() => {
    editor = createHnotesEditor('');
  });

  it('creates a TipTap editor instance', () => {
    expect(editor).toBeDefined();
    expect(editor).toBeInstanceOf(Object);
  });

  it('serializes editor content to markdown via tiptap-markdown', () => {
    editor.commands.setContent('<h1>Hello World</h1><p>This is <strong>bold</strong> and <em>italic</em>.</p>');

    const markdown = getMarkdownFromEditor(editor);
    expect(markdown).toBeDefined();
    expect(typeof markdown).toBe('string');
    expect(markdown).toContain('Hello World');
    expect(markdown).toContain('bold');
    expect(markdown).toContain('italic');
  });

  it('parses markdown into the editor content', () => {
    const md = '# Hello\n\nThis is **bold** and *italic*.';
    setMarkdownContent(editor, md);

    // Verify the editor has parsed the markdown into proper nodes
    expect(editor.getHTML()).toContain('Hello');
    expect(editor.getHTML()).toContain('bold');
    expect(editor.getHTML()).toContain('italic');
  });

  it('roundtrips markdown: set markdown -> get markdown', () => {
    const original = '# Heading 1\n\nParagraph with **bold** and *italic*.';
    setMarkdownContent(editor, original);

    const output = getMarkdownFromEditor(editor);
    expect(output).toContain('Heading 1');
    expect(output).toContain('bold');
    expect(output).toContain('italic');
  });

  it('supports heading formatting', () => {
    editor.commands.setContent('<p>text</p>');
    editor.commands.setHeading({ level: 2 });
    editor.commands.insertContent('Heading 2');

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('##');
  });

  it('supports bold formatting', () => {
    editor.commands.setContent('<p>text</p>');
    editor.commands.selectAll();
    editor.commands.setBold();

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('**');
  });

  it('supports italic formatting', () => {
    editor.commands.setContent('<p>text</p>');
    editor.commands.selectAll();
    editor.commands.setItalic();

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('*');
  });

  it('supports strikethrough formatting', () => {
    editor.commands.setContent('<p>text</p>');
    editor.commands.selectAll();
    editor.commands.setStrike();

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('~~');
  });

  it('supports bullet list', () => {
    editor.commands.setContent('<ul><li><p>item 1</p></li><li><p>item 2</p></li></ul>');

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('-');
    expect(md).toContain('item 1');
  });

  it('supports ordered list', () => {
    editor.commands.setContent('<ol><li><p>item 1</p></li><li><p>item 2</p></li></ol>');

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('1.');
    expect(md).toContain('item 1');
  });

  it('supports blockquote', () => {
    editor.commands.setContent('<blockquote><p>quoted text</p></blockquote>');

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('>');
    expect(md).toContain('quoted text');
  });

  it('supports horizontal rule', () => {
    editor.commands.setContent('<p>before</p><hr><p>after</p>');

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('---');
  });

  it('supports code blocks with lowlight', () => {
    editor.commands.setContent('<pre><code class="language-typescript">const x = 1;</code></pre>');

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('```');
    expect(md).toContain('typescript');
    expect(md).toContain('const x = 1;');
  });

  it('supports links', () => {
    editor.commands.setContent('<p><a href="https://example.com">example link</a></p>');

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('[example link]');
    expect(md).toContain('(https://example.com)');
  });

  it('supports underline formatting', () => {
    editor.commands.setContent('<p><u>underlined text</u></p>');

    const md = getMarkdownFromEditor(editor);
    expect(md).toContain('underlined text');
  });
});
