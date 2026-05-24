<script lang="ts">
  import { NodeToolbar, Position } from '@xyflow/svelte';
  import { useSvelteFlow, useUpdateNodeInternals } from '@xyflow/svelte';
  import { sanitizeCssColor } from '@utils/cssSafety';
  import { isValidCssColor } from '@utils/cssSafety';
  import type { DiagramNodeData } from '@app-types/index';

  // Color palette for diagram node fill/border pickers.
  // These are diagram-specific data values (not theme tokens) because
  // they are stored in diagram JSON and must round-trip reliably.
  const PALETTE = [
    '#ffffff',
    '#e5e7eb',
    '#9ca3af',
    '#374151',
    '#6366f1',
    '#dc2626',
    '#16a34a',
    '#d97706',
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#14b8a6',
  ];

  interface Props {
    id: string;
    data: DiagramNodeData;
  }

  let { id, data }: Props = $props();
  const { updateNodeData, updateNode, deleteElements } = useSvelteFlow();
  // Required after handle positions move — Svelte Flow caches each node's
  // handle bounds for edge routing and won't re-measure on its own when a
  // Handle's `position` prop changes. Without this, the dot moves visually
  // but new connections still snap to the original side.
  const updateNodeInternals = useUpdateNodeInternals();

  let showFillPicker = $state(false);
  let showBorderPicker = $state(false);

  // Orientation only changes anything for nodes that have handles. Sticky
  // notes don't, so the toggle is a no-op for them and we hide it below.
  const orientation = $derived(data.orientation === 'horizontal' ? 'horizontal' : 'vertical');
  const showOrientation = $derived(data.kind !== 'sticky');

  function setShape(kind: string): void {
    updateNodeData(id, { kind: kind as DiagramNodeData['kind'] });
    updateNode(id, { type: kind }, { replace: false });
  }

  function setOrientation(next: 'vertical' | 'horizontal'): void {
    updateNodeData(id, { orientation: next });
    // Flush the cached handle bounds so subsequent connections (and any
    // edges already attached) align to the new side.
    updateNodeInternals(id);
  }

  function setFill(color: string | undefined): void {
    updateNodeData(id, { fill: color && isValidCssColor(color) ? color : undefined });
    showFillPicker = false;
  }

  function setBorderColor(color: string | undefined): void {
    updateNodeData(id, { borderColor: color && isValidCssColor(color) ? color : undefined });
    showBorderPicker = false;
  }

  function handleDelete(): void {
    deleteElements({ nodes: [{ id }] });
  }
</script>

