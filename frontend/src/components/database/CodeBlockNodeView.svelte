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
   *
   * A small language box in the top-right corner shows the block's language
   * and changes it (typing ``` then Enter makes a block with none). A block
   * that renders something (query, mermaid, a plugin fence) and has no
   * source shrinks to a thin labelled line instead of an empty dark box.
   */
  import { NodeViewWrapper, NodeViewContent } from 'svelte-tiptap';
  import type { NodeViewProps } from '@tiptap/core';

  import QueryEmbed from '@components/QueryEmbed.svelte';
  import MermaidEmbed from '@components/MermaidEmbed.svelte';
  import PluginFenceEmbed from '@components/PluginFenceEmbed.svelte';
  import { parseQueryFence, buildQuerySQL } from '@utils/queryConfig';
  import { getPluginFence, getPluginFenceLanguages } from '@utils/pluginFenceRenderers';

  const { node, editor, updateAttributes }: NodeViewProps = $props();
  const listId = $props.id();

  // Offered in the language box; any other name can still be typed.
  const COMMON_LANGUAGES = [
    'bash', 'c', 'cpp', 'csharp', 'css', 'diff', 'go', 'html', 'java',
    'javascript', 'json', 'kotlin', 'lua', 'markdown', 'php', 'python',
    'ruby', 'rust', 'shell', 'sql', 'swift', 'toml', 'typescript', 'xml',
    'yaml',
  ];

  const language = $derived((node.attrs.language ?? '') as string);
  const isQuery = $derived(language === 'query');
  const isMermaid = $derived(language === 'mermaid');
  const textSource = $derived(node.textContent);
  // §81: a plugin may render a fence language, from its server (cleaned
  // HTML/SVG) or in a sandboxed view. Built-in languages always win.
  const pluginFence = $derived(!isQuery && !isMermaid ? getPluginFence(language) : null);
  const compact = $derived(
    (isQuery || isMermaid || pluginFence !== null) && textSource.trim() === '',
  );
  const languageOptions = $derived([
    ...getPluginFenceLanguages(),
    'query',
    'mermaid',
    ...COMMON_LANGUAGES,
  ]);

  /** A fence info word: lower case, no spaces or backticks. */
  function cleanLanguage(value: string): string {
    return value.trim().toLowerCase().replace(/[^a-z0-9_+#.-]/g, '');
  }

  function commitLanguage(input: HTMLInputElement): void {
    const next = cleanLanguage(input.value);
    input.value = next;
    if (next !== language) updateAttributes({ language: next || null });
  }

  function onLanguageKeydown(event: KeyboardEvent): void {
    const input = event.currentTarget as HTMLInputElement;
    if (event.key === 'Enter') {
      event.preventDefault();
      commitLanguage(input);
      editor.commands.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      input.value = language;
      editor.commands.focus();
    }
  }

  const queryParsed = $derived(isQuery ? parseQueryFence(textSource) : null);
</script>

<NodeViewWrapper as="div" class="code-block-node-view" data-language={language}>
  <div class="code-block-node-view__frame" class:compact>
    <pre class="code-block-node-view__source" data-language={language}><NodeViewContent as="code" /></pre>
    <div class="code-block-node-view__language" contenteditable="false">
      {#if editor.isEditable}
        <input
          type="text"
          value={language}
          list={listId}
          placeholder="language"
          aria-label="Code block language"
          title="Code block language"
          spellcheck="false"
          autocomplete="off"
          onchange={(e) => commitLanguage(e.currentTarget)}
          onkeydown={onLanguageKeydown}
        />
        <datalist id={listId}>
          {#each languageOptions as option (option)}
            <option value={option}></option>
          {/each}
        </datalist>
      {:else if language}
        <span>{language}</span>
      {/if}
    </div>
  </div>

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
  {:else if pluginFence}
    <PluginFenceEmbed fence={pluginFence} source={textSource} />
  {/if}
</NodeViewWrapper>

<style>
  .code-block-node-view {
    position: relative;
  }

  .code-block-node-view__frame {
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

  /* The note editor styles every `.ProseMirror pre` (0,2,1), and Svelte
     scopes only the first class of a selector at full weight, so these two
     rules go through the wrapper to win: room on the right for the language
     box, and the compact look. */
  :global(.code-block-node-view) > .code-block-node-view__frame > pre.code-block-node-view__source {
    padding-right: 7rem;
  }

  /* A block that renders something and has no source: a thin dashed line
     with the language label, still a place to type options into. */
  :global(.code-block-node-view) > .compact > pre.code-block-node-view__source {
    padding-top: 0.2em;
    padding-bottom: 0.2em;
    background: transparent;
    color: var(--color-text-secondary);
    border: 1px dashed var(--color-border-primary);
    font-size: 0.75rem;
  }

  .code-block-node-view__language {
    position: absolute;
    top: 0.35em;
    right: 0.5em;
    opacity: 0.55;
    transition: opacity 0.15s ease;
  }

  .compact .code-block-node-view__language {
    top: 50%;
    transform: translateY(-50%);
  }

  .code-block-node-view__frame:hover .code-block-node-view__language,
  .code-block-node-view__language:focus-within {
    opacity: 1;
  }

  .code-block-node-view__language input,
  .code-block-node-view__language span {
    display: block;
    width: 6rem;
    padding: 0.1rem 0.35rem;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--color-code-text);
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    text-align: right;
  }

  .compact .code-block-node-view__language input,
  .compact .code-block-node-view__language span {
    color: var(--color-text-secondary);
  }

  .code-block-node-view__language input:hover,
  .code-block-node-view__language input:focus {
    border-color: var(--color-border-primary);
    outline: none;
  }

  .code-block-node-view__language input:focus {
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    text-align: left;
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