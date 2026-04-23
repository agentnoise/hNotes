/**
 * Markdown rendering utility — configures marked with highlight.js
 * for syntax highlighting and DOMPurify for XSS sanitization.
 *
 * Includes custom [[wikilink]] tokenizer for rendering wikilinks
 * as clickable links styled differently from regular links.
 *
 * Includes custom #tag tokenizer for rendering tags
 * as clickable badges styled with tag-badge class.
 */

import { Marked } from 'marked';
import type { TokenizerAndRendererExtension } from 'marked';
import hljs from 'highlight.js';
import DOMPurify from 'dompurify';
import { encodeWikilinkPath } from './wikilinkMark';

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
 * Custom Marked extension for #tag syntax.
 * Renders tags as <a> elements with class="tag-badge"
 * and data-tag attribute for click handling.
 *
 * Tag rules (matching backend):
 * - # followed by [a-zA-Z0-9_-]+
 * - NOT preceded by a word character (so C# isn't a tag)
 * - # with space after is a heading, NOT a tag
 * - Tags inside code blocks are excluded (Marked handles this)
 */
const tagExtension = {
  name: 'tag',
  level: 'inline' as const,
  start(src: string): number {
    // Look for #tag pattern: # not preceded by word char, followed by tag chars
    const match = src.match(/(?<!\w)#[a-zA-Z0-9_-]+/);
    return match ? match.index as number : -1;
  },
  tokenizer(src: string) {
    // Match #tag at the start of the remaining source
    // Pattern: optional non-word char before #, then # + tag name chars
    // The lookbehind ensures we don't match C# style patterns
    const match = src.match(/^(?<![\w])#([a-zA-Z0-9_-]+)/);
    if (match) {
      const tagName = match[1];
      // Exclude heading markers: # followed by space (markdown headings)
      // At the tokenizer level, headings should already be processed by block-level
      // rules, but we need to handle edge cases where #tag appears at line start
      // A heading is "# " with space, so #tag (no space) is a tag even at line start
      return {
        type: 'tag',
        raw: match[0],
        tag: tagName,
      };
    }
    return false;
  },
  renderer(token: { tag: string }): string {
    const encoded = encodeURIComponent(token.tag);
    return `<a class="tag-badge" href="/notes?tag=${encoded}" data-tag="${token.tag}">#${token.tag}</a>`;
  },
} as TokenizerAndRendererExtension;

/**
 * Custom Marked instance with highlight.js configured for code blocks,
 * wikilink extension for [[wikilink]] syntax,
 * and tag extension for #tag syntax.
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
// Register the wikilink and tag extensions
marked.use({ extensions: [wikilinkExtension, tagExtension] });

// Remove tag tokens from heading content to match backend extraction rules.
// The backend extractor skips entire heading lines, so tags inside headings
// should NOT be rendered as clickable badges on the frontend either.
marked.use({
  walkTokens(token) {
    if (token.type === 'heading' && token.tokens) {
      token.tokens = token.tokens.filter((t) => t.type !== 'tag');
    }
  },
});

/**
 * Render markdown to sanitized HTML.
 * Wikilinks are rendered as <a class="wikilink" data-wikilink="target">
 * Tags are rendered as <a class="tag-badge" data-tag="tagname">
 * Both are allowed through DOMPurify.
 *
 * @param markdown - Raw markdown string
 * @returns Sanitized HTML string safe for {@html}
 */
export function renderMarkdown(markdown: string): string {
  let content = markdown;
  // Strip YAML frontmatter (matching backend exclusion)
  // The backend extractor excludes tags inside frontmatter blocks,
  // so the frontend must also strip frontmatter before rendering
  if (content.startsWith('---')) {
    const endIndex = content.indexOf('---', 3);
    if (endIndex !== -1) {
      content = content.substring(endIndex + 3);
    }
  }
  const rawHtml = marked.parse(content) as string;
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    // Allow hljs class names on code blocks, wikilink class, tag-badge class,
    // and data-wikilink/data-tag attributes
    ALLOWED_ATTR: ['class', 'data-wikilink', 'data-tag', 'href', 'target', 'rel'],
    // Allow all tags that marked might produce plus the wikilink/tag-specific attributes
    ADD_ATTR: ['data-wikilink', 'data-tag'],
  });
}

/**
 * Get the Marked instance (for testing / advanced configuration).
 * Not intended for direct use in components.
 */
export function getMarkedInstance(): Marked {
  return marked;
}
