/**
 * Page content conversion utilities.
 *
 * NOTE: In Phase 1, these utilities are *not* used directly by popup.ts
 * because the chrome.scripting sandbox can't ship Readability + Turndown
 * libraries into the page context (those libs need DOM access that the
 * page already has, but they also need to be physically present in the
 * script bundle). Instead, popup.ts runs a small inline `func` that
 * extracts `document.body.innerText` and treats that as the body.
 *
 * These full-fidelity converters are kept here for two reasons:
 *   1. They define the canonical target output for testing.
 *   2. Phase 3 enhancement: ship Readability + Turndown via a content
 *      script (`chrome.scripting.executeScript({ files: [...] })`) and
 *      call `convertArticle`/`convertSelection`/`convertPage` from the
 *      content script's entry point. The code stays the same; only the
 *      invocation pattern changes.
 */

import { Readability, isProbablyReaderable } from "@mozilla/readability";
import TurndownService from "turndown";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  emDelimiter: "*",
});

export interface ConvertedArticle {
  title: string;
  byline: string | null;
  siteName: string | null;
  markdown: string;
}

/**
 * Extract a clean, Readability-cleaned Markdown version of the article
 * in the current document. Falls back to the entire body innerText if
 * Readability deems the page unreadable.
 */
export function convertArticle(doc: Document): ConvertedArticle {
  const cloned = doc.cloneNode(true) as Document;
  const title = cloned.title || "Untitled";

  if (isProbablyReaderable(cloned)) {
    const reader = new Readability(cloned);
    const article = reader.parse();
    if (article) {
      return {
        title: article.title || title,
        byline: article.byline ?? null,
        siteName: article.siteName ?? null,
        markdown: turndown.turndown(article.content ?? ""),
      };
    }
  }

  return {
    title,
    byline: null,
    siteName: null,
    markdown: turndown.turndown(cloned.body?.innerHTML ?? ""),
  };
}

/**
 * Convert only the user's selected text to Markdown. The selection is
 * serialized as a blockquote (e.g. `> the chosen phrase`) by the
 * plugin, but the input here is plain Markdown.
 *
 * `selectedHtml` is the raw HTML representation of the selection;
 * `selectedText` is the plaintext fallback for sites where `range`
 * extraction produces empty strings.
 */
export function convertSelection(
  selectedHtml: string,
  selectedText: string,
): string {
  const html = selectedHtml.trim() || selectedText.trim();
  if (!html) return "";
  return turndown.turndown(html);
}

/**
 * Convert the entire document body to Markdown without Readability
 * filtering. Useful for sites where Readability produces a poor result
 * (e.g. login-walled dashboards).
 */
export function convertPage(doc: Document): string {
  return turndown.turndown(doc.body?.innerHTML ?? "");
}
