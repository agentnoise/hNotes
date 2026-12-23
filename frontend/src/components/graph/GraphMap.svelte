<script lang="ts" module>
  /** Colors and lettering of the map. */
  export interface GraphLook {
    edge: string;
    edgeOn: string;
    node: string;
    nodeOn: string;
    /** Notes the search found. */
    match: string;
    name: string;
    /** A canvas font for the names. */
    font?: string;
    /** Arrowheads in the color of their line, not of the notes. */
    fillArrows?: boolean;
  }
</script>

<script lang="ts">
  /**
   * GraphMap — the notes and their links on a canvas, laid out by the force
   * simulation in @utils/globalGraph. Pan, zoom, drag, hover to follow links,
   * click to open. Drawn by Classic's GlobalGraphOverlay and by the map in
   * Notebook's Index, which each bring their own controls around it.
   */
  import { onMount, onDestroy } from 'svelte';
  import {
    seedLayout,
    stepForces,
    buildAdjacency,
    type GraphNode,
    type GraphData,
    type ForceParams,
  } from '@utils/globalGraph';

  interface Props {
    graph: GraphData;
    params: ForceParams;
    look: GraphLook;
    search?: string;
    /** A color of its own for each note. Names are then always written, where
     *  there is room for them. */
    colors?: Map<string, string> | null;
    /** The notes to light up; the others fade. */
    lit?: Set<string> | null;
    /** The note that is open now. */
    here?: string | null;
    /** Show the finished layout at once instead of letting it move into place. */
    settled?: boolean;
    onOpen: (id: string) => void;
    onFocus?: (id: string) => void;
  }
  let {
    graph,
    params,
    look,
    search = '',
    colors = null,
    lit = null,
    here = null,
    settled = false,
    onOpen,
    onFocus,
  }: Props = $props();

  const searchLower = $derived(search.trim().toLowerCase());

  // --- Simulation state (mutated live; not reactive on purpose) ---------------
  let simNodes: GraphNode[] = [];
  let simEdges = $state.raw<GraphData['edges']>([]);
  let adjacency = new Map<string, Set<string>>();
  /** Persisted positions so nodes keep their place across filter changes. */
  const posCache = new Map<string, { x: number; y: number; vx: number; vy: number }>();
  let alpha = 1; // simulation "temperature"; decays as it settles
  let didInitialFit = false;
  /** Widths of the names, measured once. */
  const widths = new Map<string, number>();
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
  let dragged = false;
  /** The reader has moved or zoomed the map: don't fit it to the page again. */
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
    const g = graph;
    void params;
    syncSim(g);
    if (settled) settle();
  });

  /** Run the layout to its end at once, so the map doesn't swim into place.
   *  Very large maps get what fits in a moment and move on from there. */
  function settle(): void {
    const until = performance.now() + 250;
    while (alpha > 0.02 && performance.now() < until) relax();
    if (!moved) didInitialFit = false;
  }

  function relax(): void {
    stepForces(simNodes, simEdges, params);
    alpha *= 0.985;
    // Persist positions as they evolve.
    for (const n of simNodes) {
      posCache.set(n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy });
    }
  }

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
    const pad = settled ? Math.min(80, cssW / 5) : 60;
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

    const neighbors = hoverId ? adjacency.get(hoverId) : undefined;

    // Edges.
    const byId = new Map(simNodes.map((n) => [n.id, n]));
    c.lineWidth = 1;
    for (const e of simEdges) {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      if (!s || !t) continue;
      const touches = hoverId && (e.source === hoverId || e.target === hoverId);
      c.strokeStyle = touches ? look.edgeOn : look.edge;
      c.globalAlpha = (hoverId ? !touches : lit && !(lit.has(e.source) && lit.has(e.target))) ? 0.15 : 1;
      const [x1, y1] = worldToScreen(s.x, s.y);
      const [x2, y2] = worldToScreen(t.x, t.y);
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.stroke();
      // Arrowhead near the target (direction cue).
      if (scale > 0.5) {
        c.fillStyle = look.fillArrows ? c.strokeStyle : scale > 0.9 ? look.name : look.node;
        drawArrowhead(c, x1, y1, x2, y2, nodeRadius(t) * scale);
      }
    }
    c.globalAlpha = 1;

    // Nodes.
    const names: { n: GraphNode; x: number; y: number; alpha: number; first: boolean }[] = [];
    for (const n of simNodes) {
      const [nx, ny] = worldToScreen(n.x, n.y);
      const r = Math.max(nodeRadius(n) * scale, colors ? 5 : 2);
      const isHover = n.id === hoverId;
      const isNeighbor = neighbors?.has(n.id);
      const isMatch = searchLower.length > 0 && n.name.toLowerCase().includes(searchLower);
      const isLit = lit?.has(n.id);
      const isDim = hoverId ? !isHover && !isNeighbor : lit !== null && !isLit;

      c.globalAlpha = isDim ? 0.3 : 1;
      c.beginPath();
      c.arc(nx, ny, r, 0, Math.PI * 2);
      c.fillStyle = isMatch ? look.match : (colors?.get(n.id) ?? (isHover || isNeighbor ? look.nodeOn : look.node));
      c.fill();
      if (isHover || n.id === here) {
        c.lineWidth = 2;
        c.strokeStyle = look.nodeOn;
        if (colors) {
          c.beginPath();
          c.arc(nx, ny, r + 3, 0, Math.PI * 2);
        }
        c.stroke();
      }

      // Labels: always for matches/hover, otherwise only when zoomed in enough.
      const first = Boolean(isMatch || isHover || isNeighbor || isLit || n.id === here);
      if (first || colors || scale > 0.9) names.push({ n, x: nx, y: ny + r + 2, alpha: isDim ? 0.35 : 1, first });
    }

    c.font = look.font ?? '10px sans-serif';
    c.fillStyle = look.name;
    c.textAlign = 'center';
    c.textBaseline = 'top';
    for (const name of colors ? withRoom(c, names) : names) {
      c.globalAlpha = name.alpha;
      c.fillText(name.n.name, name.x, name.y);
    }
    c.globalAlpha = 1;
  }

  /** The names that can be written without covering one another: the ones that
   *  matter now first, then the notes with the most links. */
  function withRoom<T extends { n: GraphNode; x: number; y: number; first: boolean }>(c: CanvasRenderingContext2D, names: T[]): T[] {
    const taken: { x: number; y: number; half: number }[] = [];
    const wanted = names
      .filter((a) => a.x > 0 && a.x < cssW && a.y > 0 && a.y < cssH)
      .sort((a, b) => Number(b.first) - Number(a.first) || b.n.degree - a.n.degree)
      .slice(0, 200);
    return wanted.filter((a) => {
      let width = widths.get(a.n.name);
      if (width === undefined) widths.set(a.n.name, (width = c.measureText(a.n.name).width));
      const half = width / 2 + 4;
      if (taken.some((t) => Math.abs(t.y - a.y) < 17 && Math.abs(t.x - a.x) < t.half + half)) return false;
      taken.push({ x: a.x, y: a.y, half });
      return true;
    });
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
      relax();
    }
    if (!didInitialFit && simNodes.length > 0 && alpha < 0.6 && cssW > 0) {
      fitView();
      didInitialFit = true;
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
    if (settled && !moved && didInitialFit) fitView();
    draw(); // a new size empties the canvas
  }

  // --- Pointer handlers -------------------------------------------------------
  function onPointerDown(e: PointerEvent): void {
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    downX = sx;
    downY = sy;
    dragged = false;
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
    if (Math.abs(sx - downX) > 3 || Math.abs(sy - downY) > 3) dragged = true;

    if (draggingNode) {
      const [wx, wy] = screenToWorld(sx, sy);
      draggingNode.x = wx;
      draggingNode.y = wy;
      draggingNode.vx = 0;
      draggingNode.vy = 0;
      posCache.set(draggingNode.id, { x: wx, y: wy, vx: 0, vy: 0 });
      alpha = Math.max(alpha, 0.3); // let neighbors relax around the drag
    } else if (panning) {
      moved = true;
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
    if (!dragged && wasDragNode) onOpen(wasDragNode.id);
  }

  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    zoomAt(sx, sy, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }

  /** Zoom, keeping the point under the cursor where it is. */
  function zoomAt(sx: number, sy: number, factor: number): void {
    const [wx, wy] = screenToWorld(sx, sy);
    moved = true;
    scale = Math.min(4, Math.max(0.1, scale * factor));
    tx = sx - wx * scale;
    ty = sy - wy * scale;
  }

  export function zoom(factor: number): void {
    zoomAt(cssW / 2, cssH / 2, factor);
  }

  /** Show the whole map again. */
  export function showAll(): void {
    moved = false;
    fitView();
  }

  function onDblClick(e: MouseEvent): void {
    const rect = canvas.getBoundingClientRect();
    const hit = nodeAt(e.clientX - rect.left, e.clientY - rect.top);
    if (hit) {
      // Double-click focuses the local graph around that note.
      onFocus?.(hit.id);
      didInitialFit = false;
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
</script>

<div class="map" bind:this={wrap}>
  <canvas
    bind:this={canvas}
    class:hidden={graph.nodes.length === 0}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onwheel={onWheel}
    ondblclick={onDblClick}
  ></canvas>
</div>

<style>
  .map {
    position: absolute;
    inset: 0;
  }

  canvas {
    display: block;
    touch-action: none;
    cursor: grab;
  }

  .hidden {
    display: none;
  }
</style>
