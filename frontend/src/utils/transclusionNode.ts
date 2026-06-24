/**
 * §61 Transclusion node — `![[note]]` / `![[note#heading]]` embeds.
 *
 * A block atom whose `TransclusionNodeView` fetches the source note, slices the
 * requested section, and renders it read-only inline. Round-trips through
 * `tiptap-markdown`: a markdown-it block rule turns a `![[…]]` line into a
 * placeholder `<div data-transclusion>` (picked up by `parseHTML`), and
 * `addStorage().markdown.serialize` writes it back. An input rule converts a
 * freshly-typed `![[…]]` into the node live.
 *
 * Mirrors `imageNode.ts`'s round-trip plumbing.
 */
import { Node, mergeAttributes, InputRule } from '@tiptap/core';
import { SvelteNodeViewRenderer } from 'svelte-tiptap';
import TransclusionNodeView from '@components/TransclusionNodeView.svelte';

/** `![[target]]` or `![[target#anchor]]`, anchored to end-of-input for the
 *  input rule and reused (unanchored) by the markdown block rule. */
const TRANSCLUSION_RE = /!\[\[([^\]\n#]+?)(?:#([^\]\n]+?))?\]\]/;

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export const TransclusionNode = Node.create({
  name: 'transclusion',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      target: {
        default: '',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-transclusion') ?? '',
        renderHTML: (attrs: { target?: string }) =>
          attrs.target ? { 'data-transclusion': attrs.target } : {},
      },
      anchor: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-anchor') || null,
        renderHTML: (attrs: { anchor?: string | null }) =>
          attrs.anchor ? { 'data-anchor': attrs.anchor } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-transclusion]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'transclusion-embed' })];
  },

  addNodeView() {
    return SvelteNodeViewRenderer(TransclusionNodeView);
  },

  addInputRules() {
    const type = this.type;
    return [
      // A plain InputRule (not `nodeInputRule`, which only replaces the first
      // capture group and would leave the `![[` / `#…]]` delimiters behind).
      // Replaces the whole matched `![[…]]` with the block node.
      new InputRule({
        find: new RegExp(`${TRANSCLUSION_RE.source}$`),
        handler: ({ state, range, match }) => {
          const target = (match[1] ?? '').trim();
          if (!target) return;
          const anchor = match[2] ? match[2].trim() : null;
          state.tr.replaceRangeWith(range.from, range.to, type.create({ target, anchor }));
        },
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const anchor = node.attrs.anchor ? `#${node.attrs.anchor}` : '';
          state.write(`![[${node.attrs.target}${anchor}]]`);
          state.closeBlock(node);
        },
        parse: {
          setup(md: any) {
            // A line that is exactly `![[target#anchor]]` becomes a token.
            md.block.ruler.before(
              'paragraph',
              'transclusion',
              (state: any, startLine: number, _endLine: number, silent: boolean) => {
                const begin = state.bMarks[startLine] + state.tShift[startLine];
                const end = state.eMarks[startLine];
                const line = state.src.slice(begin, end).trim();
                const m = line.match(new RegExp(`^${TRANSCLUSION_RE.source}$`));
                if (!m) return false;
                if (silent) return true;
                const token = state.push('transclusion', '', 0);
                token.map = [startLine, startLine + 1];
                token.meta = { target: m[1].trim(), anchor: m[2] ? m[2].trim() : '' };
                state.line = startLine + 1;
                return true;
              },
            );
            md.renderer.rules.transclusion = (tokens: any[], idx: number) => {
              const { target, anchor } = tokens[idx].meta;
              const a = anchor ? ` data-anchor="${escapeAttr(anchor)}"` : '';
              return `<div data-transclusion="${escapeAttr(target)}"${a}></div>`;
            };
          },
        },
      },
    };
  },
});
