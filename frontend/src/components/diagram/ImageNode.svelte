<script lang="ts">
  import { Handle, useSvelteFlow } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import { sanitizeCssColor } from '@utils/cssSafety';
  import type { DiagramNodeData } from '@app-types/index';
  import { handleNodeKeydown, commitNodeEdit, shouldEnterEditing } from '@utils/nodeEditing';
  import { handlePositions, nodeOrientation } from '@utils/diagramOrientation';
  import { getAssetUrl } from '@utils/assetUrls';
  import { getWorkspaceRoot } from '@stores/diagram.svelte';
  import DiagramNodeToolbar from './DiagramNodeToolbar.svelte';

  type ImageNodeType = Node<DiagramNodeData>;
  let { id, data }: NodeProps<ImageNodeType> = $props();
  const { updateNodeData } = useSvelteFlow();

  const positions = $derived(handlePositions(nodeOrientation(data)));

  let imgError = $state(false);
  let editing = $state(false);
  let editText = $state('');

  $effect(() => {
    const { shouldEdit, label } = shouldEnterEditing(id, editing, data);
    if (shouldEdit) {
      editText = label;
      editing = true;
    }
  });

  function startEdit(): void {
    editText = data.label;
    editing = true;
  }

  function commitEdit(): void {
    const committed = commitNodeEdit(editing, editText, data, id, updateNodeData);
    if (committed) editing = false;
  }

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

<!-- Overlapping source+target with shared ids per side — see RectNode for the rationale. -->
<Handle id="in" type="target" position={positions.target} />
<Handle id="out" type="target" position={positions.source} />
<Handle id="out" type="source" position={positions.source} />
<Handle id="in" type="source" position={positions.target} />
<DiagramNodeToolbar {id} {data} />
<div
  class="dg-node dg-node-image"
  style="background-color: {sanitizeCssColor(data.fill, 'var(--color-surface-primary, #ffffff)')}; border-color: {sanitizeCssColor(data.borderColor, 'var(--color-border-primary, #e5e7eb)')}"
>
  {#if data.src && data.src.startsWith('.assets/') && !imgError}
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
  {#if editing}
    <input
      class="dg-node-input dg-node-caption-input"
      type="text"
      bind:value={editText}
      onblur={commitEdit}
      onkeydown={(e) => handleNodeKeydown(e, editing, commitEdit)}
    />
  {:else if data.label}
    <span class="dg-node-caption" ondblclick={startEdit}>{data.label}</span>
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
    cursor: text;
  }

  .dg-node-caption-input {
    text-align: center;
    padding: 4px 6px 2px;
  }
</style>