import { describe, it, expect, vi } from 'vitest';
import {
  clampZoom,
  isEditableTarget,
  ZOOM_MIN,
  ZOOM_MAX,
  ZOOM_STEP,
  createWhiteboardViewport,
  type ViewportContext,
  type ViewportPanState,
} from './useWhiteboardViewport';

describe('clampZoom', () => {
  it('passes values inside the range through unchanged', () => {
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(0.5)).toBe(0.5);
    expect(clampZoom(3)).toBe(3);
  });

  it('clamps below the minimum', () => {
    expect(clampZoom(0)).toBe(ZOOM_MIN);
    expect(clampZoom(-100)).toBe(ZOOM_MIN);
  });

  it('clamps above the maximum', () => {
    expect(clampZoom(10)).toBe(ZOOM_MAX);
    expect(clampZoom(99)).toBe(ZOOM_MAX);
  });

  it('handles the boundary exactly', () => {
    expect(clampZoom(ZOOM_MIN)).toBe(ZOOM_MIN);
    expect(clampZoom(ZOOM_MAX)).toBe(ZOOM_MAX);
  });
});

describe('isEditableTarget', () => {
  it('returns true for INPUT elements', () => {
    const el = document.createElement('input');
    expect(isEditableTarget(el)).toBe(true);
  });

  it('returns true for TEXTAREA elements', () => {
    const el = document.createElement('textarea');
    expect(isEditableTarget(el)).toBe(true);
  });

  it('returns true for contenteditable elements', () => {
    // jsdom's `contentEditable` property setter doesn't write through
    // to the attribute; use setAttribute directly so the test stays
    // hermetic to the environment.
    const el = document.createElement('div');
    el.setAttribute('contenteditable', 'true');
    expect(isEditableTarget(el)).toBe(true);
  });

  it('returns false for plain elements', () => {
    expect(isEditableTarget(document.createElement('div'))).toBe(false);
    expect(isEditableTarget(document.createElement('button'))).toBe(false);
    expect(isEditableTarget(document.createElement('span'))).toBe(false);
  });

  it('returns false for null target', () => {
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe('exported zoom step constant', () => {
  it('is a sensible multiplicative step', () => {
    expect(ZOOM_STEP).toBeGreaterThan(1);
    expect(ZOOM_STEP).toBeLessThan(2);
  });
});

/* createWhiteboardViewport wires together a lot of fabric-specific
 * behaviour. We don't try to drive a real canvas here — the hook's
 * surface area is "these handlers all guard on getCanvas() / panState
 * and call into fabric methods". A targeted smoke test covers the
 * guards and the panState mutation; the canvas integration is exercised
 * by the existing WhiteboardEditor behaviour in the browser. */
describe('createWhiteboardViewport — guards', () => {
  function makeCtx(overrides: Partial<ViewportContext> = {}): ViewportContext {
    const panState: ViewportPanState = { active: false, spaceHeld: false };
    return {
      getCanvas: () => null,
      getTool: () => 'select',
      isReady: () => false,
      panState,
      bumpActive: vi.fn(),
      schedulePersist: vi.fn(),
      persist: vi.fn(),
      deleteSelected: vi.fn(),
      ...overrides,
    };
  }

  it('zoomBy is a no-op when the canvas is not mounted', () => {
    const ctx = makeCtx();
    const vp = createWhiteboardViewport(ctx);
    vp.zoomBy(2);
    expect(ctx.bumpActive).not.toHaveBeenCalled();
  });

  it('resetViewport is a no-op when the canvas is not mounted', () => {
    const ctx = makeCtx();
    const vp = createWhiteboardViewport(ctx);
    vp.resetViewport();
    expect(ctx.bumpActive).not.toHaveBeenCalled();
    expect(ctx.persist).not.toHaveBeenCalled();
  });

  it('onWindowKeyDown ignores Delete/Backspace when not ready', () => {
    const ctx = makeCtx({ isReady: () => false });
    const vp = createWhiteboardViewport(ctx);
    vp.onWindowKeyDown(new KeyboardEvent('keydown', { code: 'Delete' }));
    expect(ctx.deleteSelected).not.toHaveBeenCalled();
  });

  it('onWindowKeyDown sets panState.spaceHeld on Space', () => {
    const ctx = makeCtx();
    const vp = createWhiteboardViewport(ctx);
    vp.onWindowKeyDown(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(ctx.panState.spaceHeld).toBe(true);
  });

  it('onWindowKeyDown skips Space if the target is editable', () => {
    const ctx = makeCtx();
    const vp = createWhiteboardViewport(ctx);
    const input = document.createElement('input');
    document.body.appendChild(input);
    const ev = new KeyboardEvent('keydown', { code: 'Space' });
    Object.defineProperty(ev, 'target', { value: input });
    vp.onWindowKeyDown(ev);
    expect(ctx.panState.spaceHeld).toBe(false);
    document.body.removeChild(input);
  });

  it('onWindowKeyUp clears panState.spaceHeld on Space', () => {
    const ctx = makeCtx();
    ctx.panState.spaceHeld = true;
    const vp = createWhiteboardViewport(ctx);
    vp.onWindowKeyUp(new KeyboardEvent('keyup', { code: 'Space' }));
    expect(ctx.panState.spaceHeld).toBe(false);
  });

  it('onWindowBlur clears stuck pan/spaceHeld flags', () => {
    const ctx = makeCtx();
    ctx.panState.spaceHeld = true;
    ctx.panState.active = true;
    const vp = createWhiteboardViewport(ctx);
    vp.onWindowBlur();
    expect(ctx.panState.spaceHeld).toBe(false);
    expect(ctx.panState.active).toBe(false);
  });
});
