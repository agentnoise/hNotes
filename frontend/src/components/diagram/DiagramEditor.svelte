<script lang="ts">
  /**
   * Full-page node/edge diagram editor.
   *
   * Svelte Flow (`@xyflow/svelte` v1) is a native Svelte 5 component —
   * no React, no bridge. `nodes`/`edges` are bindable `$state.raw`
   * arrays; Svelte Flow mutates them in place for drag/connect/delete,
   * and we persist on change (debounced via the diagram store).
   */
  import { onMount, onDestroy } from 'svelte';
  import {
    SvelteFlow,
    Background,
    Controls,
    MiniMap,
    type Node,
    type Edge,
    type Viewport,
  } from '@xyflow/svelte';
  import '@xyflow/svelte/dist/style.css';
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
  } from '@stores/diagram.svelte';
  import { getCurrentMode } from '@stores/theme.svelte';

  interface Props {
    /** Full path including the .diagram extension. */
    path: string;
  }
  let { path }: Props = $props();

  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let viewport = $state.raw<Viewport>({ x: 0, y: 0, zoom: 1 });
  /** Suppresses change-driven saves until the initial load has populated state. */
  let ready = $state(false);
  let nodeSeq = 0;

  const loading = $derived(isLoading());
  const saving = $derived(isSaving());
  const dirty = $derived(isDirty());
  const error = $derived(getError());

  const displayName = $derived(
    (path.split('/').pop() ?? path).replace(/\.diagram$/, ''),
  );

  // hnotes has five built-in themes; Svelte Flow only understands light/dark.
  const darkModes = ['dark', 'midnight-mint', 'ancient-bronze'];
  const colorMode = $derived(
    darkModes.includes(getCurrentMode()) ? 'dark' : 'light',
  ) as 'light' | 'dark';

  function serialize(): string {
    return JSON.stringify({
      kind: 'diagram',
      version: 1,
      nodes,
      edges,
      viewport,
    });
  }

  function addNode(): void {
    nodeSeq += 1;
    const offset = 40 + (nodes.length % 8) * 30;
    nodes = [
      ...nodes,
      {
        id: `n${Date.now()}_${nodeSeq}`,
        position: { x: offset, y: offset },
        data: { label: `Node ${nodes.length + 1}` },
      },
    ];
  }

  function goBack(): void {
    window.history.back();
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
        if (Array.isArray(data.nodes)) nodes = data.nodes;
        if (Array.isArray(data.edges)) edges = data.edges;
        if (data.viewport) viewport = data.viewport;
      }
      ready = true;
    })();
    return () => {
      disposed = true;
    };
  });

  // Persist on any change once loaded. nodes/edges/viewport are reassigned
  // by Svelte Flow on drag/connect/delete, so this effect re-runs.
  $effect(() => {
    // Touch the tracked state so the effect subscribes to it.
    void nodes;
    void edges;
    void viewport;
    if (ready) scheduleSave(serialize());
  });

  onDestroy(() => {
    void flushSave();
    clearDiagram();
  });
</script>

<div class="dg-root">
  <header class="dg-header">
    <div class="dg-header-left">
      <button class="dg-btn" onclick={goBack} title="Back">← Back</button>
      <span class="dg-title">🔀 {displayName}</span>
    </div>
    <div class="dg-header-right">
      {#if saving}
        <span class="dg-status">Saving…</span>
      {:else if dirty}
        <span class="dg-status dg-status-dirty">Unsaved changes</span>
      {:else}
        <span class="dg-status">Saved</span>
      {/if}
    </div>
  </header>

  {#if loading}
    <div class="dg-message">Loading diagram…</div>
  {:else if error}
    <div class="dg-message dg-error">{error}</div>
  {:else}
    <div class="dg-body">
      <div class="dg-toolbar" role="toolbar" aria-label="Diagram tools">
        <button class="dg-tool" onclick={addNode} title="Add node">＋ Add node</button>
        <span class="dg-hint">Drag between node handles to connect · Delete key removes selection</span>
      </div>
      <div class="dg-canvas-wrap">
        <SvelteFlow bind:nodes bind:edges bind:viewport {colorMode} fitView>
          <Background />
          <Controls />
          <MiniMap />
        </SvelteFlow>
      </div>
    </div>
  {/if}
</div>

<style>
  .dg-root {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
  }
  .dg-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-secondary, #f9fafb);
  }
  .dg-header-left {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .dg-title {
    font-weight: 600;
  }
  .dg-status {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
  }
  .dg-status-dirty {
    color: var(--color-warning, #d97706);
  }
  .dg-btn,
  .dg-tool {
    padding: 4px 10px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    font-size: 13px;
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
    gap: 10px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    flex-wrap: wrap;
  }
  .dg-canvas-wrap {
    flex: 1;
    min-height: 0;
    position: relative;
  }
</style>
