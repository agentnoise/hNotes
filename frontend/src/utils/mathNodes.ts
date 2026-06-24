/**
 * §52 KaTeX math nodes — inline `$…$` and block `$$…$$`.
 *
 * Both are atom nodes that store their LaTeX in a `latex` attribute and render
 * via `MathNodeView` (lazy KaTeX). They round-trip through `tiptap-markdown`:
 * markdown-it rules parse `$…$` / `$$…$$` into placeholder elements (picked up
 * by `parseHTML`), and `addStorage().markdown.serialize` writes them back.
 * Input rules convert typed math live.
 */
import { Node, mergeAttributes, InputRule } from '@tiptap/core';
import { SvelteNodeViewRenderer } from 'svelte-tiptap';
import MathNodeView from '@components/MathNodeView.svelte';

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** markdown-it inline rule for `$…$` (single dollar, non-empty, leaves `$$`). */
function mathInlineRule(state: any, silent: boolean): boolean {
  if (state.src[state.pos] !== '$') return false;
  if (state.src[state.pos + 1] === '$') return false; // block handles $$
  const start = state.pos + 1;
  let pos = start;
  while (pos < state.posMax && state.src[pos] !== '$') pos++;
  if (pos >= state.posMax || pos === start) return false; // no close / empty
  if (!silent) {
    const token = state.push('math_inline', '', 0);
    token.content = state.src.slice(start, pos);
    token.markup = '$';
  }
  state.pos = pos + 1;
  return true;
}

/** markdown-it block rule for `$$ … $$` (single- or multi-line). */
function mathBlockRule(state: any, startLine: number, endLine: number, silent: boolean): boolean {
  const begin = state.bMarks[startLine] + state.tShift[startLine];
  const firstLine = state.src.slice(begin, state.eMarks[startLine]).trim();
  if (!firstLine.startsWith('$$')) return false;

  // Single-line: `$$ x $$`
  if (firstLine.length > 3 && firstLine.endsWith('$$')) {
    const inner = firstLine.slice(2, -2).trim();
    if (inner) {
      if (silent) return true;
      const token = state.push('math_block', '', 0);
      token.content = inner;
      token.map = [startLine, startLine + 1];
      state.line = startLine + 1;
      return true;
    }
  }

  // Multi-line: opening `$$`, content lines, closing line ending in `$$`.
  let closeLine = -1;
  for (let i = startLine + 1; i < endLine; i++) {
    const lb = state.bMarks[i] + state.tShift[i];
    if (state.src.slice(lb, state.eMarks[i]).trim().endsWith('$$')) {
      closeLine = i;
      break;
    }
  }
  if (closeLine === -1) return false;
  if (silent) return true;

  const lines: string[] = [];
  const openExtra = firstLine.slice(2).trim();
  if (openExtra) lines.push(openExtra);
  for (let i = startLine + 1; i < closeLine; i++) {
    const lb = state.bMarks[i] + state.tShift[i];
    lines.push(state.src.slice(lb, state.eMarks[i]));
  }
  const closeLb = state.bMarks[closeLine] + state.tShift[closeLine];
  const closeText = state.src.slice(closeLb, state.eMarks[closeLine]).trim();
  const beforeClose = closeText.slice(0, -2).trim();
  if (beforeClose) lines.push(beforeClose);

  const token = state.push('math_block', '', 0);
  token.content = lines.join('\n').trim();
  token.map = [startLine, closeLine + 1];
  state.line = closeLine + 1;
  return true;
}

export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-math-inline') ?? '',
        renderHTML: (attrs: { latex?: string }) => ({ 'data-math-inline': attrs.latex ?? '' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-math-inline]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return SvelteNodeViewRenderer(MathNodeView);
  },

  addInputRules() {
    const type = this.type;
    return [
      new InputRule({
        find: /(?:^|[^$])\$([^$\n]+?)\$$/,
        handler: ({ state, range, match }) => {
          const latex = match[1].trim();
          if (!latex) return;
          // The match may include a leading non-`$` char (the `[^$]`); only
          // replace from the opening `$`.
          const from = range.to - (match[1].length + 2);
          state.tr.replaceRangeWith(from, range.to, type.create({ latex }));
        },
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          state.write(`$${node.attrs.latex}$`);
        },
        parse: {
          setup(md: any) {
            md.inline.ruler.after('escape', 'math_inline', mathInlineRule);
            md.renderer.rules.math_inline = (tokens: any[], idx: number) =>
              `<span data-math-inline="${escapeAttr(tokens[idx].content)}"></span>`;
          },
        },
      },
    };
  },
});

export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-math-block') ?? '',
        renderHTML: (attrs: { latex?: string }) => ({ 'data-math-block': attrs.latex ?? '' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-math-block]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return SvelteNodeViewRenderer(MathNodeView);
  },

  addCommands() {
    return {
      insertMathBlock:
        (latex = '') =>
        ({ commands }: { commands: any }) =>
          commands.insertContent({ type: this.name, attrs: { latex } }),
    } as any;
  },

  addInputRules() {
    const type = this.type;
    return [
      // Typing `$$` on an otherwise-empty line opens an empty block to edit.
      new InputRule({
        find: /^\$\$$/,
        handler: ({ state, range }) => {
          state.tr.replaceRangeWith(range.from, range.to, type.create({ latex: '' }));
        },
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          state.write(`$$\n${node.attrs.latex}\n$$`);
          state.closeBlock(node);
        },
        parse: {
          setup(md: any) {
            md.block.ruler.before('fence', 'math_block', mathBlockRule);
            md.renderer.rules.math_block = (tokens: any[], idx: number) =>
              `<div data-math-block="${escapeAttr(tokens[idx].content)}"></div>`;
          },
        },
      },
    };
  },
});
