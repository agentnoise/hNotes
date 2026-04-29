/**
 * Markdown rendering utility — configures marked with highlight.js
 * for syntax highlighting and DOMPurify for XSS sanitization.
 *
 * Includes custom [[wikilink]] tokenizer for rendering wikilinks
 * as clickable links styled differently from regular links.
 *
 * Tags are frontmatter-only: `tags: [a, b, c]` in YAML frontmatter.
 * Inline `#tag` syntax is NOT recognized (renders as plain text).
 * The tag badge rendering extension was removed in the frontmatter-only
 * tag overhaul (Goal 9b).
 */

import { Marked } from 'marked';
import type { TokenizerAndRendererExtension } from 'marked';
import hljs from 'highlight.js';
import DOMPurify from 'dompurify';
import { encodeWikilinkPath } from './wikilinkMark';
import { stripFrontmatter } from './frontmatter';

/**
 * Custom Marked extension for [[wikilink]] syntax.
 * Renders wikilinks as <a> elements with class="wikilink"
 * and data-wikilink attribute for click handling.
 */
const wikilinkExtension = {
  name: 'wikilink',
  level: 'inline' as const,
  start(src: string): number {
    let index = 0;
    while ((index = src.indexOf('[[', index)) !== -1) {
      // Check if this [[ is part of a complete [[...]] wikilink
      const closeIndex = src.indexOf(']]', index + 2);
      if (closeIndex === -1) {
        // No closing ]] found after this [[, so this is an incomplete wikilink trigger
        return index;
      }
      // Check if there's another [[ between this [[ and the ]]
      const nextOpenIndex = src.indexOf('[[', index + 2);
      if (nextOpenIndex !== -1 && nextOpenIndex < closeIndex) {
        // Nested [[ found before ]], this is not a complete wikilink
        return index;
      }
      // This [[...]] is complete, skip past it
      index = closeIndex + 2;
    }
    return -1;
  },
  tokenizer(src: string) {
    const match = src.match(/^\[\[([^\]]*?)\]\]/);
    if (match) {
      return {
        type: 'wikilink',
        raw: match[0],
        text: match[1],
        target: match[1],
      };
    }
    return false;
  },
  renderer(token: { target: string }): string {
    const encoded = encodeWikilinkPath(token.target);
    return `<a class="wikilink" href="/notes/${encoded}" data-wikilink="${token.target}">${token.target}</a>`;
  },
} as TokenizerAndRendererExtension;

/**
 * Custom Marked instance with highlight.js configured for code blocks,
 * wikilink extension for [[wikilink]] syntax.
 * Tags are frontmatter-only; inline #tag rendering has been removed.
 * Uses a Marked class instance to avoid polluting global state.
 */
const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    code({ text, lang }: { text: string; lang?: string }): string {
      const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
      const highlighted = hljs.highlight(text, { language }).value;
      return `<pre><code class="hljs language-${language}">${highlighted}</code></pre>`;
    },
  },
});
// Register the wikilink extension
marked.use({ extensions: [wikilinkExtension] });

/**
 * Render markdown to sanitized HTML.
 * Wikilinks are rendered as <a class="wikilink" data-wikilink="target">
 * Both are allowed through DOMPurify.
 *
 * @param markdown - Raw markdown string
 * @returns Sanitized HTML string safe for {@html}
 */
export function renderMarkdown(markdown: string): string {
  const { body: content } = stripFrontmatter(markdown);
  const rawHtml = marked.parse(content) as string;
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    // Allow hljs class names on code blocks, wikilink class,
    // and data-wikilink attribute
    ALLOWED_ATTR: ['class', 'data-wikilink', 'href', 'target', 'rel'],
    // Allow all tags that marked might produce plus the wikilink-specific attributes
    ADD_ATTR: ['data-wikilink'],
  });
}

/**
 * Get the Marked instance (for testing / advanced configuration).
 * Not intended for direct use in components.
 */
export function getMarkedInstance(): Marked {
  return marked;
}
