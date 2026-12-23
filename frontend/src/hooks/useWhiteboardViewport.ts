/**
 * Whiteboard viewport — pan, zoom, and the keyboard hooks that drive them.
 *
 * Originally inline in `WhiteboardEditor.svelte`. Extracting it here makes
 * the editor read like an orchestrator (canvas mount + draw handlers)
 * rather than a god-component, and lets the pure helpers (`clampZoom`,
 * the zoom-step constant) get unit-tested without spinning up fabric.
 *
 * The hook is a factory: `createWhiteboardViewport(ctx)` returns the
 * event handlers + `zoomBy` / `resetViewport`. State that's reactive
 * lives in the calling component as Svelte 5 `$state` (runes only work
 * in `.svelte` / `.svelte.ts` files); we pass the rune-backed `panState`
 * object in as `ctx.panState` and mutate its properties through the
 * proxy.
 *
 * Pan model:
 *   - `panState.spaceHeld` tracks the spacebar regardless of mouse
 *     state, so the cursor can show grab even before mousedown.
 *   - `panState.active` is true between mousedown and mouseup of an
 *     actual pan gesture (space-modified click OR middle-click).
 *   - Pan only kicks in when the user isn't holding a draw tool;
 *     otherwise shape/frame draw owns the mouse.
 */

import type { Canvas } from 'fabric';

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 5;
export const ZOOM_STEP = 1.25;

/** Reactive pan-drag state. Use a `$state(...)` object in the calling
 *  component and pass it through `ViewportContext.panState`. Property
 *  writes propagate through Svelte's reactivity. */
export interface ViewportPanState {
  active: boolean;
  spaceHeld: boolean;
}

export interface ViewportContext {
  /** Live canvas reference. Returns null before fabric mounts; the hook
   *  guards every handler so a too-early event is a no-op. */
  getCanvas: () => Canvas | null;
  /** Current tool name (`'select' | 'pen' | ...`). Pan only engages
   *  on `select` or `pen` — drawing tools own the mouse. */
  getTool: () => string;
  /** True once the whiteboard JSON has hydrated. Guards Delete/Backspace
   *  from acting before the canvas is ready. */
  isReady: () => boolean;
  /** Rune-backed pan state object (see `ViewportPanState`). */
  panState: ViewportPanState;
  /** Force-refresh any `$derived` value that reads from canvas methods —
   *  the editor's `activeKey` bump-counter pattern. */
  bumpActive: () => void;
  /** Debounced persistence trigger (wheel / pan end). */
  schedulePersist: () => void;
  /** Immediate persistence trigger (reset zoom). */
  persist: () => void;
  /** Delete-key handler — owned by the editor because shape removal
   *  threads through several non-viewport concerns (frame member
   *  bookkeeping, group disposal). */
  deleteSelected: () => void;
  /** §58 — true when the editor is in restricted ("written-note")
   *  layout. Locks zoom at 1, confines pan to the vertical axis, and
   *  ignores wheel-zoom shortcuts. Optional so older callers keep
   *  working as standard. */
  isWrittenNote?: () => boolean;
}

/** Bound to the policy: never let the zoom escape [ZOOM_MIN, ZOOM_MAX]. */
export function clampZoom(z: number): number {
  return Math.min(Math.max(z, ZOOM_MIN), ZOOM_MAX);
}

