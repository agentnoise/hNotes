<script lang="ts">
  /**
   * §52 Math node view — renders inline (`$…$`) and block (`$$…$$`) KaTeX.
   * Atom node: when selected (and editable) it shows the raw LaTeX in an
   * input/textarea; otherwise it shows the rendered formula. KaTeX is lazy
   * loaded on first render.
   */
  import { NodeViewWrapper } from 'svelte-tiptap';
  import type { NodeViewProps } from '@tiptap/core';
  import { renderMath } from '@utils/katexLoader';

  const { node, updateAttributes, selected, editor }: NodeViewProps = $props();

  const latex = $derived((node.attrs.latex as string) ?? '');
  const isBlock = $derived(node.type.name === 'mathBlock');
  const editing = $derived(selected && editor.isEditable);

  let rendered = $state('');
  let renderError = $state(false);
  let fieldEl = $state<HTMLInputElement | HTMLTextAreaElement | null>(null);

  $effect(() => {
    const src = latex;
    const block = isBlock;
    if (!src.trim()) {
      rendered = '';
      renderError = false;
      return;
    }
    let cancelled = false;
    renderMath(src, block).then((html) => {
      if (cancelled) return;
      renderError = html === null;
      rendered = html ?? '';
    });
    return () => {
      cancelled = true;
    };
  });

  // Focus the field when the node enters edit mode.
  $effect(() => {
    if (editing) fieldEl?.focus();
  });

  function onInput(e: Event): void {
    updateAttributes({ latex: (e.target as HTMLInputElement).value });
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      fieldEl?.blur();
      editor.commands.focus();
    }
  }
</script>

<NodeViewWrapper
  as={isBlock ? 'div' : 'span'}
  class={isBlock ? 'math math-block' : 'math math-inline'}
  contenteditable="false"
>
  {#if editing}
    {#if isBlock}
      <textarea
        bind:this={fieldEl}
        class="math-src math-src-block"
        value={latex}
        rows={Math.max(1, latex.split('\n').length)}
        spellcheck="false"
        placeholder="LaTeX…"
        oninput={onInput}
        onkeydown={onKeydown}
      ></textarea>
    {:else}
      <input
        bind:this={fieldEl}
        class="math-src math-src-inline"
        value={latex}
        spellcheck="false"
        placeholder="LaTeX"
        oninput={onInput}
        onkeydown={onKeydown}
      />
    {/if}
  {:else if !latex.trim()}
    <span class="math-empty">{isBlock ? 'Empty math block — click to edit' : 'empty'}</span>
  {:else if rendered}
    <!-- eslint-disable-next-line svelte/no-at-html-tags — KaTeX HTML output -->
    <span class="math-render" class:math-error={renderError}>{@html rendered}</span>
  {:else}
    <span class="math-raw">{latex}</span>
  {/if}
</NodeViewWrapper>

<style>
  :global(.math-inline) {
    display: inline;
  }
  :global(.math-block) {
    display: block;
    margin: 0.6em 0;
    text-align: center;
  }
  .math-render :global(.katex-error) {
    color: var(--color-danger);
  }
  .math-error {
    color: var(--color-danger);
  }
  .math-empty,
  .math-raw {
    color: var(--color-text-tertiary);
    font-family: var(--font-mono);
    font-size: 0.9em;
  }
  .math-src {
    font-family: var(--font-mono);
    font-size: 0.9em;
    background: var(--color-surface-secondary);
    color: var(--color-text-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--border-radius-sm);
    padding: 2px 6px;
  }
  .math-src-inline {
    width: 14ch;
  }
  .math-src-block {
    display: block;
    width: 100%;
    box-sizing: border-box;
    text-align: left;
    resize: vertical;
    padding: 8px 10px;
  }
</style>
