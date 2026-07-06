<script lang="ts">
  /**
   * §66 Global Graph View — full-screen overlay.
   *
   * Renders the vault-wide wikilink graph on a <canvas> with a force-directed
   * layout (velocity-Verlet sim from @utils/globalGraph). Distinct from the
   * per-note radial mindmap (§34, Svelte Flow): this is a generated, view-only
   * surface — pan/zoom + click-to-open + hover-to-highlight, no editing.
   */
  import { onMount, onDestroy } from 'svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { getCurrentMode } from '@stores/theme.svelte';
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
  import {
    seedLayout,
    stepForces,
    isOrphan,
    localSubgraph,
    buildAdjacency,
    DEFAULT_FORCE_PARAMS,
    type GraphNode,
    type GraphData,
    type ForceParams,
  } from '@utils/globalGraph';
  import Waypoints from 'lucide-svelte/icons/waypoints';
  import X from 'lucide-svelte/icons/x';
  import RotateCw from 'lucide-svelte/icons/rotate-cw';

  const darkModes = ['dark', 'midnight-mint', 'ancient-bronze'];
  const isDark = $derived(darkModes.includes(getCurrentMode()));

  const loading = $derived(isLoading());

  /** Adjustable force knobs (start from the shared defaults). */
  let repulsion = $state(DEFAULT_FORCE_PARAMS.repulsion);
  let linkDistance = $state(DEFAULT_FORCE_PARAMS.linkDistance);
  const params = $derived<ForceParams>({
    ...DEFAULT_FORCE_PARAMS,
    repulsion,
    linkDistance,
  });

  /**
   * The visible graph after applying local-graph focus + folder/tag/orphan
   * filters. Node objects here are the store's originals; the sim works on a
   * separate live copy (`simNodes`) so filtering never disturbs positions.
   */
  const visible = $derived.by<GraphData>(() => {
    const data = getGraphData();
    const focus = getFocusId();
    let g: GraphData =
      focus && data.nodes.some((n) => n.id === focus)
        ? localSubgraph(data, focus, getFocusDepth())
        : data;

    const folder = getFolderFilter();
    const tag = getTagFilter();
    const orphans = getHideOrphans();
    let nodes = g.nodes;
    if (folder) nodes = nodes.filter((n) => n.folder === folder);
    if (tag) nodes = nodes.filter((n) => n.tags.includes(tag));
    if (orphans) nodes = nodes.filter((n) => !isOrphan(n));

    const keep = new Set(nodes.map((n) => n.id));
    const edges = g.edges.filter((e) => keep.has(e.source) && keep.has(e.target));
    return { nodes, edges };
  });

  const searchLower = $derived(getSearch().trim().toLowerCase());

  // --- Simulation state (mutated live; not reactive on purpose) ---------------
  let simNodes: GraphNode[] = [];
  let simEdges = $state.raw<GraphData['edges']>([]);
  let adjacency = new Map<string, Set<string>>();
  /** Persisted positions so nodes keep their place across filter changes. */
  const posCache = new Map<string, { x: number; y: number; vx: number; vy: number }>();
  let alpha = 1; // simulation "temperature"; decays as it settles
  let didInitialFit = false;
  let lastSig = ''; // signature of the current node set, to detect changes

  // --- View transform (world → screen) ----------------------------------------
  let scale = 1;
  let tx = 0;
  let ty = 0;

  // --- Interaction state ------------------------------------------------------
  let hoverId: string | null = null;
  let draggingNode: GraphNode | null = null;
  let panning = false;
  let lastPX = 0;
  let lastPY = 0;
  let downX = 0;
  let downY = 0;
  let moved = false;

  let canvas: HTMLCanvasElement;
  let wrap: HTMLDivElement;
  let ctx: CanvasRenderingContext2D | null = null;
  let raf = 0;
  let ro: ResizeObserver | null = null;
  let cssW = 0;
  let cssH = 0;

  function nodeRadius(n: GraphNode): number {
    return 4 + Math.sqrt(n.degree) * 2.2;
  }

  /** Rebuild the live sim set from the visible graph, preserving positions. */
  function syncSim(g: GraphData): void {
    simNodes = g.nodes.map((n) => {
      const cached = posCache.get(n.id);
      return {
        ...n,
        x: cached?.x ?? n.x,
        y: cached?.y ?? n.y,
        vx: cached?.vx ?? 0,
        vy: cached?.vy ?? 0,
      };
    });
    // Seed any node that has never had a position yet.
    const fresh = simNodes.filter((n) => !posCache.has(n.id));
    if (fresh.length > 0) seedLayout(fresh);
    simEdges = g.edges;
    adjacency = buildAdjacency(g.edges);
    alpha = 1; // reheat so the new set settles

    // Re-fit the viewport whenever the visible node set actually changes
    // (entering/leaving local graph, filtering) — but not on a mere force tweak.
    const sig = `${g.nodes.length}:${g.nodes.map((n) => n.id).join('|')}`;
    if (sig !== lastSig) {
      lastSig = sig;
      didInitialFit = false;
    }
  }

  // Reheat + resync whenever the visible set or forces change.
  $effect(() => {
    const g = visible;
    void params;
    syncSim(g);
  });

  function worldToScreen(x: number, y: number): [number, number] {
    return [x * scale + tx, y * scale + ty];
  }

  function screenToWorld(sx: number, sy: number): [number, number] {
    return [(sx - tx) / scale, (sy - ty) / scale];
  }

  /** Fit the current node cloud into view with padding. */
  function fitView(): void {
    if (simNodes.length === 0 || cssW === 0 || cssH === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of simNodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x);
      maxY = Math.max(maxY, n.y);
    }
    const pad = 60;
    const w = Math.max(maxX - minX, 1);
    const h = Math.max(maxY - minY, 1);
    scale = Math.min((cssW - pad * 2) / w, (cssH - pad * 2) / h, 2.5);
    tx = cssW / 2 - ((minX + maxX) / 2) * scale;
    ty = cssH / 2 - ((minY + maxY) / 2) * scale;
  }

  function nodeAt(sx: number, sy: number): GraphNode | null {
    // Iterate back-to-front so topmost (last drawn) wins.
    for (let i = simNodes.length - 1; i >= 0; i--) {
      const n = simNodes[i];
      const [nx, ny] = worldToScreen(n.x, n.y);
      const r = Math.max(nodeRadius(n) * scale, 6) + 3;
      if ((sx - nx) ** 2 + (sy - ny) ** 2 <= r * r) return n;
    }
    return null;
  }

  function draw(): void {
    if (!ctx) return;
    const c = ctx;
    c.clearRect(0, 0, cssW, cssH);

    const edgeColor = isDark ? 'rgba(148,163,184,0.28)' : 'rgba(100,116,139,0.35)';
    const edgeHi = isDark ? '#60a5fa' : '#2563eb';
    const nodeFill = isDark ? '#64748b' : '#94a3b8';
    const nodeHi = isDark ? '#93c5fd' : '#2563eb';
    const searchFill = '#f59e0b';
    const labelColor = isDark ? '#e2e8f0' : '#1e293b';

    const neighbors = hoverId ? adjacency.get(hoverId) : undefined;

    // Edges.
    const byId = new Map(simNodes.map((n) => [n.id, n]));
    c.lineWidth = 1;
    for (const e of simEdges) {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      if (!s || !t) continue;
      const touches = hoverId && (e.source === hoverId || e.target === hoverId);
      c.strokeStyle = touches ? edgeHi : edgeColor;
      c.globalAlpha = hoverId && !touches ? 0.15 : 1;
      const [x1, y1] = worldToScreen(s.x, s.y);
      const [x2, y2] = worldToScreen(t.x, t.y);
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.stroke();
      // Arrowhead near the target (direction cue).
      if (scale > 0.5) drawArrowhead(c, x1, y1, x2, y2, nodeRadius(t) * scale);
    }
    c.globalAlpha = 1;

    // Nodes.
    for (const n of simNodes) {
      const [nx, ny] = worldToScreen(n.x, n.y);
      const r = Math.max(nodeRadius(n) * scale, 2);
      const isHover = n.id === hoverId;
      const isNeighbor = neighbors?.has(n.id);
      const isMatch = searchLower.length > 0 && n.name.toLowerCase().includes(searchLower);

      c.globalAlpha = hoverId && !isHover && !isNeighbor ? 0.3 : 1;
      c.beginPath();
      c.arc(nx, ny, r, 0, Math.PI * 2);
      c.fillStyle = isMatch ? searchFill : isHover || isNeighbor ? nodeHi : nodeFill;
      c.fill();
      if (isHover) {
        c.lineWidth = 2;
        c.strokeStyle = nodeHi;
        c.stroke();
      }
      c.globalAlpha = 1;

      // Labels: always for matches/hover, otherwise only when zoomed in enough.
      if (isMatch || isHover || isNeighbor || scale > 0.9) {
        c.font = `${Math.min(13, 10 + scale)}px var(--font-sans, sans-serif)`;
        c.fillStyle = labelColor;
        c.textAlign = 'center';
        c.textBaseline = 'top';
        c.globalAlpha = hoverId && !isHover && !isNeighbor ? 0.35 : 1;
        c.fillText(n.name, nx, ny + r + 2);
        c.globalAlpha = 1;
      }
    }
  }

  function drawArrowhead(
    c: CanvasRenderingContext2D,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    targetR: number,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    // Land the tip just outside the target node.
    const tipX = x2 - ux * (targetR + 1);
    const tipY = y2 - uy * (targetR + 1);
    const size = 5;
    c.beginPath();
    c.moveTo(tipX, tipY);
    c.lineTo(tipX - ux * size - uy * size * 0.6, tipY - uy * size + ux * size * 0.6);
    c.lineTo(tipX - ux * size + uy * size * 0.6, tipY - uy * size - ux * size * 0.6);
    c.closePath();
    c.fill();
  }

  function tick(): void {
    if (alpha > 0.02 && !draggingNode) {
      stepForces(simNodes, simEdges, params);
      alpha *= 0.985;
      // Persist positions as they evolve.
      for (const n of simNodes) {
        posCache.set(n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy });
      }
      if (!didInitialFit && simNodes.length > 0 && alpha < 0.6) {
        fitView();
        didInitialFit = true;
      }
    }
    draw();
    raf = requestAnimationFrame(tick);
  }

  function resize(): void {
    if (!canvas || !wrap) return;
    const dpr = window.devicePixelRatio || 1;
    cssW = wrap.clientWidth;
    cssH = wrap.clientHeight;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    ctx = canvas.getContext('2d');
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // --- Pointer handlers -------------------------------------------------------
  function onPointerDown(e: PointerEvent): void {
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    downX = sx;
    downY = sy;
    moved = false;
    const hit = nodeAt(sx, sy);
    if (hit) {
      draggingNode = hit;
    } else {
      panning = true;
    }
    lastPX = sx;
    lastPY = sy;
  }

  function onPointerMove(e: PointerEvent): void {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (Math.abs(sx - downX) > 3 || Math.abs(sy - downY) > 3) moved = true;

    if (draggingNode) {
      const [wx, wy] = screenToWorld(sx, sy);
      draggingNode.x = wx;
      draggingNode.y = wy;
      draggingNode.vx = 0;
      draggingNode.vy = 0;
      posCache.set(draggingNode.id, { x: wx, y: wy, vx: 0, vy: 0 });
      alpha = Math.max(alpha, 0.3); // let neighbors relax around the drag
    } else if (panning) {
      tx += sx - lastPX;
      ty += sy - lastPY;
    } else {
      const hit = nodeAt(sx, sy);
      const id = hit?.id ?? null;
      if (id !== hoverId) hoverId = id;
      canvas.style.cursor = hit ? 'pointer' : 'grab';
    }
    lastPX = sx;
    lastPY = sy;
  }

  function onPointerUp(e: PointerEvent): void {
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
    const wasDragNode = draggingNode;
    draggingNode = null;
    panning = false;
    // A click (no drag) on a node opens it.
    if (!moved && wasDragNode) {
      openTab(wasDragNode.id);
      closeGraph();
    }
  }

  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const [wx, wy] = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    scale = Math.min(4, Math.max(0.1, scale * factor));
    // Keep the point under the cursor stationary.
    tx = sx - wx * scale;
    ty = sy - wy * scale;
  }

  function onDblClick(e: MouseEvent): void {
    const rect = canvas.getBoundingClientRect();
    const hit = nodeAt(e.clientX - rect.left, e.clientY - rect.top);
    if (hit) {
      // Double-click focuses the local graph around that note.
      setFocusId(hit.id);
      didInitialFit = false;
    }
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeGraph();
    }
  }

  onMount(() => {
    resize();
    ro = new ResizeObserver(() => resize());
    if (wrap) ro.observe(wrap);
    raf = requestAnimationFrame(tick);
  });

  onDestroy(() => {
    cancelAnimationFrame(raf);
    ro?.disconnect();
  });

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

      <div class="gg-canvas-wrap" bind:this={wrap}>
        {#if empty}
          <div class="gg-empty">
            {getGraphData().nodes.length === 0
              ? 'This workspace has no notes yet.'
              : 'No notes match the current filters.'}
          </div>
        {/if}
        <canvas
          bind:this={canvas}
          class="gg-canvas"
          class:gg-hidden={empty}
          onpointerdown={onPointerDown}
          onpointermove={onPointerMove}
          onpointerup={onPointerUp}
          onwheel={onWheel}
          ondblclick={onDblClick}
        ></canvas>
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
  .gg-canvas {
    display: block;
    touch-action: none;
    cursor: grab;
  }
  .gg-canvas.gg-hidden {
    display: none;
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
