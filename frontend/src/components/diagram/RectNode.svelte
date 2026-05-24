<script lang="ts">
  import { Handle, useSvelteFlow } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import { sanitizeCssColor } from '@utils/cssSafety';
  import { handleNodeKeydown, commitNodeEdit, shouldEnterEditing } from '@utils/nodeEditing';
  import { handlePositions, nodeOrientation } from '@utils/diagramOrientation';
  import type { DiagramNodeData } from '@app-types/index';
  import DiagramNodeToolbar from './DiagramNodeToolbar.svelte';

  type RectNodeType = Node<DiagramNodeData>;
  let { id, data }: NodeProps<RectNodeType> = $props();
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
  class="dg-node dg-node-rect"
  style="background-color: {sanitizeCssColor(data.fill, 'var(--color-surface-primary, #ffffff)')}; border-color: {sanitizeCssColor(data.borderColor, 'var(--color-border-primary, #e5e7eb)')}"
  ondblclick={startEdit}
>
  <!--
    Each visible side has a source and a target handle sharing the same id
    ("in" on the orientation-primary target side, "out" on the source side).
    The shared id is what makes Loose-mode connections render: Svelte Flow's
    edge renderer looks up the connection's sourceHandle in source-bounds
    only, even in Loose mode, so the connection's chosen handle-id must
    exist in BOTH bounds lists. Overlapping pairs with the same id give us
    that without changing where the dot appears.
    DOM order matters: targets render first (lower z-order), sources second
    so the click on the visible dot lands on the source handle and drag
    direction matches the resulting edge direction. The pair ordering also
    makes source-bounds[0] = the "out" handle and target-bounds[0] = the
    "in" handle, preserving how legacy edges (no sourceHandle/targetHandle
    id) route through the orientation-primary positions.
  -->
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
    min-width: 120px;
    min-height: 40px;
    padding: 8px 14px;
    border: 1px solid;
    border-radius: var(--border-radius-md, 6px);
    font-size: 13px;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    position: relative;
    cursor: default;
  }

  .dg-node-input {
    min-width: 60px;
  }
</style>