/**
 * Reads a page as Markdown. Runs in the page (injected by `capture.ts`), so
 * it's built apart from the rest, as one plain script: `vite.extract.config.ts`.
 */

import { Readability, isProbablyReaderable } from "@mozilla/readability";
import TurndownService from "turndown";
import type { ClipMode, PageContent } from "./types";

/** Never part of what one reads. */
const NOISE =
  "script, style, noscript, template, svg, canvas, iframe, object, embed, button, input, select, textarea, dialog";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  emDelimiter: "*",
});

turndown.addRule("strikethrough", {
  filter: ["del", "s"],
  replacement: (text) => (text.trim() ? `~~${text}~~` : text),
});

/** A table of data, not one that only lays out the page. */
function isDataTable(table: HTMLTableElement): boolean {
  return (
    !table.querySelector("table, pre, ul, ol") &&
    !table.parentElement?.closest("table") &&
    table.rows.length > 1 &&
    [...table.rows].some((r) => r.cells.length > 1)
  );
}

turndown.addRule("table", {
  filter: (node) => node.nodeName === "TABLE" && isDataTable(node as HTMLTableElement),
  replacement: (_text, node) => {
    const table = node as HTMLTableElement;
    const rows = [...table.rows].map((row) =>
      [...row.cells].flatMap((cell) => [
        turndown.turndown(cell.innerHTML).replace(/\s*\n\s*/g, " ").replace(/\\?\|/g, "\\|").trim(),
        ...Array<string>(Math.max(0, Math.min(cell.colSpan, 50) - 1)).fill(""),
      ]),
    );
    const width = Math.max(...rows.map((r) => r.length));
    const line = (cells: string[]) =>
      `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
    const caption = table.caption?.textContent?.trim();
    return [
      "\n",
      ...(caption ? [caption, ""] : []),
      line(rows[0]),
      line(Array<string>(width).fill("---")),
      ...rows.slice(1).map(line),
      "\n",
    ].join("\n");
  },
});

/** Take out what isn't text, and make links and images point at the site. */
function clean(root: ParentNode): void {
  root.querySelectorAll(NOISE).forEach((el) => el.remove());
  for (const [selector, attribute] of [["a[href]", "href"], ["img[src]", "src"]]) {
    root.querySelectorAll(selector).forEach((el) => {
      const value = el.getAttribute(attribute) ?? "";
      let url: URL | null = null;
      try {
        url = new URL(value, document.baseURI);
      } catch {
        // Not an address.
      }
      if (url && /^(https?|mailto|tel):$/.test(url.protocol)) {
        el.setAttribute(attribute, url.href);
      } else if (attribute === "src") {
        el.remove(); // an image stored in the page itself
      } else {
        el.removeAttribute(attribute);
      }
    });
  }
}

function toMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  clean(doc);
  return turndown.turndown(doc.body).trim();
}

function pageMarkdown(): string {
  // What the page hides stays out. The copy has no layout to ask, so go
  // through the page and its copy side by side.
  const copy = document.body.cloneNode(true) as HTMLElement;
  const copies = [...copy.querySelectorAll("*")];
  [...document.body.querySelectorAll("*")].forEach((el, i) => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") copies[i]?.remove();
  });
  return toMarkdown(copy.innerHTML);
}

/** The main text, or null when the page doesn't seem to have one. */
function articleMarkdown(): string | null {
  if (!isProbablyReaderable(document)) return null;
  const article = new Readability(document.cloneNode(true) as Document).parse();
  return article?.content ? toMarkdown(article.content) || null : null;
}

function selectionMarkdown(): string {
  const selection = window.getSelection();
  const holder = document.createElement("div");
  for (let i = 0; i < (selection?.rangeCount ?? 0); i++) {
    holder.append(selection!.getRangeAt(i).cloneContents());
  }
  return toMarkdown(holder.innerHTML) || selection?.toString().trim() || "";
}

function extract(mode: ClipMode): PageContent {
  const title = document.title.trim() || "Untitled";
  if (mode === "selection") {
    return { title, markdown: selectionMarkdown(), selection: null };
  }
  return {
    title,
    markdown: (mode === "article" && articleMarkdown()) || pageMarkdown(),
    selection: window.getSelection()?.toString().trim() || null,
  };
}

declare global {
  // eslint-disable-next-line no-var
  var hnotesExtract: ((mode: ClipMode) => PageContent) | undefined;
}
globalThis.hnotesExtract = extract;