<NodeToolbar position={Position.Top} align="center">
  <div class="dg-toolbar-popup">
    <div class="dg-toolbar-section">
      <button class="dg-shape-btn" class:dg-shape-active={data.kind === 'rect' || !data.kind} onclick={() => setShape('rect')} title="Rectangle">▭</button>
      <button class="dg-shape-btn" class:dg-shape-active={data.kind === 'circle'} onclick={() => setShape('circle')} title="Circle">◯</button>
      <button class="dg-shape-btn" class:dg-shape-active={data.kind === 'triangle'} onclick={() => setShape('triangle')} title="Triangle">△</button>
      <button class="dg-shape-btn" class:dg-shape-active={data.kind === 'sticky'} onclick={() => setShape('sticky')} title="Sticky note">🗒</button>
      <button class="dg-shape-btn" class:dg-shape-active={data.kind === 'image'} onclick={() => setShape('image')} title="Image">🖼</button>
    </div>
    {#if showOrientation}
      <div class="dg-toolbar-divider"></div>
      <div class="dg-toolbar-section" aria-label="Handle orientation">
        <button
          class="dg-shape-btn"
          class:dg-shape-active={orientation === 'vertical'}
          onclick={() => setOrientation('vertical')}
          title="Vertical handles (top → bottom)"
          aria-label="Vertical handles"
          aria-pressed={orientation === 'vertical'}
        >↕</button>
        <button
          class="dg-shape-btn"
          class:dg-shape-active={orientation === 'horizontal'}
          onclick={() => setOrientation('horizontal')}
          title="Horizontal handles (left → right)"
          aria-label="Horizontal handles"
          aria-pressed={orientation === 'horizontal'}
        >↔</button>
      </div>
    {/if}
    <div class="dg-toolbar-divider"></div>
    <div class="dg-toolbar-section">
      <button class="dg-color-btn-wrapper" onclick={() => { showBorderPicker = false; showFillPicker = !showFillPicker; }} title="Fill color">
        <span class="dg-color-swatch" style="background-color: {sanitizeCssColor(data.fill, 'transparent')}"></span>
        <span class="dg-color-label">Fill</span>
      </button>
      <button class="dg-color-btn-wrapper" onclick={() => { showFillPicker = false; showBorderPicker = !showBorderPicker; }} title="Border color">
        <span class="dg-color-swatch" style="background-color: {sanitizeCssColor(data.borderColor, 'transparent')}; border: 2px solid var(--color-border-primary, #e5e7eb)"></span>
        <span class="dg-color-label">Border</span>
      </button>
    </div>
    <div class="dg-toolbar-divider"></div>
    <button class="dg-delete-btn" onclick={handleDelete} title="Delete node">✕</button>
  </div>
  {#if showFillPicker}
    <div class="dg-color-popup">
      <button class="dg-color-option dg-color-none" onclick={() => setFill(undefined)}>None</button>
      {#each PALETTE as color}
        <button class="dg-color-option" style="background-color: {color}" onclick={() => setFill(color)}></button>
      {/each}
    </div>
  {/if}
  {#if showBorderPicker}
    <div class="dg-color-popup">
      <button class="dg-color-option dg-color-none" onclick={() => setBorderColor(undefined)}>None</button>
      {#each PALETTE as color}
        <button class="dg-color-option" style="background-color: {color}" onclick={() => setBorderColor(color)}></button>
      {/each}
    </div>
  {/if}
</NodeToolbar>

<style>
  .dg-toolbar-popup {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md, 6px);
    box-shadow: var(--shadow-dropdown, 0 2px 8px rgba(0, 0, 0, 0.15));
    z-index: var(--z-index-dropdown, 50);
  }

  .dg-toolbar-section {
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .dg-toolbar-divider {
    width: 1px;
    height: 20px;
    background: var(--color-border-primary, #e5e7eb);
  }

  .dg-shape-btn {
    padding: 4px 6px;
    border: 1px solid transparent;
    border-radius: var(--border-radius-sm, 4px);
    background: transparent;
    color: var(--color-text-secondary, #6b7280);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
  }

  .dg-shape-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .dg-shape-active {
    background: var(--color-surface-active, #eff6ff);
    border-color: var(--color-primary, #6366f1);
    color: var(--color-text-primary, #374151);
  }

  .dg-color-btn-wrapper {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    border: 1px solid transparent;
    border-radius: var(--border-radius-sm, 4px);
    background: transparent;
    cursor: pointer;
    color: var(--color-text-secondary, #6b7280);
    font-size: 11px;
  }

  .dg-color-btn-wrapper:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .dg-color-swatch {
    display: inline-block;
    width: 14px;
    height: 14px;
    border-radius: 2px;
    border: 1px solid var(--color-border-secondary, #d1d5db);
  }

  .dg-color-label {
    font-size: 11px;
  }

  .dg-delete-btn {
    padding: 4px 7px;
    border: 1px solid transparent;
    border-radius: var(--border-radius-sm, 4px);
    background: transparent;
    color: var(--color-danger, #dc2626);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
  }

  .dg-delete-btn:hover {
    background: var(--color-danger, #dc2626);
    color: white;
  }

  .dg-color-popup {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 6px;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md, 6px);
    box-shadow: var(--shadow-dropdown, 0 2px 8px rgba(0, 0, 0, 0.15));
    z-index: var(--z-index-dropdown, 50);
    margin-top: 4px;
    width: 180px;
  }

  .dg-color-option {
    width: 22px;
    height: 22px;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: 3px;
    cursor: pointer;
    padding: 0;
  }

  .dg-color-option:hover {
    transform: scale(1.15);
    border-color: var(--color-primary, #6366f1);
  }

  .dg-color-none {
    background: var(--color-surface-primary, #ffffff);
    font-size: 9px;
    color: var(--color-text-tertiary, #9ca3af);
    display: flex;
    align-items: center;
    justify-content: center;
    width: auto;
    padding: 0 4px;
  }
</style>