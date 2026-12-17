/**
 * Callout / summary blocks — Obsidian-compatible syntax, so the file stays
 * plain markdown (any other viewer shows a blockquote):
 *
 *     > [!summary] Optional title
 *     > Body text, any blocks.
 *
 * `[!type]` may carry a fold marker (`[!note]-` / `[!note]+`); it and the
 * type's spelling are kept as written so a round trip never changes the file.
 *
 * Parsing: a markdown-it core rule (before `inline`) recognises a blockquote
 * whose first line is the marker, strips that line, and tags the blockquote's
 * open/close tokens; the renderer turns tagged ones into
 * `<div data-callout …>`, which `parseHTML` reads. Serializing writes the
 * marker line, then the content, all prefixed with `> `.
 */
import { Node, mergeAttributes } from '@tiptap/core';
import { SvelteNodeViewRenderer } from 'svelte-tiptap';
import CalloutNodeView from '@components/CalloutNodeView.svelte';

/** Types offered in the picker. Any other `[!type]` is kept and shown as a note. */
export const CALLOUT_TYPES = ['note', 'summary', 'info', 'tip', 'warning', 'danger', 'question', 'quote'] as const;
export type CalloutType = (typeof CALLOUT_TYPES)[number];

/** Obsidian aliases → the style they share. */
const ALIASES: Record<string, CalloutType> = {
  abstract: 'summary',
  tldr: 'summary',
  todo: 'info',
  hint: 'tip',
  important: 'tip',
  success: 'tip',
  check: 'tip',
  done: 'tip',
  caution: 'warning',
  attention: 'warning',
  error: 'danger',
  failure: 'danger',
  fail: 'danger',
  missing: 'danger',
  bug: 'danger',
  help: 'question',
  faq: 'question',
  cite: 'quote',
  example: 'note',
};

/** The visual style for a (possibly aliased or unknown) type. */
export function calloutStyle(type: string): CalloutType {
  const t = type.toLowerCase();
  if ((CALLOUT_TYPES as readonly string[]).includes(t)) return t as CalloutType;
  return ALIASES[t] ?? 'note';
}

/** Label shown when a callout has no title: the type, capitalised. */
export function calloutDefaultTitle(type: string): string {
  return type ? type.charAt(0).toUpperCase() + type.slice(1).toLowerCase() : 'Note';
}

const MARKER = /^\[!([A-Za-z][\w-]*)\]([+-]?)(?:[ \t]+(.*))?$/;

export interface CalloutMarker {
  type: string;
  fold: string;
  title: string;
}

/** Parse a callout's first line (`[!type]± title`), or null if it isn't one. */
export function parseCalloutMarker(line: string): CalloutMarker | null {
  const m = MARKER.exec(line.trimEnd());
  if (!m) return null;
  return { type: m[1], fold: m[2], title: (m[3] ?? '').trim() };
}

