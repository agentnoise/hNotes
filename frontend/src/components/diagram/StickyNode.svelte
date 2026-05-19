<script lang="ts">
  import { useSvelteFlow } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import type { DiagramNodeData } from '@app-types/index';
  import { getEditingNodeId, stopEditing } from '@stores/diagramEdit.svelte';
  import DiagramNodeToolbar from './DiagramNodeToolbar.svelte';

  type StickyNodeType = Node<DiagramNodeData>;
  let { id, data }: NodeProps<StickyNodeType> = $props();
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
  class="dg-node dg-node-sticky"
  style="background-color: {data.fill || 'var(--color-sticky-bg, #fef9c3)'}; {data.borderColor ? `border-color: ${data.borderColor}` : ''}"
  ondblclick={startEdit}
>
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
    min-width: 140px;
    min-height: 60px;
    padding: 10px 14px;
    border: 1px solid transparent;
    box-shadow: 2px 2px 6px rgba(0, 0, 0, 0.12);
    font-size: 13px;
    display: flex;
    align-items: flex-start;
    justify-content: flex-start;
    text-align: left;
    position: relative;
    border-radius: 2px;
    cursor: default;
  }

  .dg-node-label {
    user-select: none;
    color: var(--color-text-primary, #374151);
    word-break: break-word;
  }

  .dg-node-input {
    width: 100%;
    min-width: 80px;
    padding: 2px 4px;
    border: 1px solid var(--color-primary, #6366f1);
    border-radius: var(--border-radius-sm, 4px);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    font-size: 13px;
    font-family: inherit;
    text-align: left;
    outline: none;
  }
</style>