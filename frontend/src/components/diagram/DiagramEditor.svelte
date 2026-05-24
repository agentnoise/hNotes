<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import {
    SvelteFlow,
    Background,
    Controls,
    MiniMap,
    ConnectionMode,
    type Node,
    type Edge,
    type Viewport,
  } from '@xyflow/svelte';
  import '@xyflow/svelte/dist/style.css';
  import RectNode from './RectNode.svelte';
  import CircleNode from './CircleNode.svelte';
  import TriangleNode from './TriangleNode.svelte';
  import StickyNode from './StickyNode.svelte';
  import ImageNode from './ImageNode.svelte';
  import AssetPickerModal from '../AssetPickerModal.svelte';
  import {
    loadDiagram,
    scheduleSave,
    flushSave,
    clearDiagram,
    isLoading,
    isSaving,
    isDirty,
    getError,
    getCurrentData,
    getWorkspaceRoot,
  } from '@stores/diagram.svelte';
  import { getCurrentMode } from '@stores/theme.svelte';
  import { startEditing, stopEditing, getEditingNodeId } from '@stores/diagramEdit.svelte';
  import type { DiagramNodeData } from '@app-types/index';

  const nodeTypes = {
    rect: RectNode,
    circle: CircleNode,
    triangle: TriangleNode,
    sticky: StickyNode,
    image: ImageNode,
  };

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let viewport = $state.raw<Viewport>({ x: 0, y: 0, zoom: 1 });
  let ready = $state(false);
  let nodeSeq = 0;
  let imagePickerOpen = $state(false);

  const loading = $derived(isLoading());
  const saving = $derived(isSaving());
  const dirty = $derived(isDirty());
  const error = $derived(getError());

  const darkModes = ['dark', 'midnight-mint', 'ancient-bronze'];
  const colorMode = $derived(
    darkModes.includes(getCurrentMode()) ? 'dark' : 'light',
  ) as 'light' | 'dark';

  function serialize(): string {
    if (!ready) return '';
    return JSON.stringify({
      kind: 'diagram',
      version: 1,
      nodes,
      edges,
      viewport,
    });
  }

  function addNode(kind?: string): void {
    nodeSeq += 1;
    const offset = 40 + (nodes.length % 8) * 30;
    const nodeKind = kind || 'rect';
    nodes = [
      ...nodes,
      {
        id: `n${Date.now()}_${nodeSeq}`,
        type: nodeKind,
        position: { x: offset, y: offset },
        data: { label: `Node ${nodes.length + 1}`, kind: nodeKind } as DiagramNodeData,
      },
    ];
  }

  function addImageNode(src: string): void {
    if (!src.startsWith('.assets/')) return;
    nodeSeq += 1;
    const offset = 40 + (nodes.length % 8) * 30;
    nodes = [
      ...nodes,
      {
        id: `n${Date.now()}_${nodeSeq}`,
        type: 'image',
        position: { x: offset, y: offset },
        data: { label: '', kind: 'image', src } as DiagramNodeData,
      },
    ];
  }

  function handleImageSelect(path: string): void {
    addImageNode(path);
    imagePickerOpen = false;
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && getEditingNodeId()) {
      stopEditing();
      return;
    }
    if (e.key === 'Enter' && !getEditingNodeId()) {
      const selected = nodes.filter((n) => (n as Node & { selected?: boolean }).selected);
      if (selected.length === 1) {
        e.preventDefault();
        startEditing(selected[0].id);
      }
    }
  }

  onMount(() => {
    let disposed = false;
    (async () => {
      await loadDiagram(path);
      if (disposed) return;
      const data = getCurrentData() as
        | { nodes?: Node[]; edges?: Edge[]; viewport?: Viewport }
        | null;
      if (data) {
        if (Array.isArray(data.nodes)) {
          nodes = data.nodes.map((n) => {
            const d = n.data as DiagramNodeData;
            const kind = d?.kind || 'rect';
            return {
              ...n,
              type: kind,
              data: {
                label: d?.label ?? 'Node',
                kind,
                fill: d?.fill || undefined,
                borderColor: d?.borderColor || undefined,
                src: d?.src || undefined,
              } as DiagramNodeData,
            };
          });
        }
        if (Array.isArray(data.edges)) edges = data.edges;
        if (data.viewport) viewport = data.viewport;
      }
      ready = true;
    })();
    return () => {
      disposed = true;
    };
  });

  $effect(() => {
    void nodes;
    void edges;
    void viewport;
    if (ready) scheduleSave(serialize());
  });

  onDestroy(() => {
    void flushSave();
    clearDiagram();
    stopEditing();
  });
</script>

