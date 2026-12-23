<script lang="ts">
  /**
   * ImageNodeView — TipTap Svelte node view for the custom block `image`
   * node. Renders the image (resolved to an asset URL), an editable
   * caption, and — when selected and the editor is editable — a floating
   * toolbar (size presets + alignment) plus drag-to-resize handles.
   *
   * Width/alignment live in node attributes only (not markdown); the
   * caption maps to the `alt` attribute which IS serialized as
   * `![caption](src)`.
   */
  import { NodeViewWrapper } from 'svelte-tiptap';
  import type { NodeViewProps } from '@tiptap/core';
  import { getAssetUrl } from '@utils/assetUrls';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import type { ImageAlignment } from '@utils/imageNode';
  import OpenFigureButton from '@components/notebook/OpenFigureButton.svelte';
  import { getCurrentRootPath } from '@stores/fileTree.svelte';
  import Trash2 from 'lucide-svelte/icons/trash-2';

  const { node, updateAttributes, deleteNode, selected, editor }: NodeViewProps =
    $props();

  type Align = ImageAlignment;

  const src = $derived(node.attrs.src as string);
  const alt = $derived((node.attrs.alt as string) ?? '');
  const width = $derived((node.attrs.width as string) || '100%');
  const alignment = $derived(((node.attrs.alignment as Align) || 'left'));
  const resolvedSrc = $derived(
    src ? getAssetUrl(src, getCurrentRootPath() || undefined) : '',
  );
  const editable = $derived(editor.isEditable);
  const showControls = $derived(selected && editable);
  /** In the margin its size is the margin's. */
  const inMargin = $derived(isNotebookLayout() && alignment === 'margin');

  const SIZE_PRESETS: { label: string; value: string }[] = [
    { label: 'S', value: '25%' },
    { label: 'M', value: '50%' },
    { label: 'L', value: '75%' },
    { label: 'Full', value: '100%' },
  ];

  let wrapperEl: HTMLElement | undefined = $state();

  function setWidth(value: string): void {
    updateAttributes({ width: value });
  }

  function setAlignment(value: Align): void {
    updateAttributes({ alignment: value });
  }

  // --- drag-to-resize ---------------------------------------------------
  let resizing = false;
  let startX = 0;
  let startPx = 0;
  let containerPx = 0;

  function onResizeStart(e: PointerEvent): void {
    if (!editable) return;
    e.preventDefault();
    const img = wrapperEl?.querySelector('img');
    const container = wrapperEl?.parentElement;
    if (!img || !container) return;
    resizing = true;
    startX = e.clientX;
    startPx = img.clientWidth;
    containerPx = container.clientWidth || img.clientWidth;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onResizeMove(e: PointerEvent): void {
    if (!resizing) return;
    const delta = e.clientX - startX;
    const min = 50;
    const max = containerPx;
    const nextPx = Math.max(min, Math.min(max, startPx + delta));
    const pct = Math.round((nextPx / containerPx) * 100);
    updateAttributes({ width: `${Math.max(5, Math.min(100, pct))}%` });
  }

  function onResizeEnd(e: PointerEvent): void {
    if (!resizing) return;
    resizing = false;
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
  }

  // --- caption ----------------------------------------------------------
  function onCaptionBlur(e: FocusEvent): void {
    const text = (e.target as HTMLElement).innerText.trim();
    if (text !== alt) updateAttributes({ alt: text });
  }

  function onCaptionKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLElement).blur();
    }
  }
</script>

<NodeViewWrapper
  as="div"
  class="image-wrapper image-align-{alignment}"
  data-selected={showControls ? 'true' : undefined}
  draggable="true"
  data-drag-handle
