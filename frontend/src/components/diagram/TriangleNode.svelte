<script lang="ts">
  import { Handle, Position, useSvelteFlow } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import type { DiagramNodeData } from '@app-types/index';
  import { getEditingNodeId, stopEditing } from '@stores/diagramEdit.svelte';
  import DiagramNodeToolbar from './DiagramNodeToolbar.svelte';

  type TriangleNodeType = Node<DiagramNodeData>;
  let { id, data }: NodeProps<TriangleNodeType> = $props();
  const { updateNodeData } = useSvelteFlow();

  let editing = $state(false);
  let editText = $state('');

  $effect(() => {
    if (getEditingNodeId() === id && !editing) {
      editText = data.label;
      editing = true;
    }
  });

  function startEdit(): void {
    editText = data.label;
    editing = true;
  }

  function commitEdit(): void {
    if (!editing) return;
    editing = false;
    stopEditing();
    const trimmed = editText.trim();
    if (trimmed && trimmed !== data.label) {
      updateNodeData(id, { label: trimmed });
    }
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (!editing) return;
    if (e.key === 'Escape') {
      editing = false;
      stopEditing();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commitEdit();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="dg-node dg-node-triangle"
  style="--dg-fill: {data.fill || 'var(--color-surface-primary, #ffffff)'}; --dg-border: {data.borderColor || 'var(--color-border-primary, #e5e7eb)'}"
  ondblclick={startEdit}
>
  <Handle type="target" position={Position.Top} />
  <Handle type="source" position={Position.Bottom} />
  <DiagramNodeToolbar {id} {data} />
  {#if editing}
    <input
      class="dg-node-input dg-node-input-triangle"
      type="text"
      bind:value={editText}
      onblur={commitEdit}
      onkeydown={handleKeydown}
    />
  {:else}
    <span class="dg-node-label">{data.label}</span>
  {/if}
</div>

<style>
  .dg-node {
    width: 120px;
    height: 100px;
    padding: 28px 8px 8px 8px;
    font-size: 13px;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    position: relative;
    clip-path: polygon(50% 0%, 0% 100%, 100% 100%);
    background-color: var(--dg-border);
    cursor: default;
  }

  .dg-node::before {
    content: '';
    position: absolute;
    inset: 0;
    clip-path: polygon(50% 2px, 2px calc(100% - 0px), calc(100% - 2px) calc(100% - 0px));
    background-color: var(--dg-fill);
  }

  .dg-node-label {
    user-select: none;
    color: var(--color-text-primary, #374151);
    word-break: break-word;
    position: relative;
    z-index: 1;
    max-width: 100%;
    overflow: hidden;
    padding-top: 10px;
  }

  .dg-node-input {
    width: 100%;
    min-width: 40px;
    max-width: 60px;
    padding: 2px 4px;
    border: 1px solid var(--color-primary, #6366f1);
    border-radius: var(--border-radius-sm, 4px);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    font-size: 13px;
    font-family: inherit;
    text-align: center;
    outline: none;
    position: relative;
    z-index: 1;
  }

  .dg-node-input-triangle {
    margin-top: 10px;
  }
</style>