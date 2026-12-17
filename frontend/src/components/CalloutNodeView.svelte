<script lang="ts">
  /**
   * CalloutNodeView — a callout / summary block (`> [!type] title`). The
   * header holds the type picker, the editable title and an "unwrap" button;
   * the body is ordinary editable content.
   */
  import { NodeViewWrapper, NodeViewContent } from 'svelte-tiptap';
  import type { NodeViewProps } from '@tiptap/core';
  import { CALLOUT_TYPES, calloutStyle, calloutDefaultTitle } from '@utils/calloutNode';

  const { node, updateAttributes, editor, getPos }: NodeViewProps = $props();

  const type = $derived((node.attrs.type as string) || 'note');
  const title = $derived((node.attrs.title as string) ?? '');
  const style = $derived(calloutStyle(type));
  /** Keep an unusual type (e.g. `[!example]`) selectable as written. */
  const options = $derived(
    (CALLOUT_TYPES as readonly string[]).includes(type.toLowerCase()) ? CALLOUT_TYPES : [type, ...CALLOUT_TYPES],
  );
  const editable = $derived(editor.isEditable);

  function setType(e: Event): void {
    updateAttributes({ type: (e.currentTarget as HTMLSelectElement).value });
  }

  function setTitle(e: Event): void {
    updateAttributes({ title: (e.currentTarget as HTMLInputElement).value.replace(/[\r\n]+/g, ' ') });
  }

  function onTitleKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      // Move into the body.
      e.preventDefault();
      const pos = typeof getPos === 'function' ? getPos() : undefined;
      if (typeof pos === 'number') editor.chain().focus().setTextSelection(pos + 2).run();
    }
  }

  function unwrap(): void {
    const pos = typeof getPos === 'function' ? getPos() : undefined;
    if (typeof pos !== 'number') return;
    editor.chain().focus().setTextSelection(pos + 2).unsetCallout().run();
  }
</script>

<NodeViewWrapper as="div" class="callout callout--{style}" data-callout={type}>
  <div class="callout__head" contenteditable="false">
    {#if editable}
      <select class="callout__type" value={type.toLowerCase()} onchange={setType} aria-label="Callout type">
        {#each options as t (t)}
          <option value={t.toLowerCase()}>{calloutDefaultTitle(t)}</option>
        {/each}
      </select>
      <input
        class="callout__title"
        value={title}
        placeholder="Add a title"
        oninput={setTitle}
        onkeydown={onTitleKey}
        aria-label="Callout title"
      />
      <button class="callout__unwrap" type="button" onclick={unwrap} title="Remove callout (keep its text)" aria-label="Remove callout">×</button>
    {:else}
      <span class="callout__title-text">{title || calloutDefaultTitle(type)}</span>
    {/if}
  </div>
  <NodeViewContent as="div" class="callout__body" />
</NodeViewWrapper>

<style>
  /* NodeViewWrapper/NodeViewContent are components, so these are :global. */
  :global(.callout) {
    --callout-accent: var(--color-interactive);
    margin: 0 0 1em;
    padding: 10px 16px 4px;
    border-left: 3px solid var(--callout-accent);
    background: color-mix(in srgb, var(--callout-accent) 7%, transparent);
  }
  :global(.callout--summary),
  :global(.callout--info) {
    --callout-accent: var(--color-info);
  }
  :global(.callout--tip) {
    --callout-accent: var(--color-success);
  }
  :global(.callout--warning),
  :global(.callout--question) {
    --callout-accent: var(--color-warning);
  }
  :global(.callout--danger) {
    --callout-accent: var(--color-danger);
  }
  :global(.callout--quote) {
    --callout-accent: var(--color-text-secondary);
  }

  .callout__head {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
  }

  .callout__type {
    flex-shrink: 0;
    padding: 1px 2px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--callout-accent);
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    cursor: pointer;
  }

  .callout__title,
  .callout__title-text {
    flex: 1;
    min-width: 0;
    padding: 1px 0;
    border: none;
    background: transparent;
    color: var(--color-text-heading);
    font-family: var(--font-ui);
    font-weight: 600;
    font-size: 15px;
  }
  .callout__title::placeholder {
    color: var(--color-text-tertiary);
  }
  .callout__title:focus,
  .callout__type:focus-visible {
    outline: none;
    box-shadow: 0 1px 0 var(--callout-accent);
  }

  .callout__unwrap {
    flex-shrink: 0;
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--color-text-tertiary);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s ease;
  }
  :global(.callout:hover) .callout__unwrap,
  .callout__unwrap:focus-visible {
    opacity: 1;
  }
  .callout__unwrap:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  /* Body paragraphs keep the editor's reading face but sit tighter. */
  :global(.callout__body > :last-child) {
    margin-bottom: 0.6em;
  }
</style>