/** Returns true when a target element is an editable input — typing
 *  there should NOT trigger keyboard shortcuts. Covers the rename
 *  modal, the search box, fabric's hidden IText edit-mode textarea,
 *  and any future contenteditable surface. Exported for tests. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return true;
  // Check `isContentEditable` (DOM-spec property) AND the
  // `contenteditable` attribute directly — jsdom's implementation
  // of the boolean property is incomplete, so the attribute is the
  // reliable fallback for both browser and test environments.
  if (el.isContentEditable) return true;
  const attr = el.getAttribute?.('contenteditable');
  if (attr === '' || attr === 'true' || attr === 'plaintext-only') return true;
  return false;
}

export function createWhiteboardViewport(ctx: ViewportContext) {
  // Plain mutable closures — not reactive (no $state here, no rune
  // support in .ts files). These are read/written only inside this
  // closure, so reactivity isn't needed.
  let panLast = { x: 0, y: 0 };
  let panPrevSelection = true;

  const inWrittenNote = (): boolean => ctx.isWrittenNote?.() ?? false;

  function zoomBy(factor: number): void {
    if (inWrittenNote()) return; // §58 — zoom locked at 1
    const canvas = ctx.getCanvas();
    if (!canvas) return;
    const next = clampZoom(canvas.getZoom() * factor);
    canvas.zoomToPoint(
      { x: canvas.getWidth() / 2, y: canvas.getHeight() / 2 } as any,
      next,
    );
    ctx.bumpActive();
  }

  function resetViewport(): void {
    const canvas = ctx.getCanvas();
    if (!canvas) return;
    // §58 — notebook only resets vertical pan; zoom is already 1 and
    // horizontal pan is always 0.
    canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    canvas.requestRenderAll();
    ctx.bumpActive();
    ctx.persist();
  }

  function onCanvasWheel(opt: { e: WheelEvent }): void {
    const canvas = ctx.getCanvas();
    if (!canvas) return;
    const e = opt.e;
    e.preventDefault();
    e.stopPropagation();
    // §58 — written-note: zoom ignored, only vertical pan from wheel /
    // two-finger scroll. Treat any vertical delta as scroll-down /
    // up; horizontal deltas dropped.
    if (inWrittenNote()) {
      if (e.deltaY !== 0) {
        canvas.relativePan({ x: 0, y: -e.deltaY } as any);
        ctx.bumpActive();
        ctx.schedulePersist();
      }
      return;
    }
    // Trackpad pinch comes in as Ctrl+wheel from the OS. Treat plain
    // wheel (mouse) and Ctrl+wheel (trackpad pinch) both as zoom.
    // Shift+wheel pans the X axis. Plain trackpad two-finger scroll
    // (no Ctrl) arrives with small deltas in both axes — treat that
    // as pan.
    const isPinchOrMouse =
      e.ctrlKey || (e.deltaY !== 0 && e.deltaX === 0 && !e.shiftKey);
    if (isPinchOrMouse) {
      const next = clampZoom(canvas.getZoom() * Math.pow(0.999, e.deltaY));
      canvas.zoomToPoint({ x: e.offsetX, y: e.offsetY } as any, next);
      ctx.bumpActive();
      ctx.schedulePersist();
      return;
    }
    if (e.shiftKey) {
      canvas.relativePan({ x: -e.deltaY, y: 0 } as any);
    } else {
      canvas.relativePan({ x: -e.deltaX, y: -e.deltaY } as any);
    }
    ctx.bumpActive();
    ctx.schedulePersist();
  }

  function onWindowKeyDown(e: KeyboardEvent): void {
    if (isEditableTarget(e.target)) return;
    if (ctx.getCanvas()?.wrapperEl?.closest('[inert]')) return; // under another page of the Notebook

    if (e.code === 'Space') {
      if (!ctx.panState.spaceHeld) {
        ctx.panState.spaceHeld = true;
        const canvas = ctx.getCanvas();
        if (canvas) canvas.defaultCursor = 'grab';
      }
      e.preventDefault();
      return;
    }

    if (e.code === 'Delete' || e.code === 'Backspace') {
      const canvas = ctx.getCanvas();
      if (!canvas || !ctx.isReady()) return;
      if (canvas.getActiveObjects().length === 0) return;
      ctx.deleteSelected();
      e.preventDefault();
    }
  }

  function onWindowKeyUp(e: KeyboardEvent): void {
    if (e.code !== 'Space') return;
    ctx.panState.spaceHeld = false;
    const canvas = ctx.getCanvas();
    if (canvas && !ctx.panState.active) canvas.defaultCursor = 'default';
  }

  function onWindowBlur(): void {
    // Browser blur (alt-tab, focus loss) can leave the space-held flag
    // stuck. Clear it.
    if (ctx.panState.spaceHeld || ctx.panState.active) {
      ctx.panState.spaceHeld = false;
      ctx.panState.active = false;
      const canvas = ctx.getCanvas();
      if (canvas) canvas.defaultCursor = 'default';
    }
  }

  function onCanvasMouseDownForPan(opt: { e: MouseEvent | TouchEvent | PointerEvent }): void {
    const canvas = ctx.getCanvas();
    if (!canvas) return;
    // Pan only handles real mouse events; touch panning is owned by
    // fabric's gesture layer. Cast once the touch case is screened off.
    const e = opt.e as MouseEvent;
    const wantsPan = ctx.panState.spaceHeld || e.button === 1;
    if (!wantsPan) return;
    // Pan only kicks in when the user isn't holding a draw tool;
    // otherwise shape/frame draw owns the mouse.
    const tool = ctx.getTool();
    if (tool !== 'select' && tool !== 'pen') return;
    ctx.panState.active = true;
    panLast = { x: e.clientX, y: e.clientY };
    panPrevSelection = canvas.selection ?? true;
    canvas.selection = false;
    canvas.defaultCursor = 'grabbing';
    canvas.discardActiveObject();
    canvas.requestRenderAll();
  }

  function onCanvasMouseMoveForPan(opt: { e: MouseEvent | TouchEvent | PointerEvent }): void {
    const canvas = ctx.getCanvas();
    if (!canvas || !ctx.panState.active) return;
    const e = opt.e as MouseEvent;
    const dx = e.clientX - panLast.x;
    const dy = e.clientY - panLast.y;
    panLast = { x: e.clientX, y: e.clientY };
    // §58 — written-note locks horizontal pan; only vertical scroll moves.
    canvas.relativePan({ x: inWrittenNote() ? 0 : dx, y: dy } as any);
    ctx.bumpActive();
  }

  function onCanvasMouseUpForPan(): void {
    const canvas = ctx.getCanvas();
    if (!canvas || !ctx.panState.active) return;
    ctx.panState.active = false;
    canvas.selection = panPrevSelection;
    canvas.defaultCursor = ctx.panState.spaceHeld ? 'grab' : 'default';
    ctx.schedulePersist();
  }

  return {
    zoomBy,
    resetViewport,
    onCanvasWheel,
    onWindowKeyDown,
    onWindowKeyUp,
    onWindowBlur,
    onCanvasMouseDownForPan,
    onCanvasMouseMoveForPan,
    onCanvasMouseUpForPan,
  };
}
