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
  import { RoughCanvas } from 'roughjs/bin/canvas';
  import type { SketchyFillStyle } from '@utils/roughRender';
  import { migrateLegacyHatchObject } from '@utils/roughRender';
  import { installRoughPatch } from '@utils/roughRenderPatch';

  // Patch fabric shape prototypes the first time this module loads.
  // Idempotent — subsequent module evaluations (HMR / second mount) are
  // no-ops. Must happen before any shape is constructed, so this lives
  // at top-level rather than inside onMount.
  installRoughPatch();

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
  // One RoughCanvas bound to the same <canvas> element. Created once in
  // onMount, reused for every render — rough.js does no internal caching
  // of its own, but constructing the wrapper is cheap. Shape `_render`
  // overrides reach into this via a module-scoped accessor (set during
  // canvas init below).
  let roughCanvas: import('roughjs/bin/canvas').RoughCanvas | null = null;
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

  // ── Whiteboard preferences (§44 pen + §45 sketchy default) ──
  // Persisted to localStorage as `hnotes_wb_prefs`. Renamed from the
  // §44-only `hnotes_wb_pen` key to reflect the expanded scope —
  // migration in onMount reads the old key if `hnotes_wb_prefs` is
  // missing. `penColor` is resolved in onMount because themeInk() reads
  // CSS variables off document — initial '' here just means "use
  // themeInk() as the default when there's no stored value."
  type PenStyle = 'solid' | 'dashed' | 'dotted';
  const PREFS_STORAGE_KEY = 'hnotes_wb_prefs';
  const LEGACY_PEN_STORAGE_KEY = 'hnotes_wb_pen';
  let penWidth = $state<number>(3);
  let penColor = $state<string>('');
  let penStyle = $state<PenStyle>('solid');
  let showPenColorPopup = $state(false);
  // §45 — global default for the sketchy toggle. When true, every new
  // shape gets `sketchy = true` at construction. Existing shapes are
  // unaffected. Persisted alongside the pen settings.
  let globalSketchy = $state<boolean>(false);

  function bumpActive(): void { activeKey++; }

  function getActiveObj() {
    void activeKey;
    return canvas?.getActiveObject() ?? null;
  }
  const activeObj = $derived(getActiveObj());

  const isGroup = $derived(
    activeObj?.type === 'group' || activeObj?.type === 'activeselection',
  );

  // §45: fill is always a color string (or 'transparent'). The fill
  // *style* (solid / hachure / cross-hatch / dots / zigzag) lives on
  // the object as a custom `fillStyle` field — when non-solid, the
  // patched _render dispatches to rough.js so the fill is drawn as
  // hand-sketched lines instead of a flat region. `sketchy` controls
  // the outline wobble independently.
  const curFill = $derived(
    typeof (activeObj as any)?.fill === 'string' ? (activeObj as any).fill : '',
  );
  const curFillStyle = $derived<SketchyFillStyle>(
    ((activeObj as any)?.fillStyle as SketchyFillStyle | undefined) ?? 'solid',
  );
  const curSketchy = $derived<boolean>(Boolean((activeObj as any)?.sketchy));
  const curStroke = $derived(typeof (activeObj as any)?.stroke === 'string' ? (activeObj as any).stroke : '');
  const curOpacity = $derived(((activeObj as any)?.opacity ?? 1) * 100);
  const curStrokeWidth = $derived((activeObj as any)?.strokeWidth ?? 2);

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
   * Set the fill color directly. `fill` is always a color string (or
   * 'transparent') in the §45 model — the fill *style* lives on a
   * separate `fillStyle` field that the patched _render reads.
   */
  function setFill(color: string | null): void {
    const o = activeObj;
    if (!o || !canvas) return;
    o.set('fill', color ?? 'transparent');
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /**
   * Set the rough.js fill style for the active shape. Setting anything
   * other than 'solid' (or setting sketchy) triggers the patched
   * _render to dispatch through rough.js. Ensures a stable `roughSeed`
   * is present so the generated wobble pattern doesn't reshuffle on
   * the next render.
   */
  function setFillStyle(style: SketchyFillStyle): void {
    const o = activeObj as any;
    if (!o || !canvas) return;
    o.fillStyle = style;
    if (style !== 'solid' && typeof o.roughSeed !== 'number') {
      o.roughSeed = randomSeed();
    }
    syncRoughCaching(o);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /**
   * Toggle the per-shape sketchy outline. Mirrors `setFillStyle`'s seed
   * bookkeeping — ensures a stable seed so wobbles don't reshuffle on
   * the next render.
   */
  function toggleSketchy(): void {
    const o = activeObj as any;
    if (!o || !canvas) return;
    const next = !o.sketchy;
    o.sketchy = next;
    if (next && typeof o.roughSeed !== 'number') {
      o.roughSeed = randomSeed();
    }
    syncRoughCaching(o);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /**
   * Fabric defaults `objectCaching: true` per shape and calls `_render`
   * with an *offscreen* cache canvas's ctx, blitting that cache to the
   * main canvas afterward. RoughCanvas is bound to the main canvas at
   * construction, so its draws land on the main canvas — and then the
   * (empty) offscreen cache blits over them, painting the shape into
   * invisibility. Disabling objectCaching forces fabric to render the
   * shape directly to the main canvas, where rough.js is drawing.
   *
   * Idempotent — only flips the flag when the desired state differs.
   * `dirty = true` ensures fabric clears any prior cache canvas on the
   * next render cycle.
   */
  function syncRoughCaching(o: any): void {
    const wantsRough = o?.sketchy === true ||
      (o?.fillStyle && o.fillStyle !== 'solid');
    if (wantsRough && o.objectCaching !== false) {
      o.objectCaching = false;
      o.dirty = true;
    }
  }

  /** 31-bit non-negative integer seed for rough.js. */
  function randomSeed(): number {
    return Math.floor(Math.random() * 2 ** 31);
  }

  /**
   * Walk every object after `canvas.loadFromJSON` and rewrite legacy
   * §42 hatch fields to the §45 rough.js fields. Idempotent —
   * subsequent calls find no legacy fields and do nothing. The
   * rewritten objects save in the new shape on the next persist().
   *
   * Also runs `syncRoughCaching` on every object so any pre-existing
   * sketchy or non-solid-fillStyle shape gets `objectCaching: false`,
   * even if it was saved before that flag was being persisted.
   */
  function migrateLegacyHatchFields(c: Canvas): void {
    for (const obj of c.getObjects()) {
      migrateLegacyHatchObject(obj as unknown as Record<string, unknown>);
      syncRoughCaching(obj);
    }
  }

  /**
   * Construction-time options for newly-created shapes. When the global
   * sketchy default is on, every new shape is born with `sketchy: true`,
   * a stable seed, and `objectCaching: false` — see syncRoughCaching for
   * why fabric's per-object cache is incompatible with rough.js renders.
   */
  function sketchyOptions(): {
    sketchy?: boolean;
    roughSeed?: number;
    objectCaching?: boolean;
  } {
    if (!globalSketchy) return {};
    return { sketchy: true, roughSeed: randomSeed(), objectCaching: false };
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

  // Custom object fields whitelisted in canvas.toObject. Fabric drops
  // any prop not listed here when serialising, even when stamped on
  // the object. Legacy §42 fields (`fillHatchStyle` / `fillHatchColor`)
  // are intentionally not listed — `migrateLegacyHatchFields` rewrites
  // them to `fillStyle` on load, after which they're discarded.
  const HNOTES_CUSTOM_PROPS = ['sketchy', 'fillStyle', 'roughSeed'];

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
      brush.width = penWidth;
      brush.color = penColor || themeInk();
      canvas.freeDrawingBrush = brush;
      return;
    }
    if (next === 'rect') {
      const r = new Rect({ left: 80, top: 80, width: 160, height: 100, fill: 'rgba(99,102,241,0.25)', stroke: '#6366f1', strokeWidth: 2, ...sketchyOptions() });
      canvas.add(r);
      canvas.setActiveObject(r);
      canvas.fire('selection:created', { selected: [r] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'ellipse') {
      const e = new Ellipse({ left: 80, top: 80, rx: 80, ry: 55, fill: 'rgba(16,185,129,0.25)', stroke: '#10b981', strokeWidth: 2, ...sketchyOptions() });
      canvas.add(e);
      canvas.setActiveObject(e);
      canvas.fire('selection:created', { selected: [e] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'diamond') {
      const size = 50;
      const d = new Polygon([{ x: 0, y: -size }, { x: size, y: 0 }, { x: 0, y: size }, { x: -size, y: 0 }], { left: 80, top: 80, fill: 'rgba(139,92,246,0.25)', stroke: '#8b5cf6', strokeWidth: 2, ...sketchyOptions() });
      canvas.add(d);
      canvas.setActiveObject(d);
      canvas.fire('selection:created', { selected: [d] });
      bumpActive();
      tool = 'select'; canvas.selection = true;
    } else if (next === 'line') {
      const l = new Line([80, 110, 240, 110], { stroke: '#6366f1', strokeWidth: 3, ...sketchyOptions() });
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

    // Hydrate prefs from localStorage. Corrupt JSON or a stale shape
    // silently falls through to defaults — never throws. Falls back to
    // the legacy `hnotes_wb_pen` key if `hnotes_wb_prefs` is absent,
    // and deletes the legacy key after a successful migration.
    try {
      let raw = localStorage.getItem(PREFS_STORAGE_KEY);
      let migrating = false;
      if (!raw) {
        raw = localStorage.getItem(LEGACY_PEN_STORAGE_KEY);
        migrating = !!raw;
      }
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          width: number;
          color: string;
          style: PenStyle;
          globalSketchy: boolean;
        }>;
        if (typeof parsed.width === 'number' && parsed.width > 0 && parsed.width <= 100) {
          penWidth = parsed.width;
        }
        if (typeof parsed.color === 'string') penColor = parsed.color;
        if (
          parsed.style === 'solid' ||
          parsed.style === 'dashed' ||
          parsed.style === 'dotted'
        ) {
          penStyle = parsed.style;
        }
        if (typeof parsed.globalSketchy === 'boolean') globalSketchy = parsed.globalSketchy;
      }
      if (migrating) {
        // Rewrite under the new key right away; the persist $effect below
        // will keep it in sync going forward.
        try {
          localStorage.setItem(
            PREFS_STORAGE_KEY,
            JSON.stringify({ width: penWidth, color: penColor, style: penStyle, globalSketchy }),
          );
          localStorage.removeItem(LEGACY_PEN_STORAGE_KEY);
        } catch { /* drop */ }
      }
    } catch { /* corrupt — leave defaults */ }
    if (!penColor) penColor = themeInk();

    (async () => {
      await loadWhiteboard(path);
      if (disposed) return;

      canvas = new Canvas(canvasEl, { backgroundColor: themeBackground(), preserveObjectStacking: true, selection: true });
      // Bind RoughCanvas to fabric's lower-canvas element. Fabric's
      // _render hands shape classes a context that's already translated
      // to the shape's origin, so rough.js draws in the same frame.
      // Stash on the fabric Canvas so the prototype-level _render
      // patches (45B) can reach it via `this.canvas.__roughCanvas`
      // without needing closure access to this component scope.
      roughCanvas = new RoughCanvas(canvasEl);
      (canvas as unknown as { __roughCanvas: RoughCanvas }).__roughCanvas = roughCanvas;
      fitCanvasToWrap();

      const data = getCurrentData() as { fabric?: object } | null;
      if (data?.fabric) {
        try {
          await canvas.loadFromJSON(data.fabric);
          // §45F: one-shot migration of §42 legacy hatch fields into the
          // rough.js model. Idempotent — objects with no `fillHatchStyle`
          // are untouched.
          migrateLegacyHatchFields(canvas);
          canvas.backgroundColor = themeBackground();
          canvas.requestRenderAll();
        } catch { /* corrupt */ }
      }
      ready = true;

      // Pen dash style: apply strokeDashArray to each new pen Path *before*
      // persist() serializes it. Registering this handler before the
      // persist() one ensures the dash properties are baked into the saved
      // JSON for the same stroke.
      canvas.on('path:created', applyPenStyleToPath);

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

  /**
   * Apply the current pen style (dashed / dotted) to a freshly-created
   * Path produced by the PencilBrush. Dash and gap lengths scale with
   * the actual stroke width — fixed values like [8, 4] visually blur
   * together once the stroke gets thick enough that the gap is smaller
   * than the line. Expressing the array as multiples of strokeWidth
   * keeps the dash/gap ratio constant at every width.
   *
   * Ratios picked empirically:
   *   dashed  → dash = 3× width, gap = 2× width  (clearly broken at any width)
   *   dotted  → gap  = 2.5× width                (round caps make each dash
   *             a circle of diameter=width; gap 2.5× separates them well)
   *
   * Solid leaves the path untouched — fabric's default Path is solid.
   */
  function applyPenStyleToPath({ path }: { path?: any }): void {
    if (!path) return;
    const w = path.strokeWidth ?? penWidth ?? 1;
    if (penStyle === 'dashed') {
      path.set({ strokeDashArray: [w * 3, w * 2] });
    } else if (penStyle === 'dotted') {
      // Zero-length dashes + round caps render as evenly-spaced dots.
      path.set({ strokeDashArray: [0, w * 2.5], strokeLineCap: 'round' });
    }
  }

  /**
   * Persist pen settings to localStorage on every change. localStorage
   * quota errors and other failures are swallowed — the editor still
   * functions; only the cross-session persistence is lost.
   */
  $effect(() => {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({
          width: penWidth,
          color: penColor,
          style: penStyle,
          globalSketchy,
        }),
      );
    } catch { /* quota / private mode — drop */ }
  });

  /**
   * Push live pen settings to the brush while the pen is active so the
   * next stroke picks up changes without requiring a tool re-pick.
   */
  $effect(() => {
    if (!canvas || tool !== 'pen') return;
    const brush = canvas.freeDrawingBrush;
    if (!brush) return;
    brush.width = penWidth;
    brush.color = penColor || themeInk();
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
      <span class="wb-sep">|</span>
      <!-- §45 global default: when on, newly-created shapes are born
           with sketchy = true. Existing shapes are not retroactively
           changed; this only affects what `applyTool` constructs. -->
      <button class="wb-tool" class:active={globalSketchy} onclick={() => { globalSketchy = !globalSketchy; }} title="New shapes default to sketchy">✎ Sketchy</button>
      <span class="wb-status-sep">
        {#if saving}<span class="wb-status">Saving…</span>
        {:else if dirty}<span class="wb-status wb-status-dirty">Unsaved changes</span>
        {:else}<span class="wb-status">Saved</span>{/if}
      </span>
    </div>

    {#if tool === 'pen'}
      <!-- §44 pen properties: color / width / style. Mirrors the shape
           property bar below. State lives in localStorage; the brush
           picks up changes live via the $effect upstream. -->
      <div class="wb-prop-bar">
        <span class="wb-section">Pen</span>
        <button class="wb-prop-btn" onclick={() => { showPenColorPopup = !showPenColorPopup; }} title="Pen color">
          <span class="wb-swatch" style="background-color: {penColor || 'transparent'}"></span>
        </button>
        {#if showPenColorPopup}
          <div class="wb-popup"><button class="wb-popup-none" onclick={() => { penColor = themeInk(); showPenColorPopup = false; }}>Default</button>
            {#each PALETTE as c}<button class="wb-popup-swatch" style="background-color: {c}" onclick={() => { penColor = c; showPenColorPopup = false; }}></button>{/each}</div>
        {/if}
        <span class="wb-sep">|</span>
        <span class="wb-section">Width</span>
        <input type="range" class="wb-slider wb-slider-sm" min="1" max="10" value={penWidth} oninput={(e) => { penWidth = Number(e.currentTarget.value); }} />
        <span class="wb-prop-val">{penWidth}px</span>
        <span class="wb-sep">|</span>
        <span class="wb-section">Style</span>
        <button class="wb-prop-btn" class:wb-active={penStyle === 'solid'} onclick={() => { penStyle = 'solid'; }} title="Solid">━</button>
        <button class="wb-prop-btn" class:wb-active={penStyle === 'dashed'} onclick={() => { penStyle = 'dashed'; }} title="Dashed">╌</button>
        <button class="wb-prop-btn" class:wb-active={penStyle === 'dotted'} onclick={() => { penStyle = 'dotted'; }} title="Dotted">⋯</button>
      </div>
    {/if}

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
        <!-- §45 fill style: drawn by rough.js when non-solid. The
             obj.fill stays a color string; the chosen `fillStyle` lives
             on the object and the patched _render dispatches accordingly. -->
        <button class="wb-prop-btn" class:wb-active={curFillStyle === 'solid'} onclick={() => setFillStyle('solid')} title="Solid fill">■</button>
        <button class="wb-prop-btn" class:wb-active={curFillStyle === 'hachure'} onclick={() => setFillStyle('hachure')} title="Hachure fill">▥</button>
        <button class="wb-prop-btn" class:wb-active={curFillStyle === 'cross-hatch'} onclick={() => setFillStyle('cross-hatch')} title="Cross-hatch fill">▦</button>
        <button class="wb-prop-btn" class:wb-active={curFillStyle === 'dots'} onclick={() => setFillStyle('dots')} title="Dot fill">⠿</button>
        <button class="wb-prop-btn" class:wb-active={curFillStyle === 'zigzag'} onclick={() => setFillStyle('zigzag')} title="Zigzag fill">⌇</button>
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
        <!-- §45 sketchy toggle: toggles the per-shape wobble. Patched
             _render reads `obj.sketchy` and dispatches to rough.js. -->
        <button class="wb-prop-btn wb-prop-label" class:wb-active={curSketchy} onclick={toggleSketchy} title="Toggle sketchy outline">Sketchy</button>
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
