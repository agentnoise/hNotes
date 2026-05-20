/**
 * `CodeBlockWithEmbeds` — extends `CodeBlockLowlight` with a Svelte node
 * view that swaps `dbquery` and `dataviz` fenced blocks for live embeds
 * when the block is not currently being edited.
 *
 * Non-embed languages still render through the standard `<pre><code>`
 * shape, so the lowlight ProseMirror decorations the parent extension
 * registers via `addProseMirrorPlugins` continue to apply unchanged.
 *
 * Markdown round-tripping is unaffected because we keep the same node type
 * (`codeBlock`); `tiptap-markdown` serializes it to ` ```dbquery\n…\n``` `
 * or ` ```dataviz\n…\n``` ` exactly as before.
 */

import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { SvelteNodeViewRenderer } from 'svelte-tiptap';
import CodeBlockNodeView from '@components/database/CodeBlockNodeView.svelte';

export const CodeBlockWithEmbeds = CodeBlockLowlight.extend({
  addNodeView() {
    return SvelteNodeViewRenderer(CodeBlockNodeView);
  },
});

/** @deprecated Use CodeBlockWithEmbeds — old name kept for transition */
export const DbqueryAwareCodeBlock = CodeBlockWithEmbeds;
