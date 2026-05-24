<script lang="ts">
  import { Handle, useSvelteFlow } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import { sanitizeCssColor } from '@utils/cssSafety';
  import { handleNodeKeydown, commitNodeEdit, shouldEnterEditing } from '@utils/nodeEditing';
  import { handlePositions, nodeOrientation } from '@utils/diagramOrientation';
  import type { DiagramNodeData } from '@app-types/index';
  import DiagramNodeToolbar from './DiagramNodeToolbar.svelte';

  type CircleNodeType = Node<DiagramNodeData>;
  let { id, data }: NodeProps<CircleNodeType> = $props();
  const { updateNodeData } = useSvelteFlow();

  const positions = $derived(handlePositions(nodeOrientation(data)));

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
  class="dg-node dg-node-circle"
  style="background-color: {sanitizeCssColor(data.fill, 'var(--color-surface-primary, #ffffff)')}; border-color: {sanitizeCssColor(data.borderColor, 'var(--color-border-primary, #e5e7eb)')}"
  ondblclick={startEdit}
>
  <!-- Overlapping source+target with shared ids per side — see RectNode for the rationale. -->
  <Handle id="in" type="target" position={positions.target} />
  <Handle id="out" type="target" position={positions.source} />
  <Handle id="out" type="source" position={positions.source} />
  <Handle id="in" type="source" position={positions.target} />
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
    max-width: 100%;
    overflow: hidden;
  }

  .dg-node-input {
    min-width: 40px;
    max-width: 70px;
  }
</style>