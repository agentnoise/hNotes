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

/** Parsed shape of a `dbquery` fence body. */
export interface DbqueryFence {
  /** First `@from` entry (literal path or glob). Null when no `@from` was found.
   *  Kept for backward compatibility with single-source call sites. */
  path: string | null;
  /** Every `@from` entry the user wrote, in order. Multi-source when len > 1,
   *  or when the single entry contains a glob metacharacter. */
  paths: string[];
  /** True when at least one `@from` entry is a glob (contains `*`, `?`, `{`, or `[`).
   *  The caller uses this to decide whether to take the multi-source server
   *  path even for a single `@from` line. */
  glob: boolean;
  /** `@on-missing skip|error` directive (skip is the default; null means
   *  "not specified" so the server applies its default). */
  onMissing: 'skip' | 'error' | null;
  /** The SQL body, untouched (directives are SQL comments, so they ride along). */
  sql: string;
}

/**
 * Pull `@from` paths and the `@on-missing` policy out of a `dbquery` body.
 *
 * Supported directives (all are leading SQL comments — `--`):
 * * `-- @from <path>` (repeatable; each line is one source) — literal path or
 *   glob — single-segment star, recursive double-star, and brace alternation.
 * * `-- @on-missing skip` (default) or `-- @on-missing error` — controls what
 *   happens when a source DB doesn't have a `[Name]` column referenced by the
 *   SQL. Only meaningful in multi-source mode.
 *
 * Returns every parsed `@from` entry in order. `path` is the first entry, kept
 * for backwards compatibility with callers that still only handle one source.
 * `glob` is true when any entry has a glob metacharacter (`*`, `?`, `{`, `[`).
 */
export function parseDbqueryFence(body: string): DbqueryFence {
  const fromRe = /^[\t ]*--[\t ]*@from\b\s*:?\s*(\S+)/gm;
  const paths: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = fromRe.exec(body)) !== null) {
    paths.push(m[1]);
  }
  const glob = paths.some((p) => /[*?{[]/.test(p));

  const onMissingMatch = body.match(/^[\t ]*--[\t ]*@on-missing\b\s*:?\s*(skip|error)\b/im);
  const onMissing: 'skip' | 'error' | null = onMissingMatch
    ? (onMissingMatch[1].toLowerCase() as 'skip' | 'error')
    : null;

  return {
    path: paths[0] ?? null,
    paths,
    glob,
    onMissing,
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
      const content = match[1];
      // Obsidian-style alias: `[[target|Display]]`. Resolve/link on the target
      // (before the pipe); show the display label (after it). No pipe → both
      // are the same.
      const pipe = content.indexOf('|');
      const target = pipe >= 0 ? content.slice(0, pipe) : content;
      const display = pipe >= 0 ? content.slice(pipe + 1) : content;
      return {
        type: 'wikilink',
        raw: match[0],
        text: display || target,
        target,
      };
    }
    return false;
  },
  renderer(token: { target: string; text: string }): string {
    const encoded = encodeWikilinkPath(token.target);
    const label = token.text || token.target;
    return `<a class="wikilink" href="/notes/${encoded}" data-wikilink="${token.target}">${label}</a>`;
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
        const { path, paths, onMissing, sql } = parseDbqueryFence(text);
        if (!path) {
          return (
            `<div class="dbquery-embed dbquery-embed--placeholder dbquery-embed--invalid">` +
            `Missing <code>-- @from &lt;path&gt;</code> directive in dbquery block.` +
            `</div>`
          );
        }
        // Carry every `@from` entry through to the hydrated embed via a JSON
        // attribute; single-source notes (`paths.length === 1`) keep the
        // existing behavior, multi-source notes get routed through the
        // multi-DB path on the server.
        const pathsAttr = escapeHtml(JSON.stringify(paths));
        const onMissingAttr = onMissing ? ` data-dbquery-on-missing="${escapeHtml(onMissing)}"` : '';
        return (
          `<div class="dbquery-embed-placeholder" ` +
          `data-dbquery-embed="" ` +
          `data-dbquery-path="${escapeHtml(path)}" ` +
          `data-dbquery-paths="${pathsAttr}" ` +
          `data-dbquery-sql="${escapeHtml(sql)}"${onMissingAttr}></div>`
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
      'data-dbquery-paths',
      'data-dbquery-sql',
      'data-dbquery-on-missing',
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
    ADD_ATTR: ['data-wikilink', 'data-dbquery-embed', 'data-dbquery-path', 'data-dbquery-paths', 'data-dbquery-sql', 'data-dbquery-on-missing', 'data-dataviz-embed', 'data-dataviz-path', 'data-dataviz-config'],
  });
}

/**
 * Get the Marked instance (for testing / advanced configuration).
 * Not intended for direct use in components.
 */
export function getMarkedInstance(): Marked {
  return marked;
}
