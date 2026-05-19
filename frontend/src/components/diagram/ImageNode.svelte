<script lang="ts">
  import { Handle, Position } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import type { DiagramNodeData } from '@app-types/index';
  import { getEditingNodeId, stopEditing } from '@stores/diagramEdit.svelte';
  import { getAssetUrl } from '@utils/assetUrls';
  import { getWorkspaceRoot } from '@stores/diagram.svelte';
  import DiagramNodeToolbar from './DiagramNodeToolbar.svelte';

  type ImageNodeType = Node<DiagramNodeData>;
  let { id, data }: NodeProps<ImageNodeType> = $props();

  let imgError = $state(false);

  $effect(() => {
    if (getEditingNodeId() === id) {
      stopEditing();
    }
  });

  function handleImgError(): void {
    imgError = true;
  }

  function handleImgLoad(): void {
    imgError = false;
  }

  $effect(() => {
    void data.src;
    imgError = false;
  });
</script>

<Handle type="target" position={Position.Top} />
<Handle type="source" position={Position.Bottom} />
<DiagramNodeToolbar {id} {data} />
<div
  class="dg-node dg-node-image"
  style="background-color: {data.fill || 'var(--color-surface-primary, #ffffff)'}; border-color: {data.borderColor || 'var(--color-border-primary, #e5e7eb)'}"
>
  {#if data.src && !imgError}
    <img
      class="dg-node-img"
      src={getAssetUrl(data.src, getWorkspaceRoot())}
      alt={data.label || 'Image'}
      onerror={handleImgError}
      onload={handleImgLoad}
    />
  {:else}
    <div class="dg-node-placeholder">
      <span class="dg-node-placeholder-icon">&#x1F5BC;</span>
      <span class="dg-node-placeholder-text">{imgError ? 'Image not found' : 'No image'}</span>
    </div>
  {/if}
  {#if data.label}
    <span class="dg-node-caption">{data.label}</span>
  {/if}
</div>

<style>
  .dg-node {
    width: 200px;
    padding: 4px;
    border: 1px solid;
    border-radius: var(--border-radius-md, 6px);
    font-size: 13px;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    position: relative;
    cursor: default;
    background-color: var(--color-surface-primary, #ffffff);
  }

  .dg-node-img {
    width: 100%;
    height: 150px;
    object-fit: contain;
    border-radius: 2px;
    display: block;
  }

  .dg-node-placeholder {
    width: 100%;
    height: 150px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    background: var(--color-surface-secondary, #f9fafb);
    border-radius: 2px;
  }

  .dg-node-placeholder-icon {
    font-size: 28px;
    line-height: 1;
  }

  .dg-node-placeholder-text {
    font-size: 11px;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .dg-node-caption {
    display: block;
    text-align: center;
    padding: 4px 6px 2px;
    color: var(--color-text-primary, #374151);
    user-select: none;
    word-break: break-word;
  }
</style>