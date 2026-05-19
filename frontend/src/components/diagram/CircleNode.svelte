<script lang="ts">
  import { Handle, Position, useSvelteFlow } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import type { DiagramNodeData } from '@app-types/index';
  import { getEditingNodeId, stopEditing } from '@stores/diagramEdit.svelte';
  import DiagramNodeToolbar from './DiagramNodeToolbar.svelte';

  type CircleNodeType = Node<DiagramNodeData>;
  let { id, data }: NodeProps<CircleNodeType> = $props();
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
  class="dg-node dg-node-circle"
  style="background-color: {data.fill || 'var(--color-surface-primary, #ffffff)'}; border-color: {data.borderColor || 'var(--color-border-primary, #e5e7eb)'}"
  ondblclick={startEdit}
>
  <Handle type="target" position={Position.Top} />
  <Handle type="source" position={Position.Bottom} />
  <DiagramNodeToolbar {id} {data} />
  {#if editing}
    <input
      class="dg-node-input"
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
    width: 80px;
    height: 80px;
    padding: 8px;
    border: 1px solid;
    border-radius: 50%;
    font-size: 13px;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    position: relative;
    cursor: default;
  }

  .dg-node-label {
    user-select: none;
    color: var(--color-text-primary, #374151);
    word-break: break-word;
    max-width: 100%;
    overflow: hidden;
  }

  .dg-node-input {
    width: 100%;
    min-width: 40px;
    max-width: 70px;
    padding: 2px 4px;
    border: 1px solid var(--color-primary, #6366f1);
    border-radius: var(--border-radius-sm, 4px);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    font-size: 13px;
    font-family: inherit;
    text-align: center;
    outline: none;
  }
</style>