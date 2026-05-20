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
import { getAssetUrl } from './assetUrls';
import { parseDatavizFence } from './datavizConfig';

/** Workspace root for the current renderMarkdown() call, read by the
 *  image renderer to resolve workspace-relative asset paths. Set
 *  synchronously before marked.parse(); safe because rendering is sync. */
let renderRoot: string | undefined;

/** True for hrefs that are already absolute/external and must not be
 *  rewritten through the asset endpoint. */
function isExternalOrAbsolute(href: string): boolean {
  return /^(?:https?:|data:|blob:|mailto:|tel:|\/|#)/i.test(href.trim());
}

/** HTML-escape a string for safe inclusion in attribute values / text nodes. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Pull the database path out of a `dbquery` body. The user marks the target
 * with a leading SQL comment of the form `-- @from <path>` (or `-- @from: <path>`).
 * Returns `{path, sql}` where `sql` retains the directive line (SQLite ignores
 * SQL comments, so leaving it in keeps the round-trip transparent).
 *
 * If no `@from` directive is found, `path` is null and the embed will render
 * an error explaining the missing directive.
 */
export function parseDbqueryFence(body: string): { path: string | null; sql: string } {
  const match = body.match(/^[\t ]*--[\t ]*@from\b\s*:?\s*(\S+)/m);
  return {
    path: match ? match[1] : null,
    sql: body,
  };
}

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
      // The fence info string can be `dbquery` (or `dbquery <anything>`).
      // Anything beyond the language is currently ignored — `path=` is
      // expressed via a `-- @from <path>` directive inside the body so the
      // SQL stays valid SQLite.
      const langKey = (lang ?? '').trim().split(/\s+/)[0].toLowerCase();
      if (langKey === 'dbquery') {
        const { path, sql } = parseDbqueryFence(text);
        if (!path) {
          return (
            `<div class="dbquery-embed dbquery-embed--placeholder dbquery-embed--invalid">` +
            `Missing <code>-- @from &lt;path&gt;</code> directive in dbquery block.` +
            `</div>`
          );
        }
        return (
          `<div class="dbquery-embed-placeholder" ` +
          `data-dbquery-embed="" ` +
          `data-dbquery-path="${escapeHtml(path)}" ` +
          `data-dbquery-sql="${escapeHtml(sql)}"></div>`
        );
      }
      if (langKey === 'dataviz') {
        const { path, config, error } = parseDatavizFence(text);
        if (!path || !config) {
          return (
            `<div class="dataviz-embed dataviz-embed--placeholder dataviz-embed--invalid">` +
            `${escapeHtml(error ?? 'Unknown dataviz error')}` +
            `</div>`
          );
        }
        return (
          `<div class="dataviz-embed-placeholder" ` +
          `data-dataviz-embed="" ` +
          `data-dataviz-path="${escapeHtml(path)}" ` +
          `data-dataviz-config="${escapeHtml(JSON.stringify(config))}"></div>`
        );
      }

      const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
      const highlighted = hljs.highlight(text, { language }).value;
      return `<pre><code class="hljs language-${language}">${highlighted}</code></pre>`;
    },
    image({
      href,
      title,
      text,
    }: {
      href: string;
      title?: string | null;
      text: string;
    }): string {
      const raw = (href ?? '').trim();
      if (!raw) return escapeHtml(text ?? '');
      // Workspace-relative paths (e.g. .assets/images/x.jpg) go through the
      // asset endpoint; external/absolute URLs pass through unchanged.
      const src = isExternalOrAbsolute(raw)
        ? raw
        : getAssetUrl(raw, renderRoot);
      const alt = escapeHtml(text ?? '');
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      // alt doubles as the visible caption (matches the editor node view).
      const caption = text
        ? `<figcaption class="image-caption">${alt}</figcaption>`
        : '';
      return (
        `<figure class="image-wrapper">` +
        `<img src="${escapeHtml(src)}" alt="${alt}"${titleAttr} loading="lazy" />` +
        `${caption}</figure>`
      );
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
export function renderMarkdown(markdown: string, root?: string): string {
  const { body: content } = stripFrontmatter(markdown);
  renderRoot = root;
  const rawHtml = marked.parse(content) as string;
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    // Allow hljs class names on code blocks, wikilink class + attribute,
    // and the dbquery-embed/dataviz-embed placeholder data-attrs.
    ALLOWED_ATTR: [
      'class',
      'data-wikilink',
      'data-dbquery-embed',
      'data-dbquery-path',
      'data-dbquery-sql',
      'data-dataviz-embed',
      'data-dataviz-path',
      'data-dataviz-config',
      'href',
      'target',
      'rel',
      'src',
      'alt',
      'title',
      'loading',
    ],
    ADD_ATTR: ['data-wikilink', 'data-dbquery-embed', 'data-dbquery-path', 'data-dbquery-sql', 'data-dataviz-embed', 'data-dataviz-path', 'data-dataviz-config'],
  });
}

/**
 * Get the Marked instance (for testing / advanced configuration).
 * Not intended for direct use in components.
 */
export function getMarkedInstance(): Marked {
  return marked;
}
