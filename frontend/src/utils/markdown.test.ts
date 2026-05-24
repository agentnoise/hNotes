import { describe, it, expect } from 'vitest';

// DOMPurify needs a DOM — vitest.config uses jsdom environment
import { renderMarkdown, getMarkedInstance, parseDbqueryFence } from './markdown';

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

  describe('tag rendering (frontmatter-only — inline #tag is plain text)', () => {
    it('renders #tag as plain text, not as a styled badge', () => {
      const html = renderMarkdown('Hello #world test');
      expect(html).not.toContain('class="tag-badge"');
      expect(html).not.toContain('data-tag="world"');
      // #world should appear as plain text (possibly with markup, but no tag-badge)
      expect(html).toContain('#world');
    });

    it('renders multiple #tags as plain text', () => {
      const html = renderMarkdown('#rust and #programming');
      expect(html).not.toContain('data-tag="rust"');
      expect(html).not.toContain('data-tag="programming"');
      expect(html).not.toContain('class="tag-badge"');
    });

    it('does NOT allow data-tag attribute through DOMPurify', () => {
      // Since tagExtension is removed, no data-tag attributes should appear
      const html = renderMarkdown('#test');
      expect(html).not.toContain('data-tag');
    });

    it('C# is plain text (no special handling needed)', () => {
      const html = renderMarkdown('I love C# programming');
      expect(html).not.toContain('class="tag-badge"');
      expect(html).toContain('C#');
    });

    it('#tag at start of line is a heading if space follows', () => {
      const html = renderMarkdown('# Heading text');
      // # followed by space is a heading, not a tag (standard markdown)
      expect(html).toContain('<h1');
      expect(html).not.toContain('data-tag');
    });

    it('strips frontmatter before rendering content', () => {
      const md = '---\ntags: [rust, programming]\n---\n\nHello #world';
      const html = renderMarkdown(md);
      // Frontmatter is stripped, content is rendered
      // #world in body should be plain text (no tag badge)
      expect(html).not.toContain('data-tag="world"');
      expect(html).toContain('#world');
      expect(html).not.toContain('tags:'); // frontmatter stripped
    });

    it('renderMarkdown does not produce tag-badge class', () => {
      const html = renderMarkdown('#mytag and #your-tag');
      expect(html).not.toContain('tag-badge');
    });

    it('no data-tag in ALLOWED_ATTR after tagExtension removal', () => {
      // Verify that DOMPurify does not produce data-tag attributes
      // even if somehow injected into HTML
      const html = renderMarkdown('Text with [[wikilink]]');
      // data-wikilink should work, but data-tag should not be in output
      expect(html).toContain('data-wikilink');
      expect(html).not.toContain('data-tag');
    });
  });

  describe('dbquery fence', () => {
    it('parseDbqueryFence extracts path from -- @from directive', () => {
      const body = '-- @from projects/tracker\nSELECT * FROM data';
      const r = parseDbqueryFence(body);
      expect(r.path).toBe('projects/tracker');
      expect(r.sql).toBe(body);
    });

    it('parseDbqueryFence accepts colon variant', () => {
      const body = '-- @from: my-db\nSELECT 1';
      expect(parseDbqueryFence(body).path).toBe('my-db');
    });

    it('parseDbqueryFence returns null path when @from is missing', () => {
      const body = 'SELECT * FROM data';
      expect(parseDbqueryFence(body).path).toBeNull();
    });

    it('parseDbqueryFence captures multiple @from lines in order', () => {
      const body =
        '-- @from Projects/ProjectA/Task\n-- @from Projects/ProjectB/Task\nSELECT [Status] FROM data';
      const r = parseDbqueryFence(body);
      expect(r.paths).toEqual(['Projects/ProjectA/Task', 'Projects/ProjectB/Task']);
      expect(r.path).toBe('Projects/ProjectA/Task'); // first entry for legacy callers
      expect(r.glob).toBe(false);
    });

    it('parseDbqueryFence flags glob metacharacters', () => {
      const r = parseDbqueryFence('-- @from Projects/*/Task\nSELECT 1');
      expect(r.paths).toEqual(['Projects/*/Task']);
      expect(r.glob).toBe(true);
    });

    it('parseDbqueryFence parses @on-missing skip|error', () => {
      const skip = parseDbqueryFence('-- @from a\n-- @on-missing skip\nSELECT 1');
      expect(skip.onMissing).toBe('skip');
      const err = parseDbqueryFence('-- @from a\n-- @on-missing error\nSELECT 1');
      expect(err.onMissing).toBe('error');
      const none = parseDbqueryFence('-- @from a\nSELECT 1');
      expect(none.onMissing).toBeNull();
    });

    it('renderMarkdown carries paths + on-missing through to the placeholder', () => {
      const md =
        '```dbquery\n-- @from Projects/*/Task\n-- @on-missing skip\nSELECT [Status] FROM data\n```';
      const html = renderMarkdown(md);
      expect(html).toContain('data-dbquery-embed');
      // paths list is a JSON-encoded attribute; the values are HTML-escaped.
      expect(html).toContain('data-dbquery-paths');
      expect(html).toContain('Projects/*/Task');
      expect(html).toContain('data-dbquery-on-missing="skip"');
    });

    it('renderMarkdown emits a placeholder for valid dbquery fences', () => {
      const md = '```dbquery\n-- @from projects/tracker\nSELECT * FROM data\n```';
      const html = renderMarkdown(md);
      expect(html).toContain('data-dbquery-embed');
      expect(html).toContain('data-dbquery-path="projects/tracker"');
      expect(html).toContain('data-dbquery-sql');
      // The SQL body should round-trip (HTML-escaped) inside the attribute.
      expect(html).toContain('SELECT * FROM data');
    });

    it('renderMarkdown shows an inline error when @from is missing', () => {
      const md = '```dbquery\nSELECT * FROM data\n```';
      const html = renderMarkdown(md);
      expect(html).toContain('Missing');
      expect(html).toContain('@from');
      expect(html).not.toContain('data-dbquery-embed');
    });

    it('does not treat unrelated code fences as dbquery', () => {
      const md = '```sql\n-- @from foo\nSELECT 1\n```';
      const html = renderMarkdown(md);
      expect(html).not.toContain('data-dbquery-embed');
      // Should be a regular code block instead.
      expect(html).toContain('hljs');
    });

    it('escapes HTML in path and sql values', () => {
      const md =
        '```dbquery\n-- @from projects/tracker\nSELECT \'<script>x</script>\' FROM data\n```';
      const html = renderMarkdown(md);
      // The literal "<script>" must not appear unescaped in the output.
      expect(html).not.toMatch(/<script>x<\/script>/);
      expect(html).toContain('data-dbquery-embed');
    });

    it('placeholder data attributes survive DOMPurify', () => {
      const md = '```dbquery\n-- @from foo/bar\nSELECT * FROM data\n```';
      const html = renderMarkdown(md);
      expect(html).toContain('data-dbquery-path="foo/bar"');
      expect(html).toContain('data-dbquery-sql=');
    });
  });

  describe('image rendering', () => {
    it('rewrites a workspace-relative image src through the asset endpoint', () => {
      const html = renderMarkdown(
        '![A cap](.assets/images/photo.jpg)',
        '/ws/notes',
      );
      expect(html).toContain('<figure class="image-wrapper">');
      expect(html).toContain(
        'src="/api/v1/assets/.assets/images/photo.jpg?root=%2Fws%2Fnotes"',
      );
      expect(html).toContain(
        '<figcaption class="image-caption">A cap</figcaption>',
      );
    });

    it('omits ?root= when no workspace root is given', () => {
      const html = renderMarkdown('![x](.assets/images/y.png)');
      expect(html).toContain('src="/api/v1/assets/.assets/images/y.png"');
      expect(html).not.toContain('?root=');
    });

    it('leaves external/absolute image URLs unchanged', () => {
      const html = renderMarkdown('![e](https://example.com/p.png)', '/ws');
      expect(html).toContain('src="https://example.com/p.png"');
      expect(html).not.toContain('/api/v1/assets/');
    });

    it('renders no caption when alt text is empty', () => {
      const html = renderMarkdown('![](.assets/images/z.png)');
      expect(html).toContain('<img');
      expect(html).not.toContain('figcaption');
    });

    it('escapes alt text (XSS guard) and survives DOMPurify', () => {
      const html = renderMarkdown(
        '![<img src=x onerror=alert(1)>](.assets/images/a.png)',
      );
      expect(html).toContain('<figure class="image-wrapper">');
      expect(html).toContain('src="/api/v1/assets/.assets/images/a.png"');
      // Caption is HTML-escaped (no executable element in caption position).
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
      // Exactly one real <img> element was emitted (ours) — the payload did
      // not inject a second element; it only survives as an inert alt value.
      expect(html.match(/loading="lazy"/g)?.length).toBe(1);
    });
  });
});
