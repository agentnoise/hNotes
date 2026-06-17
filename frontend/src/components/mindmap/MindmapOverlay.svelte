<script lang="ts">
  import {
    SvelteFlow,
    Background,
    Controls,
    MiniMap,
    type Node,
    type Edge,
  } from '@xyflow/svelte';
  import '@xyflow/svelte/dist/style.css';
  import MindmapNode from './MindmapNode.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { getCurrentMode } from '@stores/theme.svelte';
  import {
    closeMindmap,
    setHoveredId,
    getHoveredId,
    getBacklinkEdges,
    isBacklinksLoading,
    getCollapsed,
    getWorkspaceName,
  } from '@stores/mindmap.svelte';
  import {
    MINDMAP_ROOT_ID,
    buildMindmapGraph,
    computeRadialLayout,
  } from '@utils/mindmapLayout';
  import Brain from 'lucide-svelte/icons/brain';
  import X from 'lucide-svelte/icons/x';

  const nodeTypes = { mindmap: MindmapNode };

  const darkModes = ['dark', 'midnight-mint', 'ancient-bronze'];
  const colorMode = $derived(
    darkModes.includes(getCurrentMode()) ? 'dark' : 'light',
  ) as 'light' | 'dark';

  // Graph + radial positions, recomputed when the tree or collapsed set changes.
  const graph = $derived(buildMindmapGraph(getTree(), getWorkspaceName(), getCollapsed()));
  const posMap = $derived(
    new Map(computeRadialLayout(graph.nodes, graph.treeEdges).map((p) => [p.id, p])),
  );
  const presentIds = $derived(new Set(graph.nodes.map((n) => n.id)));

  // Nodes are rebuilt only on structural change (not on hover), so any manual
  // drag survives a hover. Bound to SvelteFlow for pan/zoom/drag.
  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);

  $effect(() => {
    const g = graph;
    const pm = posMap;
    nodes = g.nodes.map((n) => ({
      id: n.id,
      type: 'mindmap',
      position: pm.get(n.id) ?? { x: 0, y: 0 },
      data: {
        label: n.name,
        icon: n.icon,
        isDir: n.isDir,
        isRoot: n.id === MINDMAP_ROOT_ID,
        hasChildren: n.hasChildren,
        collapsed: n.collapsed,
        dimmed: false,
      },
    }));
  });

  // Edges recompute on hover so backlink connections can be highlighted.
  $effect(() => {
    const treeEdges = graph.treeEdges;
    const backlinks = getBacklinkEdges();
    const hovered = getHoveredId();
    const present = presentIds;

    const tree: Edge[] = treeEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      selectable: false,
      style: 'stroke: var(--mm-tree-edge); stroke-width: 1.5px;',
    }));

    const cross: Edge[] = backlinks
      .filter((e) => present.has(e.source) && present.has(e.target))
      .map((e) => {
        const touchesHover =
          hovered != null && (e.source === hovered || e.target === hovered);
        let style =
          'stroke: var(--mm-backlink-edge); stroke-dasharray: 6 4; stroke-width: 1.5px; opacity: 0.55;';
        if (hovered != null) {
          style = touchesHover
            ? 'stroke: var(--mm-backlink-edge-hover); stroke-dasharray: 6 4; stroke-width: 2.5px; opacity: 1;'
            : 'stroke: var(--mm-backlink-edge); stroke-dasharray: 6 4; stroke-width: 1.5px; opacity: 0.1;';
        }
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          selectable: false,
          animated: false,
          style,
        };
      });

    edges = [...cross, ...tree];
  });

  type NodeClickArg = { node: Node };

  function handleNodeClick({ node }: NodeClickArg): void {
    if (node.id === MINDMAP_ROOT_ID) return;
    const data = node.data as { isDir?: boolean };
    if (data.isDir) return; // folders toggle on double-click instead
    openTab(node.id);
    closeMindmap();
  }

  function handleNodeEnter({ node }: NodeClickArg): void {
    setHoveredId(node.id);
  }

  function handleNodeLeave(): void {
    setHoveredId(null);
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMindmap();
    }
  }

  const empty = $derived(graph.nodes.length <= 1);
  const loading = $derived(isBacklinksLoading());
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="mm-overlay"
  class:mm-dark={colorMode === 'dark'}
  role="dialog"
  aria-modal="true"
  aria-label="Workspace mindmap"
  onclick={(e) => {
    if (e.target === e.currentTarget) closeMindmap();
  }}
>
  <div class="mm-panel">
    <header class="mm-header">
      <span class="mm-title">
        <Brain size={16} strokeWidth={1.75} />
        {getWorkspaceName()} — Mindmap
      </span>
      <span class="mm-hint">
        {#if loading}Loading backlinks…{:else}Click a note to open · double-click a folder to expand/collapse{/if}
      </span>
      <button class="mm-close" onclick={closeMindmap} aria-label="Close mindmap">
        <X size={16} strokeWidth={2} />
      </button>
    </header>

    <div class="mm-canvas">
      {#if empty}
        <div class="mm-empty">This workspace has no notes yet.</div>
      {:else}
        <SvelteFlow
          bind:nodes
          bind:edges
          {nodeTypes}
          {colorMode}
          fitView
          nodesConnectable={false}
          onnodeclick={handleNodeClick}
          onnodepointerenter={handleNodeEnter}
          onnodepointerleave={handleNodeLeave}
        >
          <Background />
          <Controls />
          <MiniMap pannable zoomable />
        </SvelteFlow>
      {/if}
    </div>
  </div>
</div>

<style>
  .mm-overlay {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.5);
    /* Edge colors inherit into the SvelteFlow svg below. */
    --mm-tree-edge: #9ca3af;
    --mm-backlink-edge: #60a5fa;
    --mm-backlink-edge-hover: #2563eb;
  }

  .mm-overlay.mm-dark {
    --mm-tree-edge: #6b7280;
    --mm-backlink-edge: #3b82f6;
    --mm-backlink-edge-hover: #93c5fd;
  }

  .mm-panel {
    width: 92vw;
    height: 90vh;
    display: flex;
    flex-direction: column;
    background: var(--color-surface-primary);
    border-radius: 10px;
    overflow: hidden;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.35);
  }

  .mm-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
  }

  .mm-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .mm-hint {
    flex: 1 1 auto;
    font-size: 12px;
    color: var(--color-text-secondary);
  }

  .mm-close {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    cursor: pointer;
    color: var(--color-text-secondary);
    padding: 4px 8px;
    border-radius: 6px;
  }

  .mm-close:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .mm-canvas {
    flex: 1 1 auto;
    position: relative;
    min-height: 0;
  }

  .mm-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-text-secondary);
  }
</style>
