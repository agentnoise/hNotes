/**
 * Unit tests for wikilinkMark utility.
 * Tests: mark creation, attributes, parseHTML, renderHTML, markdown serialization/parsing,
 * encodeWikilinkPath (P2-015 fix: segment-based encoding preserving '/' separators).
 */

import { describe, it, expect } from 'vitest';
import { createHnotesEditor, getMarkdownFromEditor } from '@utils/editorConfig';
import { encodeWikilinkPath } from '@utils/wikilinkMark';
describe('wikilinkMark', () => {
  describe('WikilinkMark extension', () => {
    it('is included in the hnotes extensions', () => {
      const editor = createHnotesEditor('');
      const hasWikilinkMark = editor.schema.marks.wikilink != null;
      expect(hasWikilinkMark).toBe(true);
      editor.destroy();
    });

    it('is not inclusive — typing after a wikilink produces plain text', () => {
      const mark = createHnotesEditor('').schema.marks.wikilink;
      expect(mark.spec.inclusive).toBe(false);
    });

    it('excludes the link mark', () => {
      const mark = createHnotesEditor('').schema.marks.wikilink;
      expect(mark.spec.excludes).toContain('link');
    });
  });

  describe('markdown round-trip serialization (P1-002 fix)', () => {
    it('serializes wikilink mark as [[target]] without escaping', () => {
      const editor = createHnotesEditor('Hello [[My Note]] world');
      const md = getMarkdownFromEditor(editor);
      // Should NOT be escaped as \[\[My Note]]
      expect(md).toContain('[[My Note]]');
      expect(md).not.toContain('\\[\\[My Note]]');
      editor.destroy();
    });

    it('parses [[target]] from markdown and preserves it on save', () => {
      const editor = createHnotesEditor('Link to [[Another Note]] here');
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('[[Another Note]]');
      expect(md).not.toContain('\\[\\[');
      editor.destroy();
    });

    it('handles multiple wikilinks in a single document', () => {
      const editor = createHnotesEditor('Link to [[Note A]] and [[Note B]] and [[Note C]]');
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('[[Note A]]');
      expect(md).toContain('[[Note B]]');
      expect(md).toContain('[[Note C]]');
      expect(md).not.toContain('\\[\\[');
      editor.destroy();
    });

    it('handles wikilinks with spaces in target name', () => {
      const editor = createHnotesEditor('See [[My Long Note Name]]');
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('[[My Long Note Name]]');
      expect(md).not.toContain('\\[\\[');
      editor.destroy();
    });

    it('handles wikilinks with path separators', () => {
      const editor = createHnotesEditor('See [[folder/note]]');
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('[[folder/note]]');
      expect(md).not.toContain('\\[\\[');
      editor.destroy();
    });

    it('round-trips wikilinks through editor without corruption', () => {
      // Load markdown with wikilink, get it back, and verify it's unchanged
      const input = 'Some text [[Target Note]] more text';
      const editor = createHnotesEditor(input);
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('[[Target Note]]');
      // Ensure no double-escaping on repeated round-trips
      expect(md).not.toContain('\\[\\[');
      editor.destroy();
    });

    it('does not interfere with regular markdown links', () => {
      const editor = createHnotesEditor('Regular [link](https://example.com) and [[wikilink]]');
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('[link]');
      expect(md).toContain('(https://example.com)');
      expect(md).toContain('[[wikilink]]');
      editor.destroy();
    });

    it('round-trips an aliased [[target|display]] link, preserving both parts', () => {
      const editor = createHnotesEditor('See [[Work/Task|Task]] today');
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('[[Work/Task|Task]]');
      expect(md).not.toContain('\\[\\[');
      editor.destroy();
    });

    it('shows only the display label in the rendered link, targets the path', () => {
      const editor = createHnotesEditor('[[Work/Task|Task]]');
      const html = editor.getHTML();
      expect(html).toContain('data-wikilink="Work/Task"');
      // Visible text is the alias, not the path.
      expect(html).toContain('>Task<');
      expect(html).not.toContain('>Work/Task<');
      editor.destroy();
    });

    it('collapses to a clean [[name]] when target equals the display text', () => {
      // A plain link whose target and label match must not gain a redundant
      // `name|name` alias on save.
      const editor = createHnotesEditor('[[Task]]');
      const md = getMarkdownFromEditor(editor);
      expect(md).toContain('[[Task]]');
      expect(md).not.toContain('[[Task|Task]]');
      editor.destroy();
    });
  });

  describe('renderHTML', () => {
    it('renders wikilink marks as <a> elements with data-wikilink attribute', () => {
      const editor = createHnotesEditor('[[My Note]]');
      const html = editor.getHTML();
      expect(html).toContain('data-wikilink');
      expect(html).toContain('My Note');
      editor.destroy();
    });

    it('renders wikilink marks with class="wikilink"', () => {
      const editor = createHnotesEditor('[[My Note]]');
      const html = editor.getHTML();
      expect(html).toContain('class="wikilink"');
      editor.destroy();
    });

    it('renders href as SPA route /notes/... not hash #/notes/...', () => {
      const editor = createHnotesEditor('[[My Note]]');
      const html = editor.getHTML();
      // Must be a proper SPA route, not a hash fragment
      expect(html).toContain('href="/notes/');
      expect(html).not.toContain('href="#/notes/');
      editor.destroy();
    });

    it('encodes wikilink target in href for safe URL usage', () => {
      const editor = createHnotesEditor('[[My Note]]');
      const html = editor.getHTML();
      // Spaces must be encoded in the URL
      expect(html).toContain('My%20Note');
      editor.destroy();
    });
  });

  describe('encodeWikilinkPath — P2-015 regression: path-based wikilinks', () => {
    it('preserves / separators in path-based wikilinks', () => {
      // encodeURIComponent('folder/note') = 'folder%2Fnote' (BROKEN)
      // encodeWikilinkPath('folder/note') = 'folder/note' (CORRECT)
      expect(encodeWikilinkPath('folder/note')).toBe('folder/note');
    });

    it('encodes spaces in each segment', () => {
      expect(encodeWikilinkPath('My Note')).toBe('My%20Note');
    });

    it('encodes spaces in path segments while preserving /', () => {
      expect(encodeWikilinkPath('folder/My Note')).toBe('folder/My%20Note');
    });

    it('encodes special characters in each segment', () => {
      expect(encodeWikilinkPath('note#1')).toBe('note%231');
      expect(encodeWikilinkPath('folder/note?')).toBe('folder/note%3F');
    });

    it('handles deeply nested paths', () => {
      expect(encodeWikilinkPath('a/b/c/d')).toBe('a/b/c/d');
      expect(encodeWikilinkPath('a/My Note/c')).toBe('a/My%20Note/c');
    });

    it('handles empty string', () => {
      expect(encodeWikilinkPath('')).toBe('');
    });

    it('handles single segment without slashes', () => {
      expect(encodeWikilinkPath('SimpleNote')).toBe('SimpleNote');
    });

    it('differs from encodeURIComponent for path-based wikilinks', () => {
      // This is the core P2-015 regression test:
      // encodeURIComponent encodes '/' as '%2F', breaking path navigation
      const target = 'folder/My Note';
      expect(encodeURIComponent(target)).toBe('folder%2FMy%20Note'); // BROKEN
      expect(encodeWikilinkPath(target)).toBe('folder/My%20Note'); // FIXED
    });
  });
});
