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
    Frame,
    registerFrame,
    registerFrameIdProperty,
    isFrameObject,
  } from './Frame';
  import { RoughCanvas } from 'roughjs/bin/canvas';
  import type { SketchyFillStyle } from '@utils/roughRender';
  import { migrateLegacyHatchObject } from '@utils/roughRender';
  import { installRoughPatch } from '@utils/roughRenderPatch';
  import PromptModal from '@components/PromptModal.svelte';

  registerFrame();
  registerFrameIdProperty();
  // Patch fabric shape prototypes once at module load — see
  // @utils/roughRenderPatch. Idempotent (sentinel-guarded), safe under HMR.
  installRoughPatch();

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  type Tool = 'select' | 'pen' | 'rect' | 'ellipse' | 'diamond' | 'line' | 'arrow' | 'text' | 'frame';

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

  // ── Pen prefs (§44) + global sketchy default (§45) ──
  // Persisted to localStorage as `hnotes_wb_prefs`. Pen color resolves
  // to themeInk() in onMount if no stored value.
  type PenStyle = 'solid' | 'dashed' | 'dotted';
  const PREFS_STORAGE_KEY = 'hnotes_wb_prefs';
  const LEGACY_PEN_STORAGE_KEY = 'hnotes_wb_pen';
  let penWidth = $state<number>(3);
  let penColor = $state<string>('');
  let penStyle = $state<PenStyle>('solid');
  let showPenColorPopup = $state(false);
  let globalSketchy = $state<boolean>(false);

  // §43 frame-rename modal state. `renameFrameId` is the target frame's
  // id — we look it up at submit time so a stale reference can't
  // out-survive a delete/restore cycle between dblclick and OK.
  let renameOpen = $state<boolean>(false);
  let renameDefault = $state<string>('');
  let renameFrameId = $state<string | null>(null);

  // RoughCanvas lives in onMount; bound to the same lower-canvas as
  // fabric. The prototype-level _render patch reaches it via the fabric
  // canvas's __roughCanvas stash.
  let roughCanvas: RoughCanvas | null = null;

  // Custom object fields whitelisted in canvas.toObject. The fabric.js
  // built-in props (left/top/width/height/etc.) ride along automatically;
  // these three are §45-specific. `frameId` is registered globally via
  // FabricObject.customProperties in ./Frame, so it round-trips without
  // needing a listing here.
  const HNOTES_CUSTOM_PROPS = ['sketchy', 'fillStyle', 'roughSeed'];

  function bumpActive(): void { activeKey++; }

  function getActiveObj() {
    void activeKey;
    return canvas?.getActiveObject() ?? null;
  }
  const activeObj = $derived(getActiveObj());

  const isGroupOrAS = $derived(
    activeObj?.type === 'group' || activeObj?.type === 'activeselection',
  );

  const curFill = $derived(typeof (activeObj as any)?.fill === 'string' ? (activeObj as any).fill : '');
  const curFillStyle = $derived<SketchyFillStyle>(
    ((activeObj as any)?.fillStyle as SketchyFillStyle | undefined) ?? 'solid',
  );
  const curSketchy = $derived<boolean>(Boolean((activeObj as any)?.sketchy));
  const curStroke = $derived(typeof (activeObj as any)?.stroke === 'string' ? (activeObj as any).stroke : '');
  const curOpacity = $derived(((activeObj as any)?.opacity ?? 1) * 100);
  const curStrokeWidth = $derived((activeObj as any)?.strokeWidth ?? 2);

  // ── Frame membership index ──
  let frameMemberIndex: Map<string, Set<import('fabric').FabricObject>> = new Map();
  let frameDragStash: Map<string, { lastLeft: number; lastTop: number; moving: boolean }> = new Map();

  // ── §46 viewport (pan + zoom) ──
  const ZOOM_MIN = 0.1;
  const ZOOM_MAX = 5;
  const ZOOM_STEP = 1.25;
  // Live zoom readout reads from canvas.getZoom() via the activeKey bump
  // pattern — wheel/zoom/reset all call bumpActive after mutating the
  // viewport so the % display refreshes.
  const curZoom = $derived.by(() => {
    void activeKey;
    return canvas?.getZoom() ?? 1;
  });
  // Pan-drag state. `panDrag.active` means the mouse is currently held
  // down with the pan modifier (spacebar or middle button). `panDrag.
  // spaceHeld` tracks the spacebar regardless of mouse state, so the
  // cursor can show grab even before mousedown.
  let panDrag = $state({ active: false, spaceHeld: false });
  let panLast = { x: 0, y: 0 };
  let panPrevSelection = true;

  function clampZoom(z: number): number {
    return Math.min(Math.max(z, ZOOM_MIN), ZOOM_MAX);
  }

  function zoomBy(factor: number): void {
    if (!canvas) return;
    const next = clampZoom(canvas.getZoom() * factor);
    canvas.zoomToPoint({ x: canvas.getWidth() / 2, y: canvas.getHeight() / 2 } as any, next);
    bumpActive();
  }

  function resetViewport(): void {
    if (!canvas) return;
    canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    canvas.requestRenderAll();
    bumpActive();
    persist();
  }

  // ── §46 viewport event handlers ──

  function onCanvasWheel(opt: any): void {
    if (!canvas) return;
    const e = opt.e as WheelEvent;
    e.preventDefault();
    e.stopPropagation();
    // Trackpad pinch comes in as Ctrl+wheel from the OS. Treat plain
    // wheel (mouse) and Ctrl+wheel (trackpad pinch) both as zoom.
    // Shift+wheel pans the X axis. Plain trackpad two-finger scroll
    // (no Ctrl) arrives with small deltas in both axes — treat that
    // as pan.
    const isPinchOrMouse = e.ctrlKey || (e.deltaY !== 0 && e.deltaX === 0 && !e.shiftKey);
    if (isPinchOrMouse) {
      const next = clampZoom(canvas.getZoom() * Math.pow(0.999, e.deltaY));
      canvas.zoomToPoint({ x: e.offsetX, y: e.offsetY } as any, next);
      bumpActive();
      schedulePersist();
      return;
    }
    if (e.shiftKey) {
      canvas.relativePan({ x: -e.deltaY, y: 0 } as any);
    } else {
      canvas.relativePan({ x: -e.deltaX, y: -e.deltaY } as any);
    }
    bumpActive();
    schedulePersist();
  }

  // Spacebar handling. Capture on keydown / release on keyup, but only
  // when the focused element isn't an input/textarea/contenteditable —
  // we don't want space to start a pan while the user is typing a frame
  // name into the rename modal.
  function onWindowKeyDown(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    // Skip when the user is typing into an input/textarea/contenteditable.
    // Covers the rename modal AND fabric's hidden IText edit-mode
    // textarea, so typing or backspacing while editing text doesn't
    // bubble out and delete the whole object.
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;

    if (e.code === 'Space') {
      if (!panDrag.spaceHeld) {
        panDrag.spaceHeld = true;
        if (canvas) canvas.defaultCursor = 'grab';
      }
      e.preventDefault();
      return;
    }

    if (e.code === 'Delete' || e.code === 'Backspace') {
      if (!canvas || !ready) return;
      if (canvas.getActiveObjects().length === 0) return;
      deleteSelected();
      e.preventDefault();
    }
  }

  function onWindowKeyUp(e: KeyboardEvent): void {
    if (e.code !== 'Space') return;
    panDrag.spaceHeld = false;
    if (canvas && !panDrag.active) canvas.defaultCursor = 'default';
  }

  function onWindowBlur(): void {
    // Browser blur (alt-tab, focus loss) can leave the space-held flag
    // stuck. Clear it.
    if (panDrag.spaceHeld || panDrag.active) {
      panDrag.spaceHeld = false;
      panDrag.active = false;
      if (canvas) canvas.defaultCursor = 'default';
    }
  }

  function onCanvasMouseDownForPan(opt: any): void {
    if (!canvas) return;
    const e = opt.e as MouseEvent;
    const wantsPan = panDrag.spaceHeld || e.button === 1;
    if (!wantsPan) return;
    // Pan only kicks in when the user isn't holding a draw tool;
    // otherwise shape/frame draw owns the mouse.
    if (tool !== 'select' && tool !== 'pen') return;
    panDrag.active = true;
    panLast = { x: e.clientX, y: e.clientY };
    panPrevSelection = canvas.selection ?? true;
    canvas.selection = false;
    canvas.defaultCursor = 'grabbing';
    canvas.discardActiveObject();
    canvas.requestRenderAll();
  }

  function onCanvasMouseMoveForPan(opt: any): void {
    if (!canvas || !panDrag.active) return;
    const e = opt.e as MouseEvent;
    const dx = e.clientX - panLast.x;
    const dy = e.clientY - panLast.y;
    panLast = { x: e.clientX, y: e.clientY };
    canvas.relativePan({ x: dx, y: dy } as any);
    bumpActive();
  }

  function onCanvasMouseUpForPan(): void {
    if (!canvas || !panDrag.active) return;
    panDrag.active = false;
    canvas.selection = panPrevSelection;
    canvas.defaultCursor = panDrag.spaceHeld ? 'grab' : 'default';
    schedulePersist();
  }

  // Debounce-persist via the existing scheduleSave so rapid wheel
  // events don't fire one save per tick. scheduleSave already debounces
  // internally; we re-serialise on every change and let it coalesce.
  function schedulePersist(): void {
    if (!ready) return;
    persist();
  }

  function rebuildMemberIndex(): void {
    if (!canvas) return;
    frameMemberIndex.clear();
    for (const obj of canvas.getObjects()) {
      // `frameId` is overloaded: on a Frame it's the frame's *own* id;
      // on every other object it's the id of the owning frame. Skip
      // frames here — including a frame in its own member set causes
      // recomputeFrameBounds to feed its current bbox back into the
      // new bbox calc and grow by 2*pad on every member move.
      if (isFrameObject(obj)) continue;
      const fid = (obj as any).frameId as string | undefined;
      if (fid) {
        let set = frameMemberIndex.get(fid);
        if (!set) { set = new Set(); frameMemberIndex.set(fid, set); }
        set.add(obj);
      }
    }
  }

  function findOwningFrame(obj: import('fabric').FabricObject): Frame | null {
    if (!canvas) return null;
    // Use the object's own center via getCenterPoint() — fabric handles
    // origin and scale internally, so we don't have to reimplement the
    // arithmetic (the previous origin/scale formula here was both
    // ignoring scale for non-center origins and over-counting it for
    // center, so the center was wrong for any scaled shape).
    const center = (obj as any).getCenterPoint?.() ?? {
      x: (obj.left ?? 0) + (obj.width ?? 0) / 2,
      y: (obj.top ?? 0) + (obj.height ?? 0) / 2,
    };
    const cx = center.x;
    const cy = center.y;
    // Walk the canvas live rather than reading from the `$derived`
    // allFrames snapshot — Svelte 5 $derived only re-evaluates when its
    // tracked deps change, and `canvas.getObjects()` is a method call
    // on a stable object reference. The snapshot stays empty as new
    // frames are added, so drag-end pairing was always missing them.
    let best: Frame | null = null;
    let bestArea = Infinity;
    for (const candidate of canvas.getObjects()) {
      if (!isFrameObject(candidate) || candidate === obj) continue;
      const frame = candidate as Frame;
      const fl = frame.left!;
      const ft = frame.top!;
      const fr = fl + frame.width! * (frame.scaleX ?? 1);
      const fb = ft + frame.height! * (frame.scaleY ?? 1);
      if (cx >= fl && cx <= fr && cy >= ft && cy <= fb) {
        const area =
          frame.width! * (frame.scaleX ?? 1) *
          frame.height! * (frame.scaleY ?? 1);
        if (area < bestArea) {
          bestArea = area;
          best = frame;
        }
      }
    }
    return best;
  }

  // ── Frame draw state ──
  let frameDraw = $state(false);
  let frameStartX = 0;
  let frameStartY = 0;
  let framePreview: Rect | null = null;

  function setupFrameDraw(): void {
    if (!canvas) return;
    canvas.isDrawingMode = false;
    canvas.selection = false;
    frameDraw = true;
    canvas.on('mouse:down', onFrameMouseDown);
    canvas.on('mouse:move', onFrameMouseMove);
    canvas.on('mouse:up', onFrameMouseUp);
  }

  function teardownFrameDraw(): void {
    if (!canvas) return;
    canvas.off('mouse:down', onFrameMouseDown);
    canvas.off('mouse:move', onFrameMouseMove);
    canvas.off('mouse:up', onFrameMouseUp);
    if (framePreview) { canvas.remove(framePreview); framePreview = null; }
    frameDraw = false;
  }

  function onFrameMouseDown(opt: any): void {
    if (!canvas) return;
    frameStartX = opt.scenePoint.x;
    frameStartY = opt.scenePoint.y;
    framePreview = new Rect({
      left: frameStartX, top: frameStartY, width: 0, height: 0,
      // Fabric v7 deprecated the 'left'/'top' origin defaults. Without
      // pinning these, the rect ends up centered on the cursor instead
      // of corner-anchored. See the analogous fix in the §41 group-draw.
      originX: 'left', originY: 'top',
      fill: 'rgba(59,130,246,0.08)',
      stroke: '#3b82f6', strokeWidth: 2, strokeDashArray: [8, 5],
      selectable: false, evented: false,
      excludeFromExport: true,
    });
    canvas.add(framePreview);
    canvas.requestRenderAll();
  }

  function onFrameMouseMove(opt: any): void {
    if (!canvas || !framePreview) return;
    const x = opt.scenePoint.x;
    const y = opt.scenePoint.y;
    const left = Math.min(frameStartX, x);
    const top = Math.min(frameStartY, y);
    framePreview.set({
      left, top,
      width: Math.abs(x - frameStartX),
      height: Math.abs(y - frameStartY),
    });
    // intersectsWithObject reads cached bounding-box coords; without
    // setCoords() it would test against the rect's original 0×0 box and
    // never match any inside objects on mouseup.
    framePreview.setCoords();
    canvas.requestRenderAll();
  }

  function onFrameMouseUp(_opt: any): void {
    if (!canvas) return;
    const rect = framePreview;
    framePreview = null;
    teardownFrameDraw();
    tool = 'select';
    canvas.selection = true;

    if (!rect) return;
    rect.setCoords();

    const inside = canvas.getObjects().filter(
      (obj) => obj !== rect && obj.intersectsWithObject(rect),
    );
    canvas.remove(rect);

    // Refuse to create a tiny frame from an accidental click with no
    // contents. A tiny frame *with* contents is still useful, so the
    // guard only fires when both are true.
    if (inside.length === 0 && rect.width! * rect.height! < 10) {
      canvas.requestRenderAll();
      return;
    }

    // Frames are containers, not Groups — objects lasso'd into a frame
    // stay on the canvas at their original positions; only their
    // `frameId` changes. Members move with the frame via the
    // object:moving propagation in onMount.
    const f = new Frame({
      left: rect.left!, top: rect.top!,
      width: Math.max(rect.width!, 10),
      height: Math.max(rect.height!, 10),
      name: nextFrameName(),
    });
    canvas.add(f);
    // Fabric adds new objects on top of the z-stack and hit-tests
    // top-down. With the frame on top, clicks on lassoed members would
    // hit the frame's bbox first and select the frame instead — so
    // freshly-lasso'd members became uneditable. Send the frame to the
    // back so members render above it and stay hit-testable.
    // (Drag-into-frame doesn't have this problem because the frame is
    // already below the dragged object in the z-stack.)
    canvas.sendObjectToBack(f);
    for (const obj of inside) {
      (obj as any).frameId = f.frameId;
    }
    rebuildMemberIndex();
    canvas.setActiveObject(f);
    canvas.fire('selection:created', { selected: [f] });
    canvas.requestRenderAll();
    bumpActive();
    persist();
  }

  function nextFrameName(): string {
    if (!canvas) return 'Frame 1';
    const nums: number[] = [];
    for (const obj of canvas.getObjects()) {
      if (isFrameObject(obj) && obj.name) {
        const m = obj.name.match(/^Frame\s+(\d+)$/);
        if (m) nums.push(parseInt(m[1], 10));
      }
    }
    const n = nums.length ? Math.max(...nums) + 1 : 1;
    return `Frame ${n}`;
  }

  // ── Frame rename on double-click ──
  function onCanvasDblClick(opt: any): void {
    if (!canvas) return;
    const target: any = opt.target;
    if (!isFrameObject(target)) return;
    const frame = target as Frame;
    renameFrameId = frame.frameId;
    renameDefault = frame.name;
    renameOpen = true;
  }

  function onRenameSubmit(value: string): void {
    const id = renameFrameId;
    renameOpen = false;
    renameFrameId = null;
    if (!id || !canvas) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    // Look up the frame by id at submit time — defends against the
    // frame being deleted between dblclick and OK.
    const frame = canvas
      .getObjects()
      .find((o) => isFrameObject(o) && (o as Frame).frameId === id) as Frame | undefined;
    if (!frame) return;
    frame.name = trimmed;
    canvas.requestRenderAll();
    persist();
  }

  function onRenameCancel(): void {
    renameOpen = false;
    renameFrameId = null;
  }

  // ── Group-based grouping (legacy Group button) ──
  function groupSelected(): void {
    if (!canvas) return;
    const sel = canvas.getActiveObjects();
    if (sel.length < 2) return;
    canvas.discardActiveObject();
    canvas.remove(...sel);
    let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
    for (const obj of sel) {
      const b = obj.getBoundingRect();
      minL = Math.min(minL, b.left);
      minT = Math.min(minT, b.top);
      maxR = Math.max(maxR, b.left + b.width);
      maxB = Math.max(maxB, b.top + b.height);
    }
    const pad = 12;
    const frame = new Rect({
      left: minL - pad, top: minT - pad,
      width: maxR - minL + pad * 2, height: maxB - minT + pad * 2,
      fill: 'transparent', stroke: '#3b82f6', strokeWidth: 2, strokeDashArray: [6, 4],
      selectable: false, evented: false,
    });
    const g = new Group([frame, ...sel], { subTargetCheck: true });
    canvas.add(g);
    canvas.setActiveObject(g);
    canvas.fire('selection:created', { selected: [g] });
    canvas.requestRenderAll();
    bumpActive();
    persist();
  }

  function ungroupSelected(): void {
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!active) return;
    if (isFrameObject(active)) {
      // Delete Frame, keep members
      const frame = active as Frame;
      for (const obj of canvas!.getObjects()) {
        if ((obj as any).frameId === frame.frameId) {
          (obj as any).frameId = null;
        }
      }
      canvas.remove(frame);
      frameMemberIndex.delete(frame.frameId);
      canvas.requestRenderAll();
      bumpActive();
      persist();
      return;
    }
    if (active.type === 'group') {
      const group = active as any;
      const children = group._objects ?? [];
      canvas.remove(group);
      for (const child of children) {
        if (child.type === 'rect' && child.fill === 'transparent' && Array.isArray(child.strokeDashArray)) continue;
        canvas.add(child);
      }
      canvas.requestRenderAll();
      bumpActive();
    }
  }

  // ── Property setters ──
  function setFill(color: string | null): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('fill', color ?? 'transparent');
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /** §45 — Set the rough.js fill style. Non-solid styles activate the
   *  patched _render path. Lazily seeds the shape so wobble patterns
   *  stay stable across renders. For Groups (e.g. the arrow), the
   *  fill style is set on every child — rough.js renders the children,
   *  not the Group itself. */
  function setFillStyle(style: SketchyFillStyle): void {
    const o = activeObj as any;
    if (!o || !canvas) return;
    forEachRoughTarget(o, (child) => {
      child.fillStyle = style;
      if (style !== 'solid' && typeof child.roughSeed !== 'number') {
        child.roughSeed = randomSeed();
      }
      syncRoughCaching(child);
    });
    // Group itself needs cache disabled so it doesn't blit an empty
    // cache canvas over the rough-rendered children.
    if (isFabricGroup(o)) {
      if (o.objectCaching !== false) { o.objectCaching = false; o.dirty = true; }
    }
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /** §45 — Toggle per-shape sketchy outline. For Groups, toggles every
   *  child plus the Group's cache flag. */
  function toggleSketchy(): void {
    const o = activeObj as any;
    if (!o || !canvas) return;
    // Use the top-level object's current state as the source of truth
    // for the toggle direction; otherwise children with mismatched
    // flags could flip in inconsistent directions.
    const next = !o.sketchy;
    forEachRoughTarget(o, (child) => {
      child.sketchy = next;
      if (next && typeof child.roughSeed !== 'number') {
        child.roughSeed = randomSeed();
      }
      syncRoughCaching(child);
    });
    o.sketchy = next; // also stamp the Group itself so curSketchy reads it
    if (isFabricGroup(o)) {
      if (next && o.objectCaching !== false) { o.objectCaching = false; o.dirty = true; }
    }
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }

  /** §45 — Fabric's per-object cache canvas is incompatible with
   *  rough.js because RoughCanvas draws to the *main* canvas. Disabling
   *  the cache forces fabric to call _render directly on the main
   *  canvas where rough.js is drawing. Persists via fabric's default
   *  serializer so the flag survives save/load. */
  function syncRoughCaching(o: any): void {
    const wantsRough = o?.sketchy === true ||
      (o?.fillStyle && o.fillStyle !== 'solid');
    if (wantsRough && o.objectCaching !== false) {
      o.objectCaching = false;
      o.dirty = true;
    }
  }

  /** Walk a fabric object treating Groups as a recursive container of
   *  their `_objects`. The callback fires on each leaf object whose
   *  rendering goes through the rough.js patches. */
  function forEachRoughTarget(o: any, fn: (child: any) => void): void {
    if (isFabricGroup(o)) {
      const children: any[] = o._objects ?? [];
      for (const child of children) forEachRoughTarget(child, fn);
    } else {
      fn(o);
    }
  }

  function isFabricGroup(o: any): boolean {
    return o?.type === 'group' || o?.type === 'Group';
  }

  function randomSeed(): number {
    return Math.floor(Math.random() * 2 ** 31);
  }

  /** Construction-time options for new shapes when globalSketchy is on. */
  function sketchyOptions(): {
    sketchy?: boolean;
    roughSeed?: number;
    objectCaching?: boolean;
  } {
    if (!globalSketchy) return {};
    return { sketchy: true, roughSeed: randomSeed(), objectCaching: false };
  }

  /** §45F — One-shot migration of §42 legacy hatch fields after
   *  loadFromJSON. Also runs syncRoughCaching for boards saved with
   *  sketchy/non-solid-fillStyle before the cache-disable fix. */
  function migrateLegacyHatchFields(c: Canvas): void {
    for (const obj of c.getObjects()) {
      migrateLegacyHatchObject(obj as unknown as Record<string, unknown>);
      syncRoughCaching(obj);
    }
  }

  /** §44 — Apply current pen style (dashed / dotted) to a Path produced
   *  by PencilBrush. Dash array scales with stroke width so thick
   *  strokes still read as broken. */
  function applyPenStyleToPath({ path }: { path?: any }): void {
    if (!path) return;
    const w = path.strokeWidth ?? penWidth ?? 1;
    if (penStyle === 'dashed') {
      path.set({ strokeDashArray: [w * 3, w * 2] });
    } else if (penStyle === 'dotted') {
      path.set({ strokeDashArray: [0, w * 2.5], strokeLineCap: 'round' });
    }
  }
  function setOpacity(value: number): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('opacity', value / 100);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  function setStroke(color: string | null): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('stroke', color ?? 'transparent');
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  function setStrokeWidth(value: number): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('strokeWidth', value);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  function setDashStyle(val: number[] | null): void {
    const o = activeObj; if (!o || !canvas) return;
    o.set('strokeDashArray', val);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
  }
  function applyGradient(): void {
    const o = activeObj; if (!o || !canvas) return;
    const dirs = [{ x1: 0, y1: 0, x2: 1, y2: 0 }, { x1: 0, y1: 0, x2: 0, y2: 1 }, { x1: 0, y1: 0, x2: 1, y2: 1 }, { x1: 1, y1: 0, x2: 0, y2: 1 }];
    const d = dirs[gradientDir];
    const grad = new Gradient({ type: 'linear', coords: { x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2 }, gradientUnits: 'objectBoundingBox' as any, colorStops: [{ offset: 0, color: gradientStop1 }, { offset: 1, color: gradientStop2 }] });
    o.set('fill', grad);
    canvas.requestRenderAll();
    canvas.fire('object:modified', { target: o });
    showGradientPopup = false;
  }
  async function applyPattern(): Promise<void> {
    const o = activeObj; if (!o || !canvas || !patternUrl.trim()) return;
    try {
      const imgEl = document.createElement('img'); imgEl.crossOrigin = 'anonymous';
      await new Promise<void>((res, rej) => { imgEl.onload = () => res(); imgEl.onerror = () => rej(new Error('Image load failed')); imgEl.src = patternUrl.trim(); });
      const pat = new Pattern({ source: imgEl, repeat: 'repeat' });
      o.set('fill', pat);
      canvas.requestRenderAll();
      canvas.fire('object:modified', { target: o });
      showPatternPopup = false; patternUrl = '';
    } catch {}
  }

  function cssVar(name: string, fallback: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }
  function themeBackground(): string { return cssVar('--color-surface-primary', getCurrentMode() === 'dark' ? '#1f2937' : '#ffffff'); }
  function themeInk(): string { return cssVar('--color-text-primary', '#374151'); }
  function serialize(): string {
    if (!canvas) return '';
    // toObject(propsToInclude) — required for §45's sketchy/fillStyle/
    // roughSeed custom fields. frameId rides through fabric's global
    // customProperties list (registered in Frame.ts).
    // §46 — viewport (pan + zoom) lives outside the per-object data;
    // serialise it separately. Older boards without this field fall
    // back to the identity matrix at load time.
    return JSON.stringify({
      kind: 'whiteboard',
      version: 1,
      fabric: canvas.toObject(HNOTES_CUSTOM_PROPS),
      viewport: canvas.viewportTransform,
    });
  }
  function persist(): void { if (!ready || !canvas) return; scheduleSave(serialize()); }

  function applyTool(next: Tool): void {
    if (tool === 'frame' && next !== 'frame') { teardownFrameDraw(); frameDraw = false; }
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
      (r as any).frameId = null; canvas.add(r); canvas.setActiveObject(r); canvas.fire('selection:created', { selected: [r] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'ellipse') {
      const e = new Ellipse({ left: 80, top: 80, rx: 80, ry: 55, fill: 'rgba(16,185,129,0.25)', stroke: '#10b981', strokeWidth: 2, ...sketchyOptions() });
      (e as any).frameId = null; canvas.add(e); canvas.setActiveObject(e); canvas.fire('selection:created', { selected: [e] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'diamond') {
      const d = new Polygon([{ x: 0, y: -50 }, { x: 50, y: 0 }, { x: 0, y: 50 }, { x: -50, y: 0 }], { left: 80, top: 80, fill: 'rgba(139,92,246,0.25)', stroke: '#8b5cf6', strokeWidth: 2, ...sketchyOptions() });
      (d as any).frameId = null; canvas.add(d); canvas.setActiveObject(d); canvas.fire('selection:created', { selected: [d] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'line') {
      const l = new Line([80, 110, 240, 110], { stroke: '#6366f1', strokeWidth: 3, ...sketchyOptions() });
      (l as any).frameId = null; canvas.add(l); canvas.setActiveObject(l); canvas.fire('selection:created', { selected: [l] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'arrow') {
      const pts: [number, number, number, number] = [80, 100, 220, 100];
      // Arrow is a Group of [shaft, head]. To render sketchy, each
      // child needs its own sketchy + seed flags (the prototype
      // patches act on the children, not the Group), and the Group
      // itself needs objectCaching:false so it doesn't blit an empty
      // cache canvas over the rough.js output. Separate sketchyOptions
      // calls give the two children distinct seeds for visual variety.
      const shaft = new Line(pts, { stroke: '#f59e0b', strokeWidth: 3, ...sketchyOptions() });
      const angle = Math.atan2(pts[3]-pts[1], pts[2]-pts[0]) + Math.PI/2;
      const head = new Triangle({ left: pts[2], top: pts[3], width: 12, height: 12, fill: '#f59e0b', angle: (angle*180)/Math.PI, originX: 'center', originY: 'bottom', ...sketchyOptions() });
      const g = new Group([shaft, head], { left: 80, top: 100, ...(globalSketchy ? { objectCaching: false } : {}) });
      canvas.add(g); canvas.setActiveObject(g); canvas.fire('selection:created', { selected: [g] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'text') {
      const t = new IText('Text', { left: 90, top: 90, fontSize: 22, fill: themeInk() });
      (t as any).frameId = null; canvas.add(t); canvas.setActiveObject(t); canvas.fire('selection:created', { selected: [t] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'frame') {
      setupFrameDraw();
    }
  }

  function deleteSelected(): void {
    if (!canvas) return;
    const sel = canvas.getActiveObjects();
    if (sel.length === 0) return;
    for (const obj of sel) {
      if (isFrameObject(obj)) {
        const fid = (obj as Frame).frameId;
        for (const o of canvas!.getObjects()) {
          if ((o as any).frameId === fid) (o as any).frameId = null;
        }
        frameMemberIndex.delete(fid);
      }
    }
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

    // §44 + §45 prefs hydration. Falls back to legacy `hnotes_wb_pen` key
    // if `hnotes_wb_prefs` is absent (renamed in §45A to cover sketchy).
    try {
      let raw = localStorage.getItem(PREFS_STORAGE_KEY);
      let migrating = false;
      if (!raw) {
        raw = localStorage.getItem(LEGACY_PEN_STORAGE_KEY);
        migrating = !!raw;
      }
      if (raw) {
        const p = JSON.parse(raw) as Partial<{
          width: number; color: string; style: PenStyle; globalSketchy: boolean;
        }>;
        if (typeof p.width === 'number' && p.width > 0 && p.width <= 100) penWidth = p.width;
        if (typeof p.color === 'string') penColor = p.color;
        if (p.style === 'solid' || p.style === 'dashed' || p.style === 'dotted') penStyle = p.style;
        if (typeof p.globalSketchy === 'boolean') globalSketchy = p.globalSketchy;
      }
      if (migrating) {
        try {
          localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({
            width: penWidth, color: penColor, style: penStyle, globalSketchy,
          }));
          localStorage.removeItem(LEGACY_PEN_STORAGE_KEY);
        } catch {}
      }
    } catch {}
    if (!penColor) penColor = themeInk();

    (async () => {
      await loadWhiteboard(path);
      if (disposed) return;
      canvas = new Canvas(canvasEl, { backgroundColor: themeBackground(), preserveObjectStacking: true, selection: true });
      // §45 — RoughCanvas bound to the same lower-canvas. Stashed on the
      // fabric canvas so the prototype-level _render patch can reach it.
      roughCanvas = new RoughCanvas(canvasEl);
      (canvas as unknown as { __roughCanvas: RoughCanvas }).__roughCanvas = roughCanvas;
      fitCanvasToWrap();
      const data = getCurrentData() as
        | { fabric?: object; viewport?: number[] }
        | null;
      if (data?.fabric) {
        try {
          await canvas.loadFromJSON(data.fabric);
          // §45F — migrate legacy §42 hatch fields + ensure cache-disable
          // for any sketchy/non-solid shapes saved before that fix landed.
          migrateLegacyHatchFields(canvas);
          // §46D — restore viewport (pan + zoom). Boards saved before
          // §46 lack this field; fall through to identity.
          if (Array.isArray(data.viewport) && data.viewport.length === 6) {
            canvas.setViewportTransform(data.viewport as any);
          }
          canvas.backgroundColor = themeBackground();
          canvas.requestRenderAll();
        } catch {}
      }
      rebuildMemberIndex();
      nextFrameName(); // seed counter
      ready = true;

      // §44 — apply current pen dash style to each new Path *before*
      // persist() serializes it. Registering this before persist ensures
      // the dash properties are baked into the saved JSON for the stroke.
      canvas.on('path:created', applyPenStyleToPath);

      canvas.on('object:added', persist);
      canvas.on('object:modified', (e: any) => {
        persist();
        const obj = e.target;
        if (!obj || !ready) return;
        if (!isFrameObject(obj)) {
          // 43C: single object modified — recompute its own membership.
          // The frame keeps whatever size the user drew or manually
          // resized to; moving members doesn't reshape it.
          const owner = findOwningFrame(obj);
          (obj as any).frameId = owner ? owner.frameId : null;
          rebuildMemberIndex();
        } else {
          // Frame was modified (resize/scale/move): re-check every
          // current member against the new frame bounds, so shrinking a
          // frame past a member unlinks it — matching the drag-out
          // semantics. For a pure move (no scale) this is a no-op
          // because members were translated with the frame in lockstep
          // and their relative containment didn't change.
          const frame = obj as Frame;
          const oldMembers = frameMemberIndex.get(frame.frameId);
          if (oldMembers && oldMembers.size > 0) {
            for (const member of Array.from(oldMembers)) {
              const owner = findOwningFrame(member);
              (member as any).frameId = owner ? owner.frameId : null;
            }
            rebuildMemberIndex();
          }
        }
        bumpActive();
      });
      canvas.on('object:removed', () => { rebuildMemberIndex(); persist(); });
      canvas.on('path:created', persist);

      // Frame drag propagation. Arm the stash on mouse:down, translate
      // members on each object:moving, disarm on mouse:up. Anchoring on
      // mouse:down (rather than the first object:moving event) ensures
      // the gesture lifecycle is deterministic — clicks that fabric
      // accompanies with a stray object:moving event no longer
      // accumulate stale-delta drift into the member positions.
      canvas.on('mouse:down', (e: any) => {
        const t = e.target;
        if (!t || !isFrameObject(t)) return;
        const f = t as Frame;
        frameDragStash.set(f.frameId, {
          lastLeft: f.left!,
          lastTop: f.top!,
          moving: true,
        });
      });

      canvas.on('object:moving', (e: any) => {
        const obj = e.target;
        if (!obj || !isFrameObject(obj) || !ready) return;
        const frame = obj as Frame;
        const stash = frameDragStash.get(frame.frameId);
        // No mouse:down arming → this object:moving event wasn't started
        // by a real drag. Refuse to translate members.
        if (!stash || !stash.moving) return;
        const members = frameMemberIndex.get(frame.frameId);
        if (!members || members.size === 0) {
          stash.lastLeft = frame.left!;
          stash.lastTop = frame.top!;
          return;
        }
        const dx = frame.left! - stash.lastLeft;
        const dy = frame.top! - stash.lastTop;
        if (dx === 0 && dy === 0) return;
        stash.lastLeft = frame.left!;
        stash.lastTop = frame.top!;
        for (const m of members) {
          m.set({ left: (m.left ?? 0) + dx, top: (m.top ?? 0) + dy });
          m.setCoords();
        }
      });

      canvas.on('mouse:up', () => {
        for (const [, stash] of frameDragStash) stash.moving = false;
      });

      canvas.on('selection:created', bumpActive);
      canvas.on('selection:updated', bumpActive);
      canvas.on('selection:cleared', bumpActive);

      canvas.on('mouse:dblclick', onCanvasDblClick);

      // §46A — mouse wheel: zoom by default (anchored on the cursor),
      // pan horizontally with Shift, pan both axes for two-finger
      // trackpad scroll. Browsers map trackpad pinch to Ctrl+wheel —
      // treat that as zoom too.
      canvas.on('mouse:wheel', onCanvasWheel);

      // §46B — pan via spacebar or middle-click drag. These run alongside
      // (not instead of) other mouse handlers; the pan guard checks
      // panDrag.spaceHeld / e.button before doing anything.
      canvas.on('mouse:down', onCanvasMouseDownForPan);
      canvas.on('mouse:move', onCanvasMouseMoveForPan);
      canvas.on('mouse:up', onCanvasMouseUpForPan);

      window.addEventListener('resize', handleResize);
      window.addEventListener('keydown', onWindowKeyDown);
      window.addEventListener('keyup', onWindowKeyUp);
      window.addEventListener('blur', onWindowBlur);
    })();
    return () => { disposed = true; };
  });

  $effect(() => {
    void getCurrentMode();
    if (canvas && ready) { canvas.backgroundColor = themeBackground(); canvas.requestRenderAll(); }
  });

  // §44/§45 — persist prefs whenever any of them change.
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
    } catch {}
  });

  // §44 — push live pen settings to the brush while pen is active so
  // the next stroke picks up changes without requiring a tool re-pick.
  $effect(() => {
    if (!canvas || tool !== 'pen') return;
    const brush = canvas.freeDrawingBrush;
    if (!brush) return;
    brush.width = penWidth;
    brush.color = penColor || themeInk();
  });

  onDestroy(() => {
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('keydown', onWindowKeyDown);
    window.removeEventListener('keyup', onWindowKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    teardownFrameDraw();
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
      <button class="wb-tool" class:active={frameDraw} onclick={() => applyTool('frame')} title="Draw a Frame around objects">⊞ Frame</button>
      <button class="wb-tool" onclick={() => groupSelected()} title="Group selected (legacy)">⊞ Group</button>
      <button class="wb-tool" onclick={() => ungroupSelected()} title="Ungroup / Delete Frame">⊟ Ungroup</button>
      <span class="wb-sep">|</span>
      <span class="wb-section">Actions</span>
      <button class="wb-tool" class:active={tool === 'select'} onclick={() => applyTool('select')} title="Select">▭ Select</button>
      <button class="wb-tool wb-tool-danger" onclick={deleteSelected} title="Delete selected">🗑️ Delete</button>
      <span class="wb-sep">|</span>
      <!-- §45 — global default: newly-created shapes are born sketchy
           when this is on. Existing shapes are not retroactively touched. -->
      <button class="wb-tool" class:active={globalSketchy} onclick={() => { globalSketchy = !globalSketchy; }} title="New shapes default to sketchy">✎ Sketchy</button>
      <span class="wb-sep">|</span>
      <!-- §46 — zoom controls. − / + step by ZOOM_STEP center-anchored,
           % shows current zoom and resets to 100% on click. Live wheel
           zoom is handled by onCanvasWheel. -->
      <button class="wb-tool wb-zoom-btn" onclick={() => zoomBy(1 / ZOOM_STEP)} title="Zoom out">−</button>
      <button class="wb-tool wb-zoom-readout" onclick={resetViewport} title="Reset zoom to 100%">{Math.round(curZoom * 100)}%</button>
      <button class="wb-tool wb-zoom-btn" onclick={() => zoomBy(ZOOM_STEP)} title="Zoom in">+</button>
      <span class="wb-status-sep">
        {#if saving}<span class="wb-status">Saving…</span>
        {:else if dirty}<span class="wb-status wb-status-dirty">Unsaved changes</span>
        {:else}<span class="wb-status">Saved</span>{/if}
      </span>
    </div>

    {#if tool === 'pen'}
      <!-- §44 — pen properties: color, width, dash style. -->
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

    {#if activeObj && !isGroupOrAS}
      <div class="wb-prop-bar">
        <span class="wb-section">Fill</span>
        <button class="wb-prop-btn" onclick={() => { showBorderPopup = false; showGradientPopup = false; showPatternPopup = false; showFillPopup = !showFillPopup; }} title="Fill color">
          <span class="wb-swatch" style="background-color: {curFill || 'transparent'}"></span>
        </button>
        {#if showFillPopup}
          <div class="wb-popup"><button class="wb-popup-none" onclick={() => { setFill(null); showFillPopup = false; }}>None</button>
            {#each PALETTE as c}<button class="wb-popup-swatch" style="background-color: {c}" onclick={() => { setFill(c); showFillPopup = false; }}></button>{/each}</div>
        {/if}
        <!-- §45 — fill style: rough.js renders the fill as hand-drawn
             lines when non-solid. Patched _render dispatches accordingly. -->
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
        <!-- §45 — per-shape sketchy outline toggle. -->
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

<PromptModal
  isOpen={renameOpen}
  title="Rename frame"
  message="New name for this frame:"
  defaultValue={renameDefault}
  placeholder="Frame name"
  onSubmit={onRenameSubmit}
  onCancel={onRenameCancel}
/>

<style>
  .wb-root { display: flex; flex-direction: column; height: 100%; width: 100%; }
  .wb-status { font-size: 12px; color: var(--color-text-secondary, #6b7280); }
  .wb-status-dirty { color: var(--color-warning, #d97706); }
  .wb-status-sep { margin-left: auto; display: flex; align-items: center; }
  .wb-tool { padding: 4px 10px; border: 1px solid var(--color-border-primary, #e5e7eb); border-radius: var(--border-radius-md); background: var(--color-surface-primary, #ffffff); color: var(--color-text-primary, #374151); cursor: pointer; font-size: 13px; }
  .wb-zoom-btn { font-weight: 600; min-width: 28px; padding: 4px 6px; }
  .wb-zoom-readout { font-family: var(--font-mono, monospace); font-size: 11px; min-width: 48px; padding: 4px 6px; text-align: center; }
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
