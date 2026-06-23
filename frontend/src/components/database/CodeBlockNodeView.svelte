<script lang="ts">
  /**
   * CodeBlockNodeView — TipTap node view for fenced code blocks.
   *
   * Mounted by the extended `CodeBlockLowlight` extension for every code
   * block in the editor. When `node.attrs.language` is `dbquery` or
   * `dataviz`, the source stays editable in place (a `<pre><code>`
   * ProseMirror content host) and a live embed is rendered directly
   * below it, kept in sync with whatever the user types.
   *
   * For all other languages the node view degrades to a plain
   * `<pre><code>` shape so the lowlight ProseMirror plugin can still
   * apply its inline decorations.
   */
  import { NodeViewWrapper, NodeViewContent } from 'svelte-tiptap';
  import type { NodeViewProps } from '@tiptap/core';

  import DbQueryEmbed from './DbQueryEmbed.svelte';
  import DatavizEmbed from '@components/dataviz/DatavizEmbed.svelte';
  import NoteQueryEmbed from '@components/NoteQueryEmbed.svelte';
  import QueryEmbed from '@components/QueryEmbed.svelte';
  import { parseDbqueryFence } from '@utils/markdown';
  import { parseDatavizFence } from '@utils/datavizConfig';
  import { parseNotequeryFence, buildNotequerySQL } from '@utils/notequeryConfig';
  import { parseQueryFence, buildQuerySQL } from '@utils/queryConfig';

  const { node }: NodeViewProps = $props();

  const language = $derived((node.attrs.language ?? '') as string);
  const isDbquery = $derived(language === 'dbquery');
  const isDataviz = $derived(language === 'dataviz');
  const isNotequery = $derived(language === 'notequery');
  const isQuery = $derived(language === 'query');
  const textSource = $derived(node.textContent);

  const dbqueryParsed = $derived(isDbquery ? parseDbqueryFence(textSource) : null);
  const datavizParsed = $derived(isDataviz ? parseDatavizFence(textSource) : null);
  const notequeryParsed = $derived(isNotequery ? parseNotequeryFence(textSource) : null);
  const queryParsed = $derived(isQuery ? parseQueryFence(textSource) : null);
</script>

<NodeViewWrapper as="div" class="code-block-node-view" data-language={language}>
  <pre class="code-block-node-view__source" data-language={language}><NodeViewContent as="code" /></pre>

  {#if isDbquery && dbqueryParsed && dbqueryParsed.path}
    <DbQueryEmbed
      path={dbqueryParsed.path}
      sql={dbqueryParsed.sql}
      paths={dbqueryParsed.paths}
      onMissing={dbqueryParsed.onMissing ?? undefined}
    />
  {:else if isDbquery && dbqueryParsed && dbqueryParsed.path == null}
    <div class="code-block-node-view__error" role="alert">
      <strong>dbquery error:</strong>
      Missing <code>-- @from &lt;path&gt;</code> directive.
    </div>
  {:else if isDataviz && datavizParsed && datavizParsed.config}
    <DatavizEmbed path={datavizParsed.path!} config={datavizParsed.config} />
  {:else if isDataviz && datavizParsed && datavizParsed.error}
    <div class="code-block-node-view__error" role="alert">
      <strong>dataviz error:</strong> {datavizParsed.error}
    </div>
  {:else if isNotequery && notequeryParsed && notequeryParsed.config}
    <NoteQueryEmbed
      sql={buildNotequerySQL(notequeryParsed.config)}
      view={notequeryParsed.config.view}
      fields={notequeryParsed.config.displayFields}
      board={notequeryParsed.config.board}
    />
  {:else if isNotequery && notequeryParsed && notequeryParsed.error}
    <div class="code-block-node-view__error" role="alert">
      <strong>notequery error:</strong> {notequeryParsed.error}
    </div>
  {:else if isQuery && queryParsed && queryParsed.config}
    <QueryEmbed
      from={queryParsed.config.from}
      sql={buildQuerySQL(queryParsed.config)}
      view={queryParsed.config.view}
      board={queryParsed.config.board}
    />
  {:else if isQuery && queryParsed && queryParsed.error}
    <div class="code-block-node-view__error" role="alert">
      <strong>query error:</strong> {queryParsed.error}
    </div>
  {/if}
</NodeViewWrapper>

<style>
  .code-block-node-view {
    position: relative;
  }

  .code-block-node-view__source {
    margin: 0 0 0.5em;
    padding: 0.85em 1em;
    border-radius: var(--border-radius-md);
    overflow-x: auto;
    background: var(--color-code-background);
    color: var(--color-code-text);
    font-family: var(--font-mono);
    font-size: 0.875rem;
    line-height: 1.5;
  }

  .code-block-node-view__error {
    margin: 1em 0;
    padding: 0.75rem 1rem;
    border: 1px solid var(--color-danger);
    border-radius: var(--border-radius-md);
    background: var(--color-danger-light);
    color: var(--color-danger);
    font-size: 0.85rem;
  }
</style>