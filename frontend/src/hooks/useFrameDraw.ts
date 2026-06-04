/**
 * Whiteboard frame-draw lifecycle.
 *
 * The §43 "draw a frame" tool drags a dashed Rect across the canvas
 * and, on mouseup, replaces the preview with a real `Frame` containing
 * every object whose bounding box overlaps the dragged area. The state
 * is small (preview rect + start point), the logic is mostly fabric
 * event glue, but it adds up to ~120 LOC inline in the editor.
 *
 * Hook contract:
 *   - `createFrameDraw(ctx)` returns `{ setup, teardown }` — the editor
 *     calls `setup` from `applyTool('frame')` and `teardown` from the
 *     other branches of the tool switch.
 *   - `nextFrameName(canvas)` is a top-level export so the editor can
 *     reuse it as a one-shot for the onMount counter seed.
 *
 * State that's mutated during a drag (`framePreview`, `frameStartX/Y`)
 * lives in the hook closure. The reactive `frameDraw` flag stays in
 * the editor as `$state` because the toolbar reads it via a prop;
 * the hook flips it through `ctx.setFrameDraw`.
 */

import { Rect, type Canvas, type FabricObject } from 'fabric';
import { Frame, isFrameObject } from '../components/whiteboard/Frame';

export interface FrameDrawContext {
  getCanvas: () => Canvas | null;
  /** Flip the reactive `frameDraw` boolean in the editor — used to
   *  highlight the Frame button in the toolbar. */
  setFrameDraw: (drawing: boolean) => void;
  /** After the frame is committed, switch back to the select tool. */
  setTool: (next: 'select') => void;
  /** Force-refresh canvas-derived `$derived` values. */
  bumpActive: () => void;
  /** Schedule a save after the frame is committed. */
  persist: () => void;
  /** Refresh the frame-membership index after frameId assignments
   *  change inside `onUp`. */
  rebuildMemberIndex: () => void;
}

/**
 * Compute the next "Frame N" label by scanning existing frames on the
 * canvas. Returns "Frame 1" when no frames exist (the editor calls this
 * once during init purely to seed the counter; the return value is
 * discarded in that case).
 */
export function nextFrameName(canvas: Canvas | null): string {
  if (!canvas) return 'Frame 1';
  const nums: number[] = [];
  for (const obj of canvas.getObjects()) {
    if (isFrameObject(obj) && (obj as Frame).name) {
      const m = (obj as Frame).name.match(/^Frame\s+(\d+)$/);
      if (m) nums.push(parseInt(m[1], 10));
    }
  }
  const n = nums.length ? Math.max(...nums) + 1 : 1;
  return `Frame ${n}`;
}

export interface FrameDrawHandle {
  setup: () => void;
  teardown: () => void;
}

export function createFrameDraw(ctx: FrameDrawContext): FrameDrawHandle {
  // Drag-time state — not reactive; only read/written inside the
  // three event handlers below.
  let frameStartX = 0;
  let frameStartY = 0;
  let framePreview: Rect | null = null;

  function onDown(opt: { scenePoint: { x: number; y: number } }): void {
    const canvas = ctx.getCanvas();
    if (!canvas) return;
    frameStartX = opt.scenePoint.x;
    frameStartY = opt.scenePoint.y;
    framePreview = new Rect({
      left: frameStartX,
      top: frameStartY,
      width: 0,
      height: 0,
      // Fabric v7 deprecated the 'left'/'top' origin defaults. Without
      // pinning these, the rect ends up centered on the cursor instead
      // of corner-anchored. See the analogous fix in the §41 group-draw.
      originX: 'left',
      originY: 'top',
      fill: 'rgba(59,130,246,0.08)',
      stroke: '#3b82f6',
      strokeWidth: 2,
      strokeDashArray: [8, 5],
      selectable: false,
      evented: false,
      excludeFromExport: true,
    });
    canvas.add(framePreview);
    canvas.requestRenderAll();
  }

  function onMove(opt: { scenePoint: { x: number; y: number } }): void {
    const canvas = ctx.getCanvas();
    if (!canvas || !framePreview) return;
    const x = opt.scenePoint.x;
    const y = opt.scenePoint.y;
    const left = Math.min(frameStartX, x);
    const top = Math.min(frameStartY, y);
    framePreview.set({
      left,
      top,
      width: Math.abs(x - frameStartX),
      height: Math.abs(y - frameStartY),
    });
    // intersectsWithObject reads cached bounding-box coords; without
    // setCoords() it would test against the rect's original 0×0 box
    // and never match any inside objects on mouseup.
    framePreview.setCoords();
    canvas.requestRenderAll();
  }

  function onUp(): void {
    const canvas = ctx.getCanvas();
    if (!canvas) return;
    const rect = framePreview;
    framePreview = null;
    teardown();
    ctx.setTool('select');
    canvas.selection = true;

    if (!rect) return;
    rect.setCoords();

    const inside = canvas.getObjects().filter(
      (obj: FabricObject) => obj !== rect && obj.intersectsWithObject(rect),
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
    // object:moving propagation in the editor's onMount.
    const f = new Frame({
      left: rect.left!,
      top: rect.top!,
      width: Math.max(rect.width!, 10),
      height: Math.max(rect.height!, 10),
      name: nextFrameName(canvas),
    });
    canvas.add(f);
    // Fabric adds new objects on top of the z-stack and hit-tests
    // top-down. With the frame on top, clicks on lassoed members would
    // hit the frame's bbox first and select the frame instead — so
    // freshly-lasso'd members became uneditable. Send the frame to the
    // back so members render above it and stay hit-testable.
    canvas.sendObjectToBack(f);
    for (const obj of inside) {
      (obj as unknown as { frameId?: string }).frameId = f.frameId;
    }
    ctx.rebuildMemberIndex();
    canvas.setActiveObject(f);
    canvas.fire('selection:created', { selected: [f] });
    canvas.requestRenderAll();
    ctx.bumpActive();
    ctx.persist();
  }

  function setup(): void {
    const canvas = ctx.getCanvas();
    if (!canvas) return;
    canvas.isDrawingMode = false;
    canvas.selection = false;
    ctx.setFrameDraw(true);
    canvas.on('mouse:down', onDown as never);
    canvas.on('mouse:move', onMove as never);
    canvas.on('mouse:up', onUp as never);
  }

  function teardown(): void {
    const canvas = ctx.getCanvas();
    if (!canvas) return;
    canvas.off('mouse:down', onDown as never);
    canvas.off('mouse:move', onMove as never);
    canvas.off('mouse:up', onUp as never);
    if (framePreview) {
      canvas.remove(framePreview);
      framePreview = null;
    }
    ctx.setFrameDraw(false);
  }

  return { setup, teardown };
}
