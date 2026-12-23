<script lang="ts">
  /**
   * §66 Global Graph View — full-screen overlay.
   *
   * Renders the vault-wide wikilink graph on a <canvas> with a force-directed
   * layout (velocity-Verlet sim from @utils/globalGraph). A generated, view-only
   * surface — pan/zoom + click-to-open + hover-to-highlight, no editing.
   */
  import GraphMap, { type GraphLook } from '@components/graph/GraphMap.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { isDarkNow } from '@stores/theme.svelte';
  import {
    closeGraph,
    rebuild,
    isLoading,
    getGraphData,
    getFolders,
    getTags,
    getFolderFilter,
    setFolderFilter,
    getTagFilter,
    setTagFilter,
    getHideOrphans,
    setHideOrphans,
    getSearch,
    setSearch,
    getFocusId,
    setFocusId,
    getFocusDepth,
    setFocusDepth,
  } from '@stores/globalGraph.svelte';
  import { visibleGraph, DEFAULT_FORCE_PARAMS, type ForceParams } from '@utils/globalGraph';
  import Waypoints from 'lucide-svelte/icons/waypoints';
  import X from 'lucide-svelte/icons/x';
  import RotateCw from 'lucide-svelte/icons/rotate-cw';

  const isDark = $derived(isDarkNow());

  const loading = $derived(isLoading());

  /** Adjustable force knobs (start from the shared defaults). */
  let repulsion = $state(DEFAULT_FORCE_PARAMS.repulsion);
  let linkDistance = $state(DEFAULT_FORCE_PARAMS.linkDistance);
  const params = $derived<ForceParams>({
    ...DEFAULT_FORCE_PARAMS,
    repulsion,
    linkDistance,
  });

  /** What is left after the local graph and the filters. */
  const visible = $derived(
    visibleGraph(getGraphData(), {
      focus: getFocusId(),
      depth: getFocusDepth(),
      folder: getFolderFilter(),
      tag: getTagFilter(),
      hideOrphans: getHideOrphans(),
    }),
  );

  const look = $derived<GraphLook>({
    edge: isDark ? 'rgba(148,163,184,0.28)' : 'rgba(100,116,139,0.35)',
    edgeOn: isDark ? '#60a5fa' : '#2563eb',
    node: isDark ? '#64748b' : '#94a3b8',
    nodeOn: isDark ? '#93c5fd' : '#2563eb',
    match: '#f59e0b',
    name: isDark ? '#e2e8f0' : '#1e293b',
  });

  function openNote(id: string): void {
    openTab(id, { preview: true });
    closeGraph();
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeGraph();
    }
  }

  const empty = $derived(!loading && visible.nodes.length === 0);
  const focusName = $derived.by(() => {
    const id = getFocusId();
    if (!id) return null;
    return getGraphData().nodes.find((n) => n.id === id)?.name ?? null;
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="gg-overlay"
  role="dialog"
  aria-modal="true"
  aria-label="Global graph"
  onclick={(e) => {
    if (e.target === e.currentTarget) closeGraph();
  }}
>
  <div class="gg-panel">
    <header class="gg-header">
      <span class="gg-title">
        <Waypoints size={16} strokeWidth={1.75} />
        Global Graph
      </span>
      <span class="gg-hint">
        {#if loading}Building graph…{:else}Click a node to open · double-click for local graph · scroll to zoom{/if}
      </span>
      <button class="gg-icon-btn" onclick={() => rebuild()} title="Rebuild graph" aria-label="Rebuild graph">
        <RotateCw size={15} strokeWidth={2} />
      </button>
      <button class="gg-icon-btn" onclick={closeGraph} aria-label="Close graph">
        <X size={16} strokeWidth={2} />
      </button>
    </header>

    <div class="gg-body">
      <aside class="gg-controls">
        {#if focusName}
          <div class="gg-focus">
            <span class="gg-focus-label">Local graph: <strong>{focusName}</strong></span>
            <button class="gg-link" onclick={() => setFocusId(null)}>show whole vault</button>
            <label class="gg-field">
              Depth: {getFocusDepth()}
              <input
                type="range"
                min="1"
                max="5"
                step="1"
                value={getFocusDepth()}
                oninput={(e) => setFocusDepth(+e.currentTarget.value)}
              />
            </label>
          </div>
        {/if}

        <label class="gg-field">
          Search
          <input
            type="text"
            placeholder="Highlight notes…"
            value={getSearch()}
            oninput={(e) => setSearch(e.currentTarget.value)}
          />
        </label>

        <label class="gg-field">
          Folder
          <select value={getFolderFilter()} onchange={(e) => setFolderFilter(e.currentTarget.value)}>
            <option value="">All folders</option>
            {#each getFolders() as f (f)}
              <option value={f}>{f}</option>
            {/each}
          </select>
        </label>

        <label class="gg-field">
          Tag
          <select value={getTagFilter()} onchange={(e) => setTagFilter(e.currentTarget.value)}>
            <option value="">All tags</option>
            {#each getTags() as t (t)}
              <option value={t}>#{t}</option>
            {/each}
          </select>
        </label>

        <label class="gg-check">
          <input
            type="checkbox"
            checked={getHideOrphans()}
            onchange={(e) => setHideOrphans(e.currentTarget.checked)}
          />
          Hide orphans
        </label>

        <hr class="gg-sep" />

        <label class="gg-field">
          Repulsion: {repulsion}
          <input type="range" min="400" max="6000" step="100" bind:value={repulsion} />
        </label>
        <label class="gg-field">
          Link distance: {linkDistance}
          <input type="range" min="30" max="220" step="10" bind:value={linkDistance} />
        </label>

        <div class="gg-count">
          {visible.nodes.length} notes · {visible.edges.length} links
        </div>
      </aside>

      <div class="gg-canvas-wrap">
        {#if empty}
          <div class="gg-empty">
            {getGraphData().nodes.length === 0
              ? 'This workspace has no notes yet.'
              : 'No notes match the current filters.'}
          </div>
        {/if}
        <GraphMap graph={visible} {params} {look} search={getSearch()} onOpen={openNote} onFocus={setFocusId} />
      </div>
    </div>
  </div>
</div>

<style>
  .gg-overlay {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.5);
  }
  .gg-panel {
    width: 92vw;
    height: 90vh;
    display: flex;
    flex-direction: column;
    background: var(--color-surface-primary);
    border-radius: 10px;
    overflow: hidden;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.35);
  }
  .gg-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
  }
  .gg-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--color-text-primary);
  }
  .gg-hint {
    flex: 1 1 auto;
    font-size: 12px;
    color: var(--color-text-secondary);
  }
  .gg-icon-btn {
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
  .gg-icon-btn:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }
  .gg-body {
    flex: 1 1 auto;
    display: flex;
    min-height: 0;
  }
  .gg-controls {
    flex: 0 0 220px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-right: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
    overflow-y: auto;
  }
  .gg-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--color-text-secondary);
  }
  .gg-field input[type='text'],
  .gg-field select {
    width: 100%;
    box-sizing: border-box;
    padding: 5px 7px;
    border: 1px solid var(--color-border-primary);
    border-radius: 5px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 13px;
  }
  .gg-field input[type='range'] {
    width: 100%;
  }
  .gg-check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--color-text-primary);
    cursor: pointer;
  }
  .gg-sep {
    border: none;
    border-top: 1px solid var(--color-border-primary);
    margin: 2px 0;
  }
  .gg-focus {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border: 1px solid var(--color-interactive);
    border-radius: 6px;
    background: var(--color-surface-primary);
    font-size: 12px;
    color: var(--color-text-secondary);
  }
  .gg-focus-label strong {
    color: var(--color-text-primary);
  }
  .gg-link {
    align-self: flex-start;
    background: none;
    border: none;
    padding: 0;
    color: var(--color-interactive);
    text-decoration: underline;
    cursor: pointer;
    font-size: 12px;
  }
  .gg-count {
    margin-top: auto;
    font-size: 11px;
    color: var(--color-text-tertiary);
    font-family: var(--font-mono);
  }
  .gg-canvas-wrap {
    flex: 1 1 auto;
    position: relative;
    min-height: 0;
    min-width: 0;
    background: var(--color-surface-primary);
  }
  .gg-empty {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--color-text-secondary);
    pointer-events: none;
  }
</style>
