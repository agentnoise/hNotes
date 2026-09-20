<script lang="ts">
  /**
   * CodeBlockNodeView — TipTap node view for fenced code blocks.
   *
   * Mounted by the extended `CodeBlockLowlight` extension for every code
   * block in the editor. When `node.attrs.language` is `query` (§67), the
   * source stays editable in place and a live `QueryEmbed` renders below it.
   *
   * For all other languages the node view degrades to a plain `<pre><code>`
   * shape so the lowlight ProseMirror plugin can still apply its decorations.
   */
  import { NodeViewWrapper, NodeViewContent } from 'svelte-tiptap';
  import type { NodeViewProps } from '@tiptap/core';

  import QueryEmbed from '@components/QueryEmbed.svelte';
  import MermaidEmbed from '@components/MermaidEmbed.svelte';
  import PluginFenceEmbed from '@components/PluginFenceEmbed.svelte';
  import { parseQueryFence, buildQuerySQL } from '@utils/queryConfig';
  import { getPluginFenceRenderer } from '@utils/pluginFenceRenderers';

  const { node }: NodeViewProps = $props();

  const language = $derived((node.attrs.language ?? '') as string);
  const isQuery = $derived(language === 'query');
  const isMermaid = $derived(language === 'mermaid');
  const textSource = $derived(node.textContent);
  // §69: a plugin may render a custom fence language (read-only, sandboxed to
  // its own output). Built-in languages always take precedence.
  const hasPluginRenderer = $derived(
    !isQuery && !isMermaid && getPluginFenceRenderer(language) !== null,
  );

  const queryParsed = $derived(isQuery ? parseQueryFence(textSource) : null);
</script>

<NodeViewWrapper as="div" class="code-block-node-view" data-language={language}>
  <pre class="code-block-node-view__source" data-language={language}><NodeViewContent as="code" /></pre>

  {#if isQuery && queryParsed && queryParsed.config}
    <QueryEmbed
      from={queryParsed.config.from}
      sql={buildQuerySQL(queryParsed.config)}
      view={queryParsed.config.view}
      board={queryParsed.config.board}
      chartType={queryParsed.config.chartType}
    />
  {:else if isQuery && queryParsed && queryParsed.error}
    <div class="code-block-node-view__error" role="alert">
      <strong>query error:</strong> {queryParsed.error}
    </div>
  {:else if isMermaid}
    <MermaidEmbed source={textSource} />
  {:else if hasPluginRenderer}
    <PluginFenceEmbed {language} source={textSource} />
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