<div class="dg-root" onkeydown={handleKeydown}>
  {#if loading}
    <div class="dg-message">Loading diagram…</div>
  {:else if error}
    <div class="dg-message dg-error">{error}</div>
  {:else}
    <div class="dg-body">
      <div class="dg-toolbar" role="toolbar" aria-label="Diagram tools">
        <button class="dg-tool" onclick={() => addNode('rect')} title="Add rectangle node">▭ Rect</button>
        <button class="dg-tool" onclick={() => addNode('circle')} title="Add circle node">◯ Circle</button>
        <button class="dg-tool" onclick={() => addNode('triangle')} title="Add triangle node">△ Triangle</button>
        <button class="dg-tool" onclick={() => addNode('sticky')} title="Add sticky note">🗒 Sticky</button>
        <button class="dg-tool" onclick={() => imagePickerOpen = true} title="Add image node">🖼 Image</button>
        <span class="dg-sep"></span>
        <span class="dg-hint">Drag between handles to connect · Double-click to edit label · Delete key removes selection</span>
        <span class="dg-status-sep">
          {#if saving}
            <span class="dg-status">Saving…</span>
          {:else if dirty}
            <span class="dg-status dg-status-dirty">Unsaved changes</span>
          {:else}
            <span class="dg-status">Saved</span>
          {/if}
        </span>
      </div>
      <div class="dg-canvas-wrap">
        <!--
          Loose lets any handle connect to any. The default (Strict) only
          allows source→target, which broke cross-orientation drags: a
          horizontal node's left side is a target and a vertical node's
          top is also a target, so target→target failed. Edge direction
          still follows the FROM handle's type — drag from a source-typed
          handle and the arrow points the way you dragged; drag from a
          target-typed handle and you get an incoming edge, which is the
          natural way to express "I want a connection arriving here."
        -->
        <SvelteFlow
          bind:nodes
          bind:edges
          bind:viewport
          {colorMode}
          {nodeTypes}
          fitView
          connectionMode={ConnectionMode.Loose}
        >
          <Background />
          <Controls />
          <MiniMap />
        </SvelteFlow>
      </div>
    </div>
  {/if}
  <AssetPickerModal
    isOpen={imagePickerOpen}
    onClose={() => imagePickerOpen = false}
    title="Add image node"
    description="Upload a new image or pick one from the workspace to add as a diagram node."
    workspaceRoot={getWorkspaceRoot()}
    defaultTab="upload"
    showPathInput={false}
    showCaption={false}
    showPreviewStatus={false}
    previewObjectFit="contain"
    submitLabel="Add"
    showRemove={false}
    autoUploadSubmit={false}
    onSubmit={handleImageSelect}
  />
</div>

<style>
  .dg-root {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
  }
  .dg-status {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
  }
  .dg-status-dirty {
    color: var(--color-warning, #d97706);
  }
  .dg-status-sep {
    margin-left: auto;
    display: flex;
    align-items: center;
  }
  .dg-tool {
    padding: 4px 10px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    font-size: 13px;
    line-height: 1;
  }
  .dg-tool:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }
  .dg-tool-active {
    background: var(--color-surface-active, #eff6ff);
    border-color: var(--color-primary, #6366f1);
  }
  .dg-sep {
    width: 1px;
    height: 20px;
    background: var(--color-border-primary, #e5e7eb);
  }
  .dg-hint {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
  }
  .dg-message {
    padding: 24px;
    text-align: center;
    color: var(--color-text-secondary, #6b7280);
  }
  .dg-error {
    color: var(--color-danger, #dc2626);
  }
  .dg-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .dg-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    flex-wrap: wrap;
  }
  .dg-canvas-wrap {
    flex: 1;
    min-height: 0;
    position: relative;
  }

  /* Off-axis handles on every node are present in the DOM but hidden at
     rest — they're the drop targets that make cross-orientation
     connections possible. We light them up on three signals:
       - the user hovers the node          → see what's connectable
       - a connection drag is in flight    → see where you can drop
       - this handle is the live drop target (connecting{to,from})
     Svelte Flow toggles `connectionindicator` on every connectable
     handle while a drag is active, so it doubles as the global signal. */
  :global(.svelte-flow__handle.dg-alt-handle) {
    opacity: 0;
    transition: opacity 0.15s ease;
    pointer-events: auto;
  }
  :global(.svelte-flow__node:hover .svelte-flow__handle.dg-alt-handle),
  :global(.svelte-flow__handle.dg-alt-handle.connectionindicator),
  :global(.svelte-flow__handle.dg-alt-handle.connectingto),
  :global(.svelte-flow__handle.dg-alt-handle.connectingfrom) {
    opacity: 0.6;
  }
  :global(.svelte-flow__handle.dg-alt-handle.connectingto) {
    opacity: 1;
  }
</style>