/** The first line of a callout in markdown (without the `> ` prefix). */
export function formatCalloutMarker({ type, fold, title }: CalloutMarker): string {
  return `[!${type}]${fold}${title ? ` ${title}` : ''}`;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* eslint-disable @typescript-eslint/no-explicit-any -- markdown-it tokens are untyped here */

/** markdown-it core rule: turn `> [!type] …` blockquotes into callouts. */
export function calloutCoreRule(state: any): void {
  const tokens: any[] = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    const open = tokens[i];
    if (open.type !== 'blockquote_open') continue;
    const pOpen = tokens[i + 1];
    const inline = tokens[i + 2];
    if (pOpen?.type !== 'paragraph_open' || inline?.type !== 'inline') continue;
    const content: string = inline.content;
    const nl = content.indexOf('\n');
    const marker = parseCalloutMarker(nl === -1 ? content : content.slice(0, nl));
    if (!marker) continue;

    // Matching close token at the same nesting level.
    let depth = 0;
    let closeIdx = -1;
    for (let j = i; j < tokens.length; j++) {
      if (tokens[j].type === 'blockquote_open') depth++;
      else if (tokens[j].type === 'blockquote_close' && --depth === 0) {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx === -1) continue;

    open.meta = { ...(open.meta ?? {}), callout: marker };
    tokens[closeIdx].meta = { ...(tokens[closeIdx].meta ?? {}), callout: marker };

    const rest = nl === -1 ? '' : content.slice(nl + 1);
    if (rest.trim() === '') {
      // The marker line was the whole first paragraph: drop it.
      tokens.splice(i + 1, 3);
    } else {
      inline.content = rest;
    }
  }
}

export function installCalloutMarkdownIt(md: any): void {
  md.core.ruler.before('inline', 'callout', calloutCoreRule);
  const defaultOpen =
    md.renderer.rules.blockquote_open ??
    ((tokens: any[], idx: number, options: any, _env: any, self: any) => self.renderToken(tokens, idx, options));
  const defaultClose =
    md.renderer.rules.blockquote_close ??
    ((tokens: any[], idx: number, options: any, _env: any, self: any) => self.renderToken(tokens, idx, options));
  md.renderer.rules.blockquote_open = (tokens: any[], idx: number, options: any, env: any, self: any) => {
    const c: CalloutMarker | undefined = tokens[idx].meta?.callout;
    if (!c) return defaultOpen(tokens, idx, options, env, self);
    return `<div data-callout="${escapeAttr(c.type)}" data-callout-fold="${escapeAttr(c.fold)}" data-callout-title="${escapeAttr(c.title)}">\n`;
  };
  md.renderer.rules.blockquote_close = (tokens: any[], idx: number, options: any, env: any, self: any) => {
    if (!tokens[idx].meta?.callout) return defaultClose(tokens, idx, options, env, self);
    return '</div>\n';
  };
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      /** Wrap the selected blocks in a callout of `type`. */
      setCallout: (type?: string, title?: string) => ReturnType;
      /** Replace the callout around the selection with its content. */
      unsetCallout: () => ReturnType;
    };
  }
}

export const CalloutNode = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      type: {
        default: 'note',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-callout') || 'note',
        renderHTML: (attrs: { type?: string }) => ({ 'data-callout': attrs.type ?? 'note' }),
      },
      fold: {
        default: '',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-callout-fold') ?? '',
        renderHTML: (attrs: { fold?: string }) => (attrs.fold ? { 'data-callout-fold': attrs.fold } : {}),
      },
      title: {
        default: '',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-callout-title') ?? '',
        renderHTML: (attrs: { title?: string }) => (attrs.title ? { 'data-callout-title': attrs.title } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'callout' }), 0];
  },

  addNodeView() {
    return SvelteNodeViewRenderer(CalloutNodeView);
  },

  addCommands() {
    return {
      setCallout:
        (type = 'note', title = '') =>
        ({ commands }) =>
          commands.wrapIn(this.name, { type, title }),
      unsetCallout:
        () =>
        ({ commands }) =>
          commands.lift(this.name),
    };
  },

  addKeyboardShortcuts() {
    return {
      // Enter on an empty last paragraph leaves the callout (like a list).
      Enter: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.depth < 2) return false;
        const para = $from.parent;
        const callout = $from.node(-1);
        if (callout.type.name !== this.name || para.type.name !== 'paragraph' || para.content.size > 0) {
          return false;
        }
        if ($from.index(-1) !== callout.childCount - 1 || callout.childCount < 2) return false;
        const after = $from.after(-1);
        return editor
          .chain()
          .command(({ tr }) => {
            tr.delete($from.before(), $from.after());
            return true;
          })
          .insertContentAt(after - para.nodeSize, { type: 'paragraph' })
          .setTextSelection(after - para.nodeSize + 1)
          .run();
      },
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          state.wrapBlock('> ', null, node, () => {
            state.write(formatCalloutMarker(node.attrs as CalloutMarker));
            state.ensureNewLine();
            state.renderContent(node);
          });
        },
        parse: {
          setup(md: any) {
            installCalloutMarkdownIt(md);
          },
        },
      },
    };
  },
});
