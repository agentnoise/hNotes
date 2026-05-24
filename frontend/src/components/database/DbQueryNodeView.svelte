<script lang="ts">
  /**
   * DbQueryNodeView — TipTap node view for fenced code blocks.
   *
   * Mounted by the extended `CodeBlockLowlight` extension for every code
   * block in the editor. When `node.attrs.language === 'dbquery'` the SQL
   * source stays editable in place (a `<pre><code>` ProseMirror content
   * host) and a live `DbQueryEmbed` is rendered directly below it, kept
   * in sync with whatever the user types.
   *
   * For non-`dbquery` languages the node view degrades to a plain
   * `<pre><code>` shape so the lowlight ProseMirror plugin can still apply
   * its inline decorations as it would without a node view.
   */
  import { NodeViewWrapper, NodeViewContent } from 'svelte-tiptap';
  import type { NodeViewProps } from '@tiptap/core';

  import DbQueryEmbed from './DbQueryEmbed.svelte';
  import { parseDbqueryFence } from '@utils/markdown';

  const { node }: NodeViewProps = $props();

  const language = $derived((node.attrs.language ?? '') as string);
  const isDbquery = $derived(language === 'dbquery');
  const sqlSource = $derived(node.textContent);
  const parsed = $derived(isDbquery ? parseDbqueryFence(sqlSource) : null);
</script>

<NodeViewWrapper as="div" class="dbquery-node-view" data-language={language}>
  <pre class="dbquery-node-view__source" data-language={language}><NodeViewContent as="code" /></pre>

  {#if isDbquery && parsed && parsed.path}
    <DbQueryEmbed
      path={parsed.path}
      sql={parsed.sql}
      paths={parsed.paths}
      onMissing={parsed.onMissing ?? undefined}
    />
  {:else if isDbquery && parsed && parsed.path == null}
    <div class="dbquery-node-view__error" role="alert">
      <strong>dbquery error:</strong>
      Missing <code>-- @from &lt;path&gt;</code> directive.
    </div>
  {/if}
</NodeViewWrapper>

<style>
  .dbquery-node-view {
    position: relative;
  }

  .dbquery-node-view__source {
    margin: 0 0 0.5em;
    padding: 0.85em 1em;
    border-radius: var(--border-radius-md);
    overflow-x: auto;
    background: var(--color-code-background, #282c34);
    color: var(--color-code-text, #1f2937);
    font-family: var(--font-mono);
    font-size: 0.875rem;
    line-height: 1.5;
  }

  .dbquery-node-view__error {
    margin: 1em 0;
    padding: 0.75rem 1rem;
    border: 1px solid var(--color-danger, #dc2626);
    border-radius: var(--border-radius-md);
    background: var(--color-danger-light, #fef2f2);
    color: var(--color-danger, #dc2626);
    font-size: 0.85rem;
  }
</style>