>
  <div class="image-frame" bind:this={wrapperEl} style="width:{width}">
    {#if resolvedSrc}
      <img src={resolvedSrc} alt={alt} draggable="false" />
      {#if isNotebookLayout()}<OpenFigureButton figure={{ kind: 'image', src: resolvedSrc, caption: alt }} />{/if}
    {:else}
      <div class="image-missing">Missing image source</div>
    {/if}

    {#if showControls && !inMargin}
      <span
        class="image-resize-handle image-resize-e"
        role="slider"
        aria-label="Resize image width"
        aria-valuenow={parseInt(width) || 100}
        tabindex="-1"
        onpointerdown={onResizeStart}
        onpointermove={onResizeMove}
        onpointerup={onResizeEnd}
      ></span>
      <span
        class="image-resize-handle image-resize-se"
        role="slider"
        aria-label="Resize image"
        aria-valuenow={parseInt(width) || 100}
        tabindex="-1"
        onpointerdown={onResizeStart}
        onpointermove={onResizeMove}
        onpointerup={onResizeEnd}
      ></span>
    {/if}
  </div>

  {#if showControls}
    <div class="image-toolbar" contenteditable="false">
      {#if !inMargin}
        {#each SIZE_PRESETS as preset (preset.value)}
          <button
            type="button"
            class:active={width === preset.value}
            onclick={() => setWidth(preset.value)}
          >{preset.label}</button>
        {/each}
        <span class="image-toolbar-sep"></span>
      {/if}
      <button
        type="button"
        class:active={alignment === 'left'}
        onclick={() => setAlignment('left')}
        title="Align left"
        aria-label="Align left">⇤</button>
      <button
        type="button"
        class:active={alignment === 'center'}
        onclick={() => setAlignment('center')}
        title="Align center"
        aria-label="Align center">≡</button>
      <button
        type="button"
        class:active={alignment === 'right'}
        onclick={() => setAlignment('right')}
        title="Align right"
        aria-label="Align right">⇥</button>
      {#if isNotebookLayout()}
        <button
          type="button"
          class:active={inMargin}
          aria-pressed={inMargin}
          title="Beside the paragraph above it"
          onclick={() => setAlignment(inMargin ? 'left' : 'margin')}>Margin</button>
      {/if}
      <span class="image-toolbar-sep"></span>
      <button
        type="button"
        class="image-toolbar-danger"
        onclick={() => deleteNode()}
        title="Delete image"
        aria-label="Delete image"><Trash2 size={14} strokeWidth={1.75} /></button>
    </div>
  {/if}

  {#if editable}
    <div
      class="image-caption"
      contenteditable="true"
      role="textbox"
      tabindex="0"
      aria-label="Image caption"
      data-placeholder="Add a caption…"
      onblur={onCaptionBlur}
      onkeydown={onCaptionKeydown}
    >{alt}</div>
  {:else if alt}
    <div class="image-caption">{alt}</div>
  {/if}
</NodeViewWrapper>

<style>
  /* .image-wrapper is the svelte-tiptap NodeViewWrapper element; its class
     is applied at runtime, so these must be :global (Svelte's scoped
     analyzer cannot see the externally-applied class). */
  :global(.image-wrapper) {
    margin: 0.75em 0;
    max-width: 100%;
  }
  :global(.image-wrapper.image-align-center) {
    text-align: center;
  }
  :global(.image-wrapper.image-align-right) {
    text-align: right;
  }
  .image-frame {
    position: relative;
    display: inline-block;
    max-width: 100%;
    line-height: 0;
  }
  :global(.image-wrapper[data-selected='true']) .image-frame {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 2px;
  }
  .image-frame img {
    width: 100%;
    height: auto;
    border-radius: var(--border-radius-sm);
    display: block;
  }
  .image-missing {
    padding: 1.5em;
    border: 1px dashed var(--color-border-primary);
    color: var(--color-text-secondary);
    border-radius: var(--border-radius-sm);
    line-height: normal;
  }
  .image-resize-handle {
    position: absolute;
    width: 12px;
    height: 12px;
    background: var(--color-border-focus);
    border: 2px solid var(--color-text-inverse);
    border-radius: 50%;
    cursor: ew-resize;
  }
  .image-resize-e {
    right: -6px;
    top: 50%;
    transform: translateY(-50%);
  }
  .image-resize-se {
    right: -6px;
    bottom: -6px;
    cursor: nwse-resize;
  }
  .image-toolbar {
    display: inline-flex;
    gap: 4px;
    margin-top: 6px;
    padding: 4px 6px;
    background: var(--color-surface-inverse);
    color: var(--color-text-inverse);
    border-radius: var(--border-radius-md);
  }
  .image-toolbar button {
    border: none;
    background: transparent;
    color: var(--color-text-inverse);
    cursor: pointer;
    font-size: 12px;
    padding: 2px 7px;
    border-radius: var(--border-radius-sm);
    line-height: 1.4;
  }
  .image-toolbar button.active {
    background: var(--color-primary);
  }
  .image-toolbar-danger:hover {
    background: var(--color-danger);
  }
  .image-toolbar-sep {
    width: 1px;
    margin: 2px 2px;
    background: var(--color-text-inverse);
    opacity: 0.3;
  }
  .image-caption {
    margin-top: 4px;
    font-size: 0.85em;
    font-style: italic;
    color: var(--color-text-secondary);
    outline: none;
  }
  .image-caption[contenteditable='true']:empty::before {
    content: attr(data-placeholder);
    opacity: 0.6;
  }
</style>
