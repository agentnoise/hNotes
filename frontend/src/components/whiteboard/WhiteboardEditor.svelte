<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import {
    Canvas,
    PencilBrush,
    Rect,
    Ellipse,
    IText,
    Polygon,
    Line,
    Triangle,
    Group,
    Gradient,
    Pattern,
  } from 'fabric';
  import {
    loadWhiteboard,
    scheduleSave,
    flushSave,
    clearWhiteboard,
    isLoading,
    isSaving,
    isDirty,
    getError,
    getCurrentData,
  } from '@stores/whiteboard.svelte';
  import { getCurrentMode } from '@stores/theme.svelte';
  import {
    buildHatchPattern,
    getPatternPreviewDataURL,
    readHatchMeta,
    type HatchStyle,
  } from '@utils/hatchPattern';

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  type Tool = 'select' | 'pen' | 'rect' | 'ellipse' | 'diamond' | 'line' | 'arrow' | 'text' | 'group';

  const PALETTE = [
    '#ffffff', '#e5e7eb', '#9ca3af', '#374151',
    '#6366f1', '#dc2626', '#16a34a', '#d97706',
    '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6',
  ];

  const DASH_OPTIONS = [
    { label: 'Solid', val: null as number[] | null },
    { label: 'Dashed', val: [8, 4] as number[] },
    { label: 'Dotted', val: [2, 4] as number[] },
  ];

  let canvasEl: HTMLCanvasElement;
  let wrapEl: HTMLDivElement;
  let canvas = $state<Canvas | null>(null);
  let ready = false;

  let tool = $state<Tool>('select');
  const loading = $derived(isLoading());
  const saving = $derived(isSaving());
  const dirty = $derived(isDirty());
  const error = $derived(getError());

  // ── Property editor state ──
  let activeKey = $state(0);
  let showFillPopup = $state(false);
  let showBorderPopup = $state(false);
  let showGradientPopup = $state(false);
  let showPatternPopup = $state(false);
  let gradientDir = $state(0);
  let gradientStop1 = $state('#6366f1');
  let gradientStop2 = $state('#8b5cf6');
  let patternUrl = $state('');

  function bumpActive(): void { activeKey++; }

  function getActiveObj() {
    void activeKey;
    return canvas?.getActiveObject() ?? null;
  }
  const activeObj = $derived(getActiveObj());

  const isGroup = $derived(
    activeObj?.type === 'group' || activeObj?.type === 'activeselection',
  );

  // The fill on the object can be:
  //   - a color string (solid)
  //   - a fabric.Pattern with hatch meta we stamped (`readHatchMeta` returns non-null)
  //   - a fabric.Pattern from the image-URL pattern picker (no meta)
  //   - a fabric.Gradient
  //
  // Style + color also live on the object as `fillHatchStyle` /
  // `fillHatchColor` custom props (whitelisted in HNOTES_CUSTOM_PROPS so
  // fabric round-trips them through save/load). Those object-level
  // fields are the canonical source — fabric's Pattern.toObject drops
  // the marker we stamp on the Pattern instance during serialise, so on
  // load the Pattern has no marker but the object does.
  const curFillRaw = $derived((activeObj as any)?.fill ?? null);
  const curFillMeta = $derived(readHatchMeta(curFillRaw));
  const curFillStyle = $derived<HatchStyle>(
    ((activeObj as any)?.fillHatchStyle as HatchStyle | undefined) ??
    curFillMeta?.style ??
    'solid',
  );
  const curFill = $derived(
    ((activeObj as any)?.fillHatchColor as string | undefined) ??
    curFillMeta?.color ??
    (typeof curFillRaw === 'string' ? curFillRaw : ''),
  );
  const curStroke = $derived(typeof (activeObj as any)?.stroke === 'string' ? (activeObj as any).stroke : '');
  const curOpacity = $derived(((activeObj as any)?.opacity ?? 1) * 100);
  const curStrokeWidth = $derived((activeObj as any)?.strokeWidth ?? 2);

  // Default color used when the user picks a hatch style but the object
  // has no current solid color to inherit (e.g. `fill: 'transparent'`).
  const HATCH_FALLBACK_COLOR = '#374151';

  // ── Group draw state ──
  let groupDraw = $state(false);
  let groupStartX = 0;
  let groupStartY = 0;
  let groupPreviewRect: Rect | null = null;

  // Fabric.js v7 wraps the supplied <canvas> and overlays an upper-canvas
  // for all mouse interaction. Native DOM listeners on `canvasEl` never
  // fire because the upper-canvas intercepts them. We must drive group-
  // draw through fabric's own event system, which supplies pre-translated
  // canvas-space coordinates via `opt.scenePoint` (v6 had `opt.pointer`;
  // v7 split it into `scenePoint` and `viewportPoint`).
  function setupGroupDraw(): void {
    if (!canvas) return;
    canvas.selection = false;
    canvas.isDrawingMode = false;
    canvas.defaultCursor = 'crosshair';
    groupDraw = true;

    const c = canvas;

    function onDown(opt: { scenePoint?: { x: number; y: number } } | any): void {
      const p = opt?.scenePoint;
      if (!p) return;
      groupStartX = p.x;
      groupStartY = p.y;
      groupPreviewRect = new Rect({
        left: p.x,
        top: p.y,
        width: 0,
        height: 0,
        // Fabric v7 deprecated the 'left'/'top' origin defaults in favor
        // of 'center'. Without pinning these explicitly the preview rect
        // ends up anchored to its center instead of its top-left corner,
        // making the mouse appear at the rect's centroid as it grows.
        originX: 'left',
        originY: 'top',
        fill: 'transparent',
        stroke: '#3b82f6',
        strokeWidth: 1.5,
        strokeDashArray: [6, 4],
        selectable: false,
        evented: false,
        excludeFromExport: true,
      });
      c.add(groupPreviewRect);
      c.requestRenderAll();
    }

    function onMove(opt: { scenePoint?: { x: number; y: number } } | any): void {
      if (!groupPreviewRect || !opt?.scenePoint) return;
      const p = opt.scenePoint;
      const left = Math.min(groupStartX, p.x);
      const top = Math.min(groupStartY, p.y);
      const width = Math.abs(p.x - groupStartX);
      const height = Math.abs(p.y - groupStartY);
      groupPreviewRect.set({ left, top, width, height });
      // intersectsWithObject reads cached bounding-box coords; without
      // setCoords() it would test against the original 0x0 rect and
      // never find any overlap.
      groupPreviewRect.setCoords();
      c.requestRenderAll();
    }

    function onUp(): void {
      if (!groupPreviewRect) return;
      const rect = groupPreviewRect;
      groupPreviewRect = null;
      rect.setCoords();

      const inside = c.getObjects().filter(
        (obj) => obj !== rect && obj.intersectsWithObject(rect),
      );

      c.remove(rect);

      if (inside.length >= 2) {
        c.remove(...inside);

        let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
        for (const obj of inside) {
          const b = obj.getBoundingRect();
          minL = Math.min(minL, b.left);
          minT = Math.min(minT, b.top);
          maxR = Math.max(maxR, b.left + b.width);
          maxB = Math.max(maxB, b.top + b.height);
        }
        // Visible frame inside the group so the grouping is obvious even
        // when nothing is selected. Fully transparent fill, just a dashed
        // border. Rendered first so the grouped objects layer on top.
        const pad = 16;
        const frame = new Rect({
          left: minL - pad,
          top: minT - pad,
          width: maxR - minL + pad * 2,
          height: maxB - minT + pad * 2,
          originX: 'left',
          originY: 'top',
          fill: 'transparent',
          stroke: '#3b82f6',
          strokeWidth: 2.5,
          strokeDashArray: [8, 5],
          rx: 6,
          ry: 6,
          selectable: false,
          evented: false,
        });

        // subTargetCheck:false → clicking anywhere inside the group selects
        // the whole group as one unit (which is what the user wants for
        // move/resize). interactive:false keeps children non-selectable.
        const g = new Group([frame, ...inside], {
          subTargetCheck: false,
          interactive: false,
        });
        c.add(g);
        c.setActiveObject(g);
        c.fire('selection:created', { selected: [g] });
        c.requestRenderAll();
        bumpActive();
        persist();
      } else {
        c.requestRenderAll();
      }

      teardownGroupDraw();
      tool = 'select';
      c.selection = true;
      c.isDrawingMode = false;
      c.defaultCursor = 'default';
      groupDraw = false;
    }

    c.on('mouse:down', onDown);
    c.on('mouse:move', onMove);
    c.on('mouse:up', onUp);

    // Stash the same handler refs so teardown can detach them.
    (c as any).__groupHandlers = { onDown, onMove, onUp };
  }

  function teardownGroupDraw(): void {
    if (!canvas) return;
    const handlers = (canvas as any).__groupHandlers as
      | { onDown: (o: any) => void; onMove: (o: any) => void; onUp: () => void }
      | undefined;
    if (handlers) {
      canvas.off('mouse:down', handlers.onDown);
      canvas.off('mouse:move', handlers.onMove);
      canvas.off('mouse:up', handlers.onUp);
      delete (canvas as any).__groupHandlers;
    }
    canvas.defaultCursor = 'default';
    if (groupPreviewRect) {
      canvas.remove(groupPreviewRect);
      groupPreviewRect = null;
    }
  }

  // ── Ungroup via pointerdown (captures selection before canvas blur) ──

  function onUngroupPointerDown(): void {
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!active || active.type !== 'group') return;
    const group = active as any;
    const children = group._objects ?? [];
    canvas.remove(group);
    for (const child of children) {
      if (child.type === 'rect' && child.fill === 'transparent' && Array.isArray(child.strokeDashArray)) {
        continue;
      }
      canvas.add(child);
    }
    canvas.requestRenderAll();
    bumpActive();
  }

  // ── Property setters ──
  /**
   * Assign a fill that respects both the current color *and* the current
   * fill-style. Picking a color swatch keeps an active hatch style alive
   * by rebuilding the pattern with the new color; picking 'None' falls
   * back to a transparent solid fill regardless of style.
   */
  function setFill(color: string | null): void {
    const o = activeObj;
    if (!o || !canvas) return;
    if (color === null) {
      o.set('fill', 'transparent');
      stampHatchMeta(o, undefined, undefined);
    } else if (curFillStyle === 'solid') {
      o.set('fill', color);
      stampHatchMeta(o, undefined, undefined);
    } else {
      o.set('fill', buildHatchPattern(curFillStyle, color, 1));
      stampHatchMeta(o, curFillStyle, color);
    }
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /**
   * Persist hatch metadata on the object itself. Fabric will round-trip
   * these fields because they're listed in HNOTES_CUSTOM_PROPS. Clearing
   * (passing undefined for both) is how we mark the fill as solid.
   */
  function stampHatchMeta(
    o: any,
    style: HatchStyle | undefined,
    color: string | undefined,
  ): void {
    if (style === undefined || style === 'solid') {
      delete o.fillHatchStyle;
      delete o.fillHatchColor;
    } else {
      o.fillHatchStyle = style;
      o.fillHatchColor = color;
    }
  }

  /**
   * Build a dataURL preview of a hatch style at the active object's
   * current color (or the fallback). Used by the toolbar buttons as
   * their CSS background-image so the button visually shows what each
   * style will look like at the active color.
   */
  function hatchPreview(style: Exclude<HatchStyle, 'solid'>): string {
    return getPatternPreviewDataURL(style, curFill || HATCH_FALLBACK_COLOR);
  }

  /**
   * Switch the fill style (solid / hatch / cross-hatch / dots) while
   * preserving the current fill color. If the object currently has no
   * usable color (transparent or pattern-without-color), fall back to
   * HATCH_FALLBACK_COLOR so the new hatch is actually visible.
   */
  function setFillStyle(style: HatchStyle): void {
    const o = activeObj;
    if (!o || !canvas) return;
    const color = curFill || HATCH_FALLBACK_COLOR;
    if (style === 'solid') {
      o.set('fill', color);
      stampHatchMeta(o, undefined, undefined);
    } else {
      o.set('fill', buildHatchPattern(style, color, 1));
      stampHatchMeta(o, style, color);
    }
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  function setOpacity(value: number): void {
    const o = activeObj;
    if (!o || !canvas) return;
    o.set('opacity', value / 100);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  function setStroke(color: string | null): void {
    const o = activeObj;
    if (!o || !canvas) return;
    o.set('stroke', color ?? 'transparent');
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  function setStrokeWidth(value: number): void {
    const o = activeObj;
    if (!o || !canvas) return;
    o.set('strokeWidth', value);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  function setDashStyle(val: number[] | null): void {
    const o = activeObj;
    if (!o || !canvas) return;
    o.set('strokeDashArray', val);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  function applyGradient(): void {
    const o = activeObj;
    if (!o || !canvas) return;
    const dirs = [
      { x1: 0, y1: 0, x2: 1, y2: 0 },
      { x1: 0, y1: 0, x2: 0, y2: 1 },
      { x1: 0, y1: 0, x2: 1, y2: 1 },
      { x1: 1, y1: 0, x2: 0, y2: 1 },
    ];
    const d = dirs[gradientDir];
    const grad = new Gradient({
      type: 'linear',
      coords: { x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2 },
      gradientUnits: 'objectBoundingBox' as any,
      colorStops: [
        { offset: 0, color: gradientStop1 },
        { offset: 1, color: gradientStop2 },
      ],
    });
    o.set('fill', grad);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
    showGradientPopup = false;
  }

  async function applyPattern(): Promise<void> {
    const o = activeObj;
    if (!o || !canvas || !patternUrl.trim()) return;
    try {
      const imgEl = document.createElement('img');
      imgEl.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        imgEl.onload = () => resolve();
        imgEl.onerror = () => reject(new Error('Image load failed'));
        imgEl.src = patternUrl.trim();
      });
      const pat = new Pattern({
        source: imgEl,
        repeat: 'repeat',
      });
      o.set('fill', pat);
      canvas.requestRenderAll();
      canvas.fire('object:modified', { target: o });
      showPatternPopup = false;
      patternUrl = '';
    } catch { /* ignore */ }
  }

  function cssVar(name: string, fallback: string): string {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }

  function themeBackground(): string {
    return cssVar('--color-surface-primary', getCurrentMode() === 'dark' ? '#1f2937' : '#ffffff');
  }

  function themeInk(): string {
    return cssVar('--color-text-primary', '#374151');
  }

  // Custom object fields whitelisted in canvas.toJSON. Fabric drops
  // any prop not listed here when serialising, even when stamped on
  // the object. `fillHatchStyle` + `fillHatchColor` let us recover the
  // segmented-control selection on load — the visual pattern survives
  // automatically through fabric's Pattern.toObject (source dataURL +
  // repeat), but the marker we stamp on the Pattern instance does not.
  const HNOTES_CUSTOM_PROPS = ['fillHatchStyle', 'fillHatchColor'];

  function serialize(): string {
    if (!canvas) return '';
    // toObject(propsToInclude) — fabric v7 split toJSON (zero-arg) from
    // toObject(propsToInclude). The whitelist is required for custom
    // object fields to make it into the saved JSON.
    return JSON.stringify({
      kind: 'whiteboard',
      version: 1,
      fabric: canvas.toObject(HNOTES_CUSTOM_PROPS),
    });
  }

  function persist(): void {
    if (!ready || !canvas) return;
    scheduleSave(serialize());
  }

  function applyTool(next: Tool): void {
    if (tool === 'group' && next !== 'group') {
      teardownGroupDraw();
      groupDraw = false;
    }
    tool = next;
    if (!canvas) return;
    canvas.isDrawingMode = next === 'pen';
    canvas.selection = next === 'select';
    if (next === 'pen') {
      const brush = new PencilBrush(canvas);
      brush.width = 3;
      brush.color = themeInk();
      canvas.freeDrawingBrush = brush;
      return;
    }
    if (next === 'rect') {
      const r = new Rect({ left: 80, top: 80, width: 160, height: 100, fill: 'rgba(99,102,241,0.25)', stroke: '#6366f1', strokeWidth: 2 });
      canvas.add(r);
      canvas.setActiveObject(r);
      canvas.fire('selection:created', { selected: [r] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'ellipse') {
      const e = new Ellipse({ left: 80, top: 80, rx: 80, ry: 55, fill: 'rgba(16,185,129,0.25)', stroke: '#10b981', strokeWidth: 2 });
      canvas.add(e);
      canvas.setActiveObject(e);
      canvas.fire('selection:created', { selected: [e] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'diamond') {
      const size = 50;
      const d = new Polygon([{ x: 0, y: -size }, { x: size, y: 0 }, { x: 0, y: size }, { x: -size, y: 0 }], { left: 80, top: 80, fill: 'rgba(139,92,246,0.25)', stroke: '#8b5cf6', strokeWidth: 2 });
      canvas.add(d);
      canvas.setActiveObject(d);
      canvas.fire('selection:created', { selected: [d] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'line') {
      const l = new Line([80, 110, 240, 110], { stroke: '#6366f1', strokeWidth: 3 });
      canvas.add(l);
      canvas.setActiveObject(l);
      canvas.fire('selection:created', { selected: [l] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'arrow') {
      const pts: [number, number, number, number] = [80, 100, 220, 100];
      const shaft = new Line(pts, { stroke: '#f59e0b', strokeWidth: 3 });
      const headSize = 12;
      const angle = Math.atan2(pts[3] - pts[1], pts[2] - pts[0]) + Math.PI / 2;
      const head = new Triangle({ left: pts[2], top: pts[3], width: headSize, height: headSize, fill: '#f59e0b', angle: (angle * 180) / Math.PI, originX: 'center', originY: 'bottom' });
      const g = new Group([shaft, head], { left: 80, top: 100 });
      canvas.add(g);
      canvas.setActiveObject(g);
      canvas.fire('selection:created', { selected: [g] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'text') {
      const t = new IText('Text', { left: 90, top: 90, fontSize: 22, fill: themeInk() });
      canvas.add(t);
      canvas.setActiveObject(t);
      canvas.fire('selection:created', { selected: [t] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'group') {
      setupGroupDraw();
    }
  }

  function deleteSelected(): void {
    if (!canvas) return;
    const sel = canvas.getActiveObjects();
    if (sel.length === 0) return;
    canvas.remove(...sel);
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    bumpActive();
  }

  function fitCanvasToWrap(): void {
    if (!canvas || !wrapEl) return;
    canvas.setDimensions({ width: wrapEl.clientWidth, height: wrapEl.clientHeight });
    canvas.requestRenderAll();
  }

  function handleResize(): void { fitCanvasToWrap(); }

  onMount(() => {
    let disposed = false;

    (async () => {
      await loadWhiteboard(path);
      if (disposed) return;

      canvas = new Canvas(canvasEl, { backgroundColor: themeBackground(), preserveObjectStacking: true, selection: true });
      fitCanvasToWrap();

      const data = getCurrentData() as { fabric?: object } | null;
      if (data?.fabric) {
        try {
          await canvas.loadFromJSON(data.fabric);
          canvas.backgroundColor = themeBackground();
          canvas.requestRenderAll();
        } catch { /* corrupt */ }
      }
      ready = true;

      canvas.on('object:added', persist);
      canvas.on('object:modified', persist);
      canvas.on('object:removed', persist);
      canvas.on('path:created', persist);
      canvas.on('selection:created', bumpActive);
      canvas.on('selection:updated', bumpActive);
      canvas.on('selection:cleared', bumpActive);
      canvas.on('object:modified', bumpActive);

      window.addEventListener('resize', handleResize);
    })();

    return () => { disposed = true; };
  });

  $effect(() => {
    const mode = getCurrentMode(); void mode;
    if (canvas && ready) { canvas.backgroundColor = themeBackground(); canvas.requestRenderAll(); }
  });

  onDestroy(() => {
    window.removeEventListener('resize', handleResize);
    teardownGroupDraw();
    void flushSave();
    canvas?.dispose();
    canvas = null;
    clearWhiteboard();
  });
</script>

<div class="wb-root">
  {#if loading}
    <div class="wb-message">Loading whiteboard…</div>
  {:else if error}
    <div class="wb-message wb-error">{error}</div>
  {/if}

  <div class="wb-body" class:wb-hidden={loading || !!error}>
    <div class="wb-toolbar" role="toolbar" aria-label="Whiteboard tools">
      <span class="wb-section">Drawing</span>
      <button class="wb-tool" class:active={tool === 'pen'} onclick={() => applyTool('pen')} title="Pen">✏️ Pen</button>
      <span class="wb-sep">|</span>
      <span class="wb-section">Shapes</span>
      <button class="wb-tool" onclick={() => applyTool('rect')} title="Rectangle">▢ Rect</button>
      <button class="wb-tool" onclick={() => applyTool('ellipse')} title="Ellipse">◯ Ellipse</button>
      <button class="wb-tool" onclick={() => applyTool('diamond')} title="Diamond">◇ Diamond</button>
      <span class="wb-sep">|</span>
      <span class="wb-section">Lines</span>
      <button class="wb-tool" onclick={() => applyTool('line')} title="Line">╱ Line</button>
      <button class="wb-tool" onclick={() => applyTool('arrow')} title="Arrow">→ Arrow</button>
      <span class="wb-sep">|</span>
      <span class="wb-section">Text</span>
      <button class="wb-tool" onclick={() => applyTool('text')} title="Text">T Text</button>
      <span class="wb-sep">|</span>
      <span class="wb-section">Organization</span>
      <button class="wb-tool" class:active={groupDraw} onclick={() => applyTool('group')} title="Draw to group">⊞ Group</button>
      <button class="wb-tool" onpointerdown={onUngroupPointerDown} title="Ungroup">⊟ Ungroup</button>
      <span class="wb-sep">|</span>
      <span class="wb-section">Actions</span>
      <button class="wb-tool" class:active={tool === 'select'} onclick={() => applyTool('select')} title="Select">▭ Select</button>
      <button class="wb-tool wb-tool-danger" onclick={deleteSelected} title="Delete selected">🗑️ Delete</button>
      <span class="wb-status-sep">
        {#if saving}<span class="wb-status">Saving…</span>
        {:else if dirty}<span class="wb-status wb-status-dirty">Unsaved changes</span>
        {:else}<span class="wb-status">Saved</span>{/if}
      </span>
    </div>

    {#if activeObj && !isGroup}
      <div class="wb-prop-bar">
        <span class="wb-section">Fill</span>
        <button class="wb-prop-btn" onclick={() => { showBorderPopup = false; showGradientPopup = false; showPatternPopup = false; showFillPopup = !showFillPopup; }} title="Fill color">
          <span class="wb-swatch" style="background-color: {curFill || 'transparent'}"></span>
        </button>
        {#if showFillPopup}
          <div class="wb-popup"><button class="wb-popup-none" onclick={() => { setFill(null); showFillPopup = false; }}>None</button>
            {#each PALETTE as c}<button class="wb-popup-swatch" style="background-color: {c}" onclick={() => { setFill(c); showFillPopup = false; }}></button>{/each}</div>
        {/if}
        <!-- Fill style: solid / hatch / cross-hatch / dots. The hatched
             options swap obj.fill from a color string to a fabric.Pattern
             generated by @utils/hatchPattern. The solid button just keeps
             obj.fill as the current color string. -->
        <button class="wb-prop-btn" class:wb-active={curFillStyle === 'solid'} onclick={() => setFillStyle('solid')} title="Solid fill">■</button>
        <button class="wb-prop-btn wb-hatch-btn" class:wb-active={curFillStyle === 'hatch'} onclick={() => setFillStyle('hatch')} title="Hatch fill" style="background-image: url({hatchPreview('hatch')})"></button>
        <button class="wb-prop-btn wb-hatch-btn" class:wb-active={curFillStyle === 'cross-hatch'} onclick={() => setFillStyle('cross-hatch')} title="Cross-hatch fill" style="background-image: url({hatchPreview('cross-hatch')})"></button>
        <button class="wb-prop-btn wb-hatch-btn" class:wb-active={curFillStyle === 'dots'} onclick={() => setFillStyle('dots')} title="Dot fill" style="background-image: url({hatchPreview('dots')})"></button>
        <span class="wb-sep">|</span>
        <span class="wb-section">Opc</span>
        <input type="range" class="wb-slider" min="0" max="100" value={curOpacity} oninput={(e) => setOpacity(Number(e.currentTarget.value))} />
        <span class="wb-prop-val">{curOpacity}%</span>
        <span class="wb-sep">|</span>
        <span class="wb-section">Border</span>
        <button class="wb-prop-btn" onclick={() => { showFillPopup = false; showGradientPopup = false; showPatternPopup = false; showBorderPopup = !showBorderPopup; }} title="Border color">
          <span class="wb-swatch" style="background-color: {curStroke || 'transparent'}"></span>
        </button>
        {#if showBorderPopup}
          <div class="wb-popup"><button class="wb-popup-none" onclick={() => { setStroke(null); showBorderPopup = false; }}>None</button>
            {#each PALETTE as c}<button class="wb-popup-swatch" style="background-color: {c}" onclick={() => { setStroke(c); showBorderPopup = false; }}></button>{/each}</div>
        {/if}
        <input type="range" class="wb-slider wb-slider-sm" min="1" max="10" value={curStrokeWidth} oninput={(e) => setStrokeWidth(Number(e.currentTarget.value))} />
        <span class="wb-prop-val">{curStrokeWidth}px</span>
        <select class="wb-select" onchange={(e) => setDashStyle(DASH_OPTIONS[Number(e.currentTarget.value)].val)}>
          {#each DASH_OPTIONS as opt, i}<option value={i}>{opt.label}</option>{/each}
        </select>
        <span class="wb-sep">|</span>
        <button class="wb-prop-btn wb-prop-label" onclick={() => { showFillPopup = false; showBorderPopup = false; showPatternPopup = false; showGradientPopup = !showGradientPopup; }}>Grad</button>
        {#if showGradientPopup}
          <div class="wb-popup wb-popup-wide">
            <span class="wb-popup-label">Dir</span>
            {#each ['→','↓','↘','↙'] as sym, i}<button class="wb-prop-btn" class:wb-active={gradientDir === i} onclick={() => { gradientDir = i; }}>{sym}</button>{/each}
            <input type="color" class="wb-color-input" bind:value={gradientStop1} />
            <input type="color" class="wb-color-input" bind:value={gradientStop2} />
            <button class="wb-prop-btn" onclick={applyGradient}>Apply</button>
          </div>
        {/if}
        <span class="wb-sep">|</span>
        <button class="wb-prop-btn wb-prop-label" onclick={() => { showFillPopup = false; showBorderPopup = false; showGradientPopup = false; showPatternPopup = !showPatternPopup; }}>Patt</button>
        {#if showPatternPopup}
          <div class="wb-popup wb-popup-wide">
            <input type="text" class="wb-url-input" placeholder="/assets/images/pattern.png" bind:value={patternUrl} />
            <button class="wb-prop-btn" onclick={applyPattern}>Apply</button>
          </div>
        {/if}
      </div>
    {/if}

    <div class="wb-canvas-wrap" bind:this={wrapEl}>
      <canvas bind:this={canvasEl}></canvas>
    </div>
  </div>
</div>

<style>
  .wb-root { display: flex; flex-direction: column; height: 100%; width: 100%; }
  .wb-status { font-size: 12px; color: var(--color-text-secondary, #6b7280); }
  .wb-status-dirty { color: var(--color-warning, #d97706); }
  .wb-status-sep { margin-left: auto; display: flex; align-items: center; }
  .wb-tool { padding: 4px 10px; border: 1px solid var(--color-border-primary, #e5e7eb); border-radius: var(--border-radius-md); background: var(--color-surface-primary, #ffffff); color: var(--color-text-primary, #374151); cursor: pointer; font-size: 13px; }
  .wb-tool.active { background: var(--color-primary, #6366f1); color: var(--color-text-inverse, #ffffff); border-color: var(--color-primary, #6366f1); }
  .wb-tool-danger:hover { background: var(--color-danger, #dc2626); color: var(--color-text-inverse, #ffffff); }
  .wb-message { padding: 24px; text-align: center; color: var(--color-text-secondary, #6b7280); }
  .wb-error { color: var(--color-danger, #dc2626); }
  .wb-body { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .wb-hidden { display: none; }
  .wb-toolbar { display: flex; gap: 6px; padding: 6px 12px; border-bottom: 1px solid var(--color-border-primary, #e5e7eb); flex-wrap: wrap; align-items: center; }
  .wb-section { font-size: 10px; color: var(--color-text-secondary, #6b7280); text-transform: uppercase; letter-spacing: 0.5px; margin-right: 2px; }
  .wb-sep { color: var(--color-border-primary, #e5e7eb); user-select: none; }
  .wb-canvas-wrap { flex: 1; min-height: 0; overflow: hidden; position: relative; }
  .wb-prop-bar { display: flex; gap: 4px; padding: 4px 12px; border-bottom: 1px solid var(--color-border-primary, #e5e7eb); flex-wrap: wrap; align-items: center; position: relative; }
  .wb-prop-btn { padding: 2px 8px; border: 1px solid var(--color-border-primary, #e5e7eb); border-radius: 4px; background: var(--color-surface-primary, #ffffff); color: var(--color-text-primary, #374151); cursor: pointer; font-size: 12px; display: flex; align-items: center; gap: 2px; }
  .wb-prop-btn:hover { background: var(--color-surface-hover, rgba(0, 0, 0, 0.05)); }
  .wb-prop-label { font-size: 10px; text-transform: uppercase; }
  .wb-active { background: var(--color-primary, #6366f1); color: var(--color-text-inverse, #ffffff); }
  .wb-swatch { width: 14px; height: 14px; border-radius: 3px; border: 1px solid var(--color-border-primary, #e5e7eb); display: inline-block; }
  /* Hatch-style preview buttons: square, fixed size, show the pattern
     dataURL as background. background-image is set inline per button so
     it picks up the current fill color. */
  .wb-hatch-btn { width: 22px; height: 22px; padding: 0; background-repeat: repeat; background-size: 16px 16px; }
  .wb-popup { position: absolute; top: 100%; left: 16px; z-index: 10; display: flex; gap: 4px; flex-wrap: wrap; padding: 6px; background: var(--color-surface-primary, #ffffff); border: 1px solid var(--color-border-primary, #e5e7eb); border-radius: 6px; box-shadow: var(--shadow-lg, 0 4px 12px rgba(0,0,0,0.1)); align-items: center; }
  .wb-popup-wide { gap: 6px; min-width: 200px; }
  .wb-popup-label { width: 100%; font-size: 10px; color: var(--color-text-secondary, #6b7280); text-transform: uppercase; }
  .wb-popup-none { padding: 2px 8px; border: 1px solid var(--color-border-primary, #e5e7eb); border-radius: 4px; background: var(--color-surface-primary, #ffffff); color: var(--color-text-secondary, #6b7280); cursor: pointer; font-size: 11px; }
  .wb-popup-swatch { width: 22px; height: 22px; border-radius: 4px; border: 1px solid var(--color-border-primary, #e5e7eb); cursor: pointer; }
  .wb-popup-swatch:hover { transform: scale(1.15); }
  .wb-slider { width: 50px; accent-color: var(--color-primary, #6366f1); }
  .wb-slider-sm { width: 36px; }
  .wb-prop-val { font-size: 10px; color: var(--color-text-secondary, #6b7280); min-width: 28px; }
  .wb-select { font-size: 11px; padding: 2px 4px; border: 1px solid var(--color-border-primary, #e5e7eb); border-radius: 4px; background: var(--color-surface-primary, #ffffff); color: var(--color-text-primary, #374151); }
  .wb-color-input { width: 28px; height: 22px; border: 1px solid var(--color-border-primary, #e5e7eb); border-radius: 4px; padding: 0; cursor: pointer; }
  .wb-url-input { flex: 1; font-size: 11px; padding: 3px 6px; border: 1px solid var(--color-border-primary, #e5e7eb); border-radius: 4px; background: var(--color-surface-primary, #ffffff); color: var(--color-text-primary, #374151); min-width: 140px; }
</style>
