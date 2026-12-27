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
   * A menu in the top-right corner shows the block's language and changes
   * it; "Other…" takes any name. A block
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
  import { cleanLanguage, CODE_LANGUAGES, languageName } from '@utils/codeLanguages';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';

  const { node, editor, updateAttributes }: NodeViewProps = $props();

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
  /** Blocks that show something under their source. */
  const liveOptions = $derived([['query', 'Query'], ['mermaid', 'Mermaid diagram'], ...getPluginFenceLanguages().map((name) => [name, name])]);
  /** Not in the list, or by a short name: kept as the file has it. */
  const own = $derived(
    language !== '' && ![...liveOptions, ...CODE_LANGUAGES].some(([value]) => value === language) ? language : null,
  );

  const OTHER = 'other…'; // never a language: those have no such letter
  let naming = $state(false);

  function setLanguage(next: string): void {
    if (next !== language) updateAttributes({ language: next || null });
  }

  function onChoose(select: HTMLSelectElement): void {
    if (select.value === OTHER) {
      select.value = language;
      naming = true;
      return;
    }
    setLanguage(select.value);
    editor.commands.focus();
  }

  function focusNow(input: HTMLInputElement): void {
    input.focus();
  }

  function stopNaming(input: HTMLInputElement, keep: boolean): void {
    if (!naming) return;
    naming = false;
    if (keep) setLanguage(cleanLanguage(input.value));
  }

  function onNameKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    stopNaming(event.currentTarget as HTMLInputElement, event.key === 'Enter');
    editor.commands.focus();
  }

  const queryParsed = $derived(isQuery ? parseQueryFence(textSource) : null);
</script>

<NodeViewWrapper as="div" class="code-block-node-view" data-language={language}>
  <div class="code-block-node-view__frame" class:compact>
    <pre class="code-block-node-view__source" data-language={language}><NodeViewContent as="code" /></pre>
    <div class="code-block-node-view__language" contenteditable="false">
      {#if editor.isEditable}
        {#if naming}
          <input
            use:focusNow
            type="text"
            value={own ?? ''}
            placeholder="Name of the language"
            aria-label="Name of the language"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            onblur={(e) => stopNaming(e.currentTarget, true)}
            onkeydown={onNameKeydown}
          />
        {:else}
          <select value={language} aria-label="Language of this code block" title="Language" onchange={(e) => onChoose(e.currentTarget)}>
            <option value="">{language ? 'No language' : 'Set language'}</option>
            {#if own}<option value={own}>{languageName(own)}</option>{/if}
            <optgroup label="Languages">
              {#each CODE_LANGUAGES as [value, name] (value)}<option {value}>{name}</option>{/each}
            </optgroup>
            <optgroup label="Shows something">
              {#each liveOptions as [value, name] (value)}<option {value}>{name}</option>{/each}
            </optgroup>
            <option value={OTHER}>Other…</option>
          </select>
          <ChevronDown size={14} strokeWidth={2.2} aria-hidden="true" />
        {/if}
      {:else if language}
        <span>{languageName(language)}</span>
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
    padding-right: 9.5rem;
  }

  /* Narrow: the menu has a line of its own, and the code the whole width. */
  @media (max-width: 768px) {
    :global(.code-block-node-view) > .code-block-node-view__frame:not(.compact) > pre.code-block-node-view__source {
      padding: 2.9rem 1em 0.85em;
    }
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
    top: 0.4rem;
    right: 0.5rem;
    display: flex;
    align-items: center;
    color: var(--color-code-text);
    font-family: var(--font-ui);
    font-size: 0.875rem;
  }

  .compact .code-block-node-view__language {
    top: 50%;
    transform: translateY(-50%);
    color: var(--color-text-secondary);
  }

  .code-block-node-view__language select,
  .code-block-node-view__language input,
  .code-block-node-view__language span {
    box-sizing: border-box;
    max-width: 9rem;
    min-height: 26px;
    padding: 0.1rem 1.6rem 0.1rem 0.6rem;
    border: 1px solid color-mix(in srgb, currentColor 40%, transparent);
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  .code-block-node-view__language span {
    padding-right: 0.6rem;
    border-color: transparent;
  }

  .code-block-node-view__language select {
    appearance: none;
    cursor: pointer;
  }
  .code-block-node-view__language select:hover {
    background: color-mix(in srgb, currentColor 15%, transparent);
  }
  /* The open list is drawn by the system, on a background of its own. */
  .code-block-node-view__language :is(option, optgroup) {
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }

  .code-block-node-view__language > :global(svg) {
    position: absolute;
    right: 0.45rem;
    pointer-events: none;
  }

  .code-block-node-view__language input {
    width: 9rem;
    padding-right: 0.6rem;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }

  @media (pointer: coarse) {
    .code-block-node-view__language :is(select, input) {
      min-height: 36px;
    }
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