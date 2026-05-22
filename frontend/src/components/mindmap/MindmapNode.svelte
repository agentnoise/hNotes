<script lang="ts">
  import { Handle, Position } from '@xyflow/svelte';
  import type { NodeProps, Node } from '@xyflow/svelte';
  import { toggleCollapse } from '@stores/mindmap.svelte';

  /** Data carried by each mindmap node (built in MindmapOverlay). */
  interface MindmapNodeData {
    label: string;
    icon: string;
    isDir: boolean;
    isRoot: boolean;
    hasChildren: boolean;
    collapsed: boolean;
    /** Dimmed when a hovered node's backlinks don't touch this node. */
    dimmed: boolean;
    [key: string]: unknown;
  }

  type MindmapNodeType = Node<MindmapNodeData>;
  let { id, data }: NodeProps<MindmapNodeType> = $props();

  // Svelte Flow has no node double-click event, so a folder toggles its own
  // children here. stopPropagation prevents the canvas zoom-on-double-click.
  function handleDblClick(e: MouseEvent): void {
    if (data.isDir && !data.isRoot) {
      e.stopPropagation();
      toggleCollapse(id);
    }
  }
</script>

<!-- Handles are hidden; they only anchor the tree/backlink edges. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="mm-node"
  class:mm-root={data.isRoot}
  class:mm-dir={data.isDir && !data.isRoot}
  class:mm-dimmed={data.dimmed}
  title={data.label}
  ondblclick={handleDblClick}
>
  <Handle type="target" position={Position.Top} class="mm-handle" />
  <Handle type="source" position={Position.Bottom} class="mm-handle" />
  <span class="mm-icon">{data.icon}</span>
  <span class="mm-label">{data.label}</span>
  {#if data.hasChildren}
    <span class="mm-toggle" aria-hidden="true">{data.collapsed ? '▸' : '▾'}</span>
  {/if}
</div>

<style>
  .mm-node {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 180px;
    padding: 6px 10px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 16px;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    font-size: 13px;
    line-height: 1.2;
    cursor: pointer;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    transition: opacity 0.12s ease, box-shadow 0.12s ease;
  }

  .mm-root {
    font-weight: 600;
    border-width: 2px;
    border-color: var(--color-primary, #6366f1);
    background: var(--color-surface-secondary, #f9fafb);
  }

  .mm-dir {
    background: var(--color-surface-secondary, #f9fafb);
  }

  .mm-dimmed {
    opacity: 0.25;
  }

  .mm-icon {
    flex: 0 0 auto;
    font-size: 14px;
  }

  .mm-label {
    flex: 1 1 auto;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .mm-toggle {
    flex: 0 0 auto;
    font-size: 10px;
    color: var(--color-text-secondary, #6b7280);
  }

  /* Hide the connection handles — edges still anchor to them. */
  :global(.mm-handle) {
    opacity: 0;
    pointer-events: none;
  }
</style>
