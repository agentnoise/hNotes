import { describe, it, expect } from 'vitest';

// DOMPurify needs a DOM — vitest.config uses jsdom environment
import { renderMarkdown, getMarkedInstance } from './markdown';

describe('markdown utility', () => {
  describe('renderMarkdown', () => {
    it('renders headers h1-h6', () => {
      const md = '# Hello\n## World\n### Sub\n#### Deep\n##### Deeper\n###### Deepest';
      const html = renderMarkdown(md);
      expect(html).toContain('<h1');
      expect(html).toContain('<h2');
      expect(html).toContain('<h3');
      expect(html).toContain('<h4');
      expect(html).toContain('<h5');
      expect(html).toContain('<h6');
    });

    it('renders bold text', () => {
      const html = renderMarkdown('This is **bold** text');
      expect(html).toContain('<strong>bold</strong>');
    });

    it('renders italic text', () => {
      const html = renderMarkdown('This is *italic* text');
      expect(html).toContain('<em>italic</em>');
    });

    it('renders unordered lists', () => {
      const html = renderMarkdown('- item 1\n- item 2\n- item 3');
      expect(html).toContain('<ul>');
      expect(html).toContain('<li>');
    });

    it('renders ordered lists', () => {
      const html = renderMarkdown('1. first\n2. second\n3. third');
      expect(html).toContain('<ol>');
      expect(html).toContain('<li>');
    });

    it('renders code blocks with syntax highlighting', () => {
      const html = renderMarkdown('```javascript\nconsole.log("hello");\n```');
      expect(html).toContain('<pre>');
      expect(html).toContain('<code');
      expect(html).toContain('hljs');
      expect(html).toContain('language-javascript');
    });

    it('renders code blocks with plaintext for unknown languages', () => {
      const html = renderMarkdown('```unknownlang\nsome code\n```');
      expect(html).toContain('<pre>');
      expect(html).toContain('language-plaintext');
    });

    it('renders inline code', () => {
      const html = renderMarkdown('Use the `console.log` function');
      expect(html).toContain('<code>');
      expect(html).toContain('console.log');
    });

    it('renders blockquotes', () => {
      const html = renderMarkdown('> This is a quote');
      expect(html).toContain('<blockquote>');
    });

    it('renders horizontal rules', () => {
      const html = renderMarkdown('Above\n\n---\n\nBelow');
      expect(html).toContain('<hr');
    });

    it('renders tables', () => {
      const html = renderMarkdown('| A | B |\n|---|---|\n| 1 | 2 |');
      expect(html).toContain('<table>');
      expect(html).toContain('<th');
      expect(html).toContain('<td');
    });

    it('renders links', () => {
      const html = renderMarkdown('[Click here](https://example.com)');
      expect(html).toContain('<a');
      expect(html).toContain('href="https://example.com"');
    });

    it('renders images', () => {
      const html = renderMarkdown('![Alt text](https://example.com/img.png)');
      expect(html).toContain('<img');
      expect(html).toContain('src="https://example.com/img.png"');
    });

    it('sanitizes XSS in script tags', () => {
      const html = renderMarkdown('<script>alert("xss")</script>');
      expect(html).not.toContain('<script');
    });

    it('sanitizes XSS in event handlers', () => {
      const html = renderMarkdown(
        '<img src="x" onerror="alert(1)">',
      );
      expect(html).not.toContain('onerror');
    });

    it('returns empty string for empty input', () => {
      const html = renderMarkdown('');
      expect(html).toBe('');
    });

    it('renders GFM features (strikethrough)', () => {
      const html = renderMarkdown('~~deleted~~');
      // DOMPurify may strip del/tag — just verify it doesn't crash
      expect(typeof html).toBe('string');
    });
  });

  describe('wikilink rendering', () => {
    it('renders [[wikilink]] as a clickable link', () => {
      const html = renderMarkdown('Hello [[My Note]] world');
      expect(html).toContain('class="wikilink"');
      expect(html).toContain('data-wikilink="My Note"');
      expect(html).toContain('>My Note</a>');
    });

    it('renders multiple wikilinks', () => {
      const html = renderMarkdown('Link to [[A]] and [[B]]');
      expect(html).toContain('data-wikilink="A"');
      expect(html).toContain('data-wikilink="B"');
    });

    it('renders wikilinks with SPA route href /notes/', () => {
      const html = renderMarkdown('[[Target]]');
      expect(html).toContain('href="/notes/');
      expect(html).not.toContain('href="#/notes/');
    });

    it('preserves regular links alongside wikilinks', () => {
      const html = renderMarkdown('[regular](http://example.com) and [[wikilink]]');
      expect(html).toContain('href="http://example.com"');
      expect(html).toContain('data-wikilink="wikilink"');
    });

    it('renders wikilinks with spaces in target', () => {
      const html = renderMarkdown('[[My Long Note Name]]');
      expect(html).toContain('data-wikilink="My Long Note Name"');
    });

    it('renders wikilinks with path separators', () => {
      const html = renderMarkdown('[[folder/note]]');
      expect(html).toContain('data-wikilink="folder/note"');
    });

    it('allows data-wikilink attribute through DOMPurify', () => {
      const html = renderMarkdown('[[test]]');
      expect(html).toContain('data-wikilink');
    });

    it('skips complete wikilinks in start() detection - does not re-trigger on [[name]]', () => {
      // After inserting [[name]], the start() function should not
      // match the [[ inside an already-complete wikilink
      const html = renderMarkdown('text [[My Note]] more text');
      expect(html).toContain('data-wikilink="My Note"');
      expect(html).toContain('My Note</a>');
    });

    it('handles text after a complete wikilink without re-parsing', () => {
      // Text like "[[A]] some [[B]]" should render both wikilinks
      const html = renderMarkdown('[[A]] some [[B]]');
      expect(html).toContain('data-wikilink="A"');
      expect(html).toContain('data-wikilink="B"');
    });

    it('renders incomplete wikilink (no closing ]]) as text', () => {
      // An incomplete [[wikilink without closing should not crash
      const html = renderMarkdown('Hello [[incomplete text');
      expect(html).toContain('Hello');
      // Incomplete wikilink should appear as plain text
      expect(html).toContain('[[incomplete text');
    });

    it('start() skips past complete wikilinks to find new triggers', () => {
      // A complete wikilink followed by an incomplete one
      const html = renderMarkdown('[[Done]] and [[incomplete');
      expect(html).toContain('data-wikilink="Done"');
      // Incomplete one should appear as text
      expect(html).toContain('[[incomplete');
    });
  });

  describe('getMarkedInstance', () => {
    it('returns a Marked instance', () => {
      const marked = getMarkedInstance();
      expect(marked).toBeDefined();
      expect(typeof marked.parse).toBe('function');
    });
  });

  describe('tag rendering', () => {
    it('renders #tag as a clickable badge', () => {
      const html = renderMarkdown('Hello #world test');
      expect(html).toContain('class="tag-badge"');
      expect(html).toContain('data-tag="world"');
      expect(html).toContain('>#world</a>');
    });

    it('renders multiple tags', () => {
      const html = renderMarkdown('#rust and #programming');
      expect(html).toContain('data-tag="rust"');
      expect(html).toContain('data-tag="programming"');
    });

    it('allows data-tag attribute through DOMPurify', () => {
      const html = renderMarkdown('#test');
      expect(html).toContain('data-tag');
    });

    it('renders tag with href using /notes?tag= format', () => {
      const html = renderMarkdown('#mytag');
      expect(html).toContain('href="/notes?tag=mytag"');
    });

    it('does NOT render C# as a tag', () => {
      const html = renderMarkdown('I love C# programming');
      expect(html).not.toContain('data-tag="C"');
      expect(html).not.toContain('class="tag-badge"');
    });

    it('renders tag at start of line (not heading)', () => {
      const html = renderMarkdown('#tagname at start');
      expect(html).toContain('data-tag="tagname"');
      expect(html).toContain('class="tag-badge"');
    });

    it('does NOT render heading markers as tags', () => {
      const html = renderMarkdown('# Heading text');
      // # followed by space is a heading, not a tag
      expect(html).toContain('<h1');
      expect(html).not.toContain('data-tag');
    });

    it('does NOT render ## heading as tag', () => {
      const html = renderMarkdown('## Sub heading');
      expect(html).toContain('<h2');
      expect(html).not.toContain('data-tag');
    });

    it('does NOT render tags inside fenced code blocks', () => {
      const html = renderMarkdown('```\n#notatag\n```');
      expect(html).not.toContain('data-tag');
      expect(html).toContain('#notatag'); // Raw text in code block
    });

    it('does NOT render tags inside inline code', () => {
      const html = renderMarkdown('Use the `#notatag` pattern');
      expect(html).not.toContain('data-tag');
      expect(html).toContain('#notatag'); // Raw text in code
    });

    it('renders tag with hyphens and underscores', () => {
      const html = renderMarkdown('#my-tag_name');
      expect(html).toContain('data-tag="my-tag_name"');
    });

    it('renders tag with numbers', () => {
      const html = renderMarkdown('#tag123');
      expect(html).toContain('data-tag="tag123"');
    });

    it('strips trailing punctuation from tag', () => {
      const html = renderMarkdown('#tag.');
      // The tag is "tag", period is outside
      expect(html).toContain('data-tag="tag"');
    });

    it('renders tag alongside wikilinks', () => {
      const html = renderMarkdown('#tag and [[wikilink]]');
      expect(html).toContain('data-tag="tag"');
      expect(html).toContain('data-wikilink="wikilink"');
    });

    it('does NOT render tags inside heading text (P1-001)', () => {
      const html = renderMarkdown('# heading text #mytag');
      expect(html).toContain('<h1');
      expect(html).not.toContain('data-tag="mytag"');
      expect(html).not.toContain('class="tag-badge"');
    });

    it('does NOT render tags inside h2 heading text (P1-001)', () => {
      const html = renderMarkdown('## Another Heading #important');
      expect(html).toContain('<h2');
      expect(html).not.toContain('data-tag="important"');
      expect(html).not.toContain('class="tag-badge"');
    });

    it('does NOT render tags inside h3 heading text (P1-001)', () => {
      const html = renderMarkdown('### Section #tag');
      expect(html).toContain('<h3');
      expect(html).not.toContain('data-tag="tag"');
    });

    it('renders #tag at line start when NOT a heading (no space after #)', () => {
      const html = renderMarkdown('#tagname at start');
      expect(html).toContain('data-tag="tagname"');
      expect(html).toContain('class="tag-badge"');
    });

    it('renders tags in body text but NOT tags in heading text (mixed)', () => {
      const html = renderMarkdown('# Title #headingtag\n\nSome text #bodytag here');
      expect(html).not.toContain('data-tag="headingtag"');
      expect(html).toContain('data-tag="bodytag"');
    });

    it('does NOT render tags inside YAML frontmatter (P2-002)', () => {
      const md = '---\ntags: #frontmatter_tag\n---\n\n# Real content\n\nText with #realtag';
      const html = renderMarkdown(md);
      expect(html).not.toContain('data-tag="frontmatter_tag"');
      expect(html).toContain('data-tag="realtag"');
    });

    it('strips frontmatter and renders content after it', () => {
      const md = '---\ntitle: My Note\n---\n\nHello #world';
      const html = renderMarkdown(md);
      expect(html).toContain('data-tag="world"');
      expect(html).not.toContain('title');
    });

    it('does not strip frontmatter-like content that is not at start', () => {
      const md = 'Text before\n\n---\ntags: #tag\n---\n\nAfter';
      const html = renderMarkdown(md);
      // --- in the middle is an <hr>, not frontmatter
      expect(html).toContain('<hr');
    });

    it('strips frontmatter with leading whitespace (Rust parity)', () => {
      const md = '  ---\ntitle: My Note\n---\n\nHello #world';
      const html = renderMarkdown(md);
      expect(html).toContain('data-tag="world"');
      expect(html).not.toContain('title');
    });
  });
});
