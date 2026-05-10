/**
 * `DbqueryAwareCodeBlock` — extends `CodeBlockLowlight` with a Svelte node
 * view that swaps `dbquery` fenced blocks for a live `DbQueryEmbed` when the
 * block is not currently being edited.
 *
 * Non-`dbquery` languages still render through the standard `<pre><code>`
 * shape, so the lowlight ProseMirror decorations the parent extension
 * registers via `addProseMirrorPlugins` continue to apply unchanged.
 *
 * Markdown round-tripping is unaffected because we keep the same node type
 * (`codeBlock`); `tiptap-markdown` serializes it to ` ```dbquery\n…\n``` `
 * exactly as before.
 */

import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { SvelteNodeViewRenderer } from 'svelte-tiptap';
import DbQueryNodeView from '@components/database/DbQueryNodeView.svelte';

export const DbqueryAwareCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return SvelteNodeViewRenderer(DbQueryNodeView);
  },
});
