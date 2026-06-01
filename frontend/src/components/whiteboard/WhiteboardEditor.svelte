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

  registerFrame();
  registerFrameIdProperty();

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
  const curStroke = $derived(typeof (activeObj as any)?.stroke === 'string' ? (activeObj as any).stroke : '');
  const curOpacity = $derived(((activeObj as any)?.opacity ?? 1) * 100);
  const curStrokeWidth = $derived((activeObj as any)?.strokeWidth ?? 2);

  // ── Frame membership index ──
  let frameMemberIndex: Map<string, Set<import('fabric').FabricObject>> = new Map();
  let frameDragStash: Map<string, { lastLeft: number; lastTop: number; moving: boolean }> = new Map();

  function rebuildMemberIndex(): void {
    if (!canvas) return;
    frameMemberIndex.clear();
    for (const obj of canvas.getObjects()) {
      const fid = (obj as any).frameId as string | undefined;
      if (fid) {
        let set = frameMemberIndex.get(fid);
        if (!set) { set = new Set(); frameMemberIndex.set(fid, set); }
        set.add(obj);
      }
    }
  }

  const allFrames = $derived(
    canvas?.getObjects().filter(isFrameObject) as Frame[] ?? [],
  );

  function findOwningFrame(obj: import('fabric').FabricObject): Frame | null {
    if (!canvas) return null;
    const cx = obj.left! + (obj.width! * (obj.originX === 'center' ? 0 : obj.scaleX! / 2)) / (obj.scaleX! || 1);
    const cy = obj.top! + (obj.height! * (obj.originY === 'center' ? 0 : obj.scaleY! / 2)) / (obj.scaleY! || 1);
    let best: Frame | null = null;
    let bestArea = Infinity;
    for (const frame of allFrames) {
      if (frame === obj) continue;
      const fl = frame.left!;
      const ft = frame.top!;
      const fr = fl + frame.width! * frame.scaleX!;
      const fb = ft + frame.height! * frame.scaleY!;
      if (cx >= fl && cx <= fr && cy >= ft && cy <= fb) {
        const area = frame.width! * frame.scaleX! * frame.height! * frame.scaleY!;
        if (area < bestArea) {
          bestArea = area;
          best = frame;
        }
      }
    }
    return best;
  }

  function recomputeFrameBounds(frame: Frame, pad = 16): void {
    if (!canvas) return;
    const members = frameMemberIndex.get(frame.frameId);
    if (!members || members.size === 0) return;
    let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
    for (const obj of members) {
      const b = obj.getBoundingRect();
      minL = Math.min(minL, b.left);
      minT = Math.min(minT, b.top);
      maxR = Math.max(maxR, b.left + b.width);
      maxB = Math.max(maxB, b.top + b.height);
    }
    if (minL === Infinity) return;
    frame.set({ left: minL - pad, top: minT - pad, width: maxR - minL + pad * 2, height: maxB - minT + pad * 2 });
    frame.setCoords();
    canvas.requestRenderAll();
  }

  // ── Frame draw state ──
  let frameDraw = $state(false);
  let frameStartX = 0;
  let frameStartY = 0;
  let framePreview: Rect | null = null;
  let frameCleanup: (() => void) | null = null;

  function setupFrameDraw(): void {
    if (!canvas || !canvasEl) return;
    canvas.selection = false;
    canvas.isDrawingMode = false;
    frameDraw = true;

    const el = canvasEl;

    function clientToCanvas(e: MouseEvent): { x: number; y: number } {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    function onDown(e: MouseEvent): void {
      if (!canvas) return;
      const p = clientToCanvas(e);
      frameStartX = p.x;
      frameStartY = p.y;
      framePreview = new Rect({
        left: p.x, top: p.y, width: 0, height: 0,
        fill: 'rgba(59,130,246,0.08)',
        stroke: '#3b82f6', strokeWidth: 2, strokeDashArray: [8, 5],
        selectable: false, evented: false,
      });
      canvas.add(framePreview);
      canvas.requestRenderAll();
    }

    function onMove(e: MouseEvent): void {
      if (!canvas || !framePreview) return;
      const p = clientToCanvas(e);
      const left = Math.min(frameStartX, p.x);
      const top = Math.min(frameStartY, p.y);
      const w = Math.abs(p.x - frameStartX);
      const h = Math.abs(p.y - frameStartY);
      framePreview.set({ left, top, width: w, height: h });
      canvas!.requestRenderAll();
    }

    function onUp(_e: MouseEvent): void {
      if (!canvas || !framePreview) return;
      const rect = framePreview;
      framePreview = null;

      const inside = canvas.getObjects().filter(
        (obj) => obj !== rect && obj.intersectsWithObject(rect),
      );
      canvas.remove(rect);

      if (inside.length > 0 || rect.width! * rect.height! < 10) {
        const f = new Frame({
          left: rect.left, top: rect.top,
          width: rect.width! > 0 ? rect.width : 300,
          height: rect.height! > 0 ? rect.height : 200,
          name: nextFrameName(),
        });
        canvas.add(f);
        for (const obj of inside) {
          (obj as any).frameId = f.frameId;
        }
        canvas.setActiveObject(f);
        canvas.fire('selection:created', { selected: [f] });
        rebuildMemberIndex();
        canvas.requestRenderAll();
        bumpActive();
        persist();
      } else {
        canvas.requestRenderAll();
      }

      teardownFrameDraw();
      tool = 'select';
      canvas!.selection = true;
      frameDraw = false;
    }

    el.addEventListener('mousedown', onDown);
    const winMove = (e: MouseEvent) => onMove(e);
    const winUp = (e: MouseEvent) => {
      onUp(e);
      teardownFrameDraw();
      tool = 'select';
      if (canvas) canvas.selection = true;
      frameDraw = false;
    };
    window.addEventListener('mousemove', winMove);
    window.addEventListener('mouseup', winUp);

    frameCleanup = () => {
      el.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', winMove);
      window.removeEventListener('mouseup', winUp);
    };
  }

  function teardownFrameDraw(): void {
    if (frameCleanup) { frameCleanup(); frameCleanup = null; }
    if (framePreview && canvas) { canvas.remove(framePreview); framePreview = null; }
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
    const newName = prompt('Frame name:', frame.name);
    if (newName != null && newName.trim()) {
      frame.name = newName.trim();
      canvas.requestRenderAll();
      persist();
    }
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
  function serialize(): string { if (!canvas) return ''; return JSON.stringify({ kind: 'whiteboard', version: 1, fabric: canvas.toJSON() }); }
  function persist(): void { if (!ready || !canvas) return; scheduleSave(serialize()); }

  function applyTool(next: Tool): void {
    if (tool === 'frame' && next !== 'frame') { teardownFrameDraw(); frameDraw = false; }
    tool = next;
    if (!canvas) return;
    canvas.isDrawingMode = next === 'pen';
    canvas.selection = next === 'select';
    if (next === 'pen') { canvas.freeDrawingBrush = new PencilBrush(canvas); canvas.freeDrawingBrush.width = 3; canvas.freeDrawingBrush.color = themeInk(); return; }
    if (next === 'rect') {
      const r = new Rect({ left: 80, top: 80, width: 160, height: 100, fill: 'rgba(99,102,241,0.25)', stroke: '#6366f1', strokeWidth: 2 });
      (r as any).frameId = null; canvas.add(r); canvas.setActiveObject(r); canvas.fire('selection:created', { selected: [r] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'ellipse') {
      const e = new Ellipse({ left: 80, top: 80, rx: 80, ry: 55, fill: 'rgba(16,185,129,0.25)', stroke: '#10b981', strokeWidth: 2 });
      (e as any).frameId = null; canvas.add(e); canvas.setActiveObject(e); canvas.fire('selection:created', { selected: [e] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'diamond') {
      const d = new Polygon([{ x: 0, y: -50 }, { x: 50, y: 0 }, { x: 0, y: 50 }, { x: -50, y: 0 }], { left: 80, top: 80, fill: 'rgba(139,92,246,0.25)', stroke: '#8b5cf6', strokeWidth: 2 });
      (d as any).frameId = null; canvas.add(d); canvas.setActiveObject(d); canvas.fire('selection:created', { selected: [d] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'line') {
      const l = new Line([80, 80, 240, 140], { stroke: '#6366f1', strokeWidth: 3 });
      (l as any).frameId = null; canvas.add(l); canvas.setActiveObject(l); canvas.fire('selection:created', { selected: [l] }); bumpActive(); tool = 'select'; canvas.selection = true;
    } else if (next === 'arrow') {
      const pts: [number, number, number, number] = [80, 100, 220, 100];
      const shaft = new Line(pts, { stroke: '#f59e0b', strokeWidth: 3 });
      const angle = Math.atan2(pts[3]-pts[1], pts[2]-pts[0]) + Math.PI/2;
      const head = new Triangle({ left: pts[2], top: pts[3], width: 12, height: 12, fill: '#f59e0b', angle: (angle*180)/Math.PI, originX: 'center', originY: 'bottom' });
      const g = new Group([shaft, head], { left: 80, top: 100 });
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
        } catch {}
      }
      rebuildMemberIndex();
      nextFrameName(); // seed counter
      ready = true;

      canvas.on('object:added', persist);
      canvas.on('object:modified', (e: any) => {
        persist();
        const obj = e.target;
        if (!obj || !ready) return;
        // 43C: membership transition on drag-end
        if (!isFrameObject(obj)) {
          const owner = findOwningFrame(obj);
          const prev = (obj as any).frameId;
          if (owner) {
            (obj as any).frameId = owner.frameId;
            recomputeFrameBounds(owner);
          } else {
            (obj as any).frameId = null;
            if (prev) {
              const oldFrame = canvas!.getObjects().find(o => isFrameObject(o) && (o as Frame).frameId === prev) as Frame | undefined;
              if (oldFrame) recomputeFrameBounds(oldFrame);
            }
          }
          rebuildMemberIndex();
        }
        // 43E: auto-resize frame around members (skip if frame itself is being moved)
        bumpActive();
      });
      canvas.on('object:removed', () => { rebuildMemberIndex(); persist(); });
      canvas.on('path:created', persist);

      canvas.on('object:moving', (e: any) => {
        const obj = e.target;
        if (!obj || !isFrameObject(obj) || !ready) return;
        const frame = obj as Frame;
        const members = frameMemberIndex.get(frame.frameId);
        if (!members || members.size === 0) return;
        const stash = frameDragStash.get(frame.frameId) || { lastLeft: frame.left!, lastTop: frame.top!, moving: false };
        if (!stash.moving) { stash.lastLeft = frame.left!; stash.lastTop = frame.top!; stash.moving = true; frameDragStash.set(frame.frameId, stash); }
        const dx = frame.left! - stash.lastLeft;
        const dy = frame.top! - stash.lastTop;
        if (dx === 0 && dy === 0) return;
        stash.lastLeft = frame.left!;
        stash.lastTop = frame.top!;
        for (const obj of members) {
          obj.set({ left: (obj.left ?? 0) + dx, top: (obj.top ?? 0) + dy });
          obj.setCoords();
        }
      });

      canvas.on('object:modified', () => {
        for (const [, stash] of frameDragStash) stash.moving = false;
      });

      canvas.on('selection:created', bumpActive);
      canvas.on('selection:updated', bumpActive);
      canvas.on('selection:cleared', bumpActive);

      canvas.on('mouse:dblclick', onCanvasDblClick);

      window.addEventListener('resize', handleResize);
    })();
    return () => { disposed = true; };
  });

  $effect(() => {
    void getCurrentMode();
    if (canvas && ready) { canvas.backgroundColor = themeBackground(); canvas.requestRenderAll(); }
  });

  onDestroy(() => {
    window.removeEventListener('resize', handleResize);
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
      <span class="wb-status-sep">
        {#if saving}<span class="wb-status">Saving…</span>
        {:else if dirty}<span class="wb-status wb-status-dirty">Unsaved changes</span>
        {:else}<span class="wb-status">Saved</span>{/if}
      </span>
    </div>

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
