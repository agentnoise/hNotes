<script lang="ts">
  // StickyNode has no Handle components by design — sticky notes are standalone
  // annotations that cannot be connected to other nodes with edges.
  import { useSvelteFlow } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import { sanitizeCssColor } from '@utils/cssSafety';
  import { handleNodeKeydown, commitNodeEdit, shouldEnterEditing } from '@utils/nodeEditing';
  import type { DiagramNodeData } from '@app-types/index';
  import DiagramNodeToolbar from './DiagramNodeToolbar.svelte';

  type StickyNodeType = Node<DiagramNodeData>;
  let { id, data }: NodeProps<StickyNodeType> = $props();
  const { updateNodeData } = useSvelteFlow();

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
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="dg-node dg-node-sticky"
  style="background-color: {sanitizeCssColor(data.fill, 'var(--color-sticky-bg, #fef9c3)')}; {data.borderColor ? `border-color: ${sanitizeCssColor(data.borderColor, 'var(--color-border-primary, #e5e7eb)')}` : ''}"
  ondblclick={startEdit}
>
  <DiagramNodeToolbar {id} {data} />
  {#if editing}
    <input
      class="dg-node-input"
      type="text"
      bind:value={editText}
      onblur={commitEdit}
      onkeydown={(e) => handleNodeKeydown(e, editing, commitEdit)}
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

  .dg-node-input {
    min-width: 80px;
    text-align: left;
  }
</style>