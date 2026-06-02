/**
 * Unit tests for useResize — the generic drag-to-resize logic.
 *
 * Tests the core behavior (direction sign, width setter, listener
 * lifecycle, isResizing flag plumbing) as a plain function. The caller
 * passes in a `setResizing` setter that mirrors their component's
 * `$state`; we verify it's called with `true` on mousedown and `false`
 * on mouseup.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useResize } from './useResize';

describe('useResize', () => {
  let addSpy: ReturnType<typeof vi.spyOn>;
  let removeSpy: ReturnType<typeof vi.spyOn>;
  let setWidth: ReturnType<typeof vi.fn>;
  let getWidth: ReturnType<typeof vi.fn>;
  let setResizing: ReturnType<typeof vi.fn>;
  let startResize: (event: MouseEvent) => void;

  beforeEach(() => {
    addSpy = vi.spyOn(window, 'addEventListener');
    removeSpy = vi.spyOn(window, 'removeEventListener');
    setWidth = vi.fn();
    getWidth = vi.fn().mockReturnValue(200);
    setResizing = vi.fn();
    startResize = useResize({
      direction: 1,
      getWidth,
      setWidth,
      setResizing,
    }).startResize;
  });

  afterEach(() => {
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it('does nothing before the user starts a drag', () => {
    expect(setWidth).not.toHaveBeenCalled();
    expect(setResizing).not.toHaveBeenCalled();
  });

  it('sets isResizing=true on mousedown and false on mouseup', () => {
    const downEvent = { clientX: 100, preventDefault: vi.fn() } as unknown as MouseEvent;
    startResize(downEvent);
    expect(setResizing).toHaveBeenLastCalledWith(true);
    expect(downEvent.preventDefault).toHaveBeenCalled();

    const mouseupListener = addSpy.mock.calls.find(
      (c) => c[0] === 'mouseup',
    )?.[1] as () => void;
    expect(mouseupListener).toBeDefined();
    mouseupListener!();
    expect(setResizing).toHaveBeenLastCalledWith(false);
  });

  it('computes positive delta when dragged right (direction=+1)', () => {
    startResize({ clientX: 100, preventDefault: vi.fn() } as unknown as MouseEvent);

    const moveListener = addSpy.mock.calls.find(
      (c) => c[0] === 'mousemove',
    )?.[1] as (e: MouseEvent) => void;
    expect(moveListener).toBeDefined();
    moveListener!({ clientX: 130 } as MouseEvent);

    // startWidth was 200, delta = 30, new width = 230
    expect(setWidth).toHaveBeenCalledWith(230);
  });

  it('inverts delta for left-edge handles (direction=-1)', () => {
    const leftSetWidth = vi.fn();
    const leftStartResize = useResize({
      direction: -1,
      getWidth: vi.fn().mockReturnValue(200),
      setWidth: leftSetWidth,
      setResizing: vi.fn(),
    }).startResize;
    leftStartResize({ clientX: 100, preventDefault: vi.fn() } as unknown as MouseEvent);

    const moveListener = addSpy.mock.calls.find(
      (c) => c[0] === 'mousemove',
    )?.[1] as (e: MouseEvent) => void;
    moveListener!({ clientX: 130 } as MouseEvent);

    // direction=-1 inverts: delta = -(30) = -30, new width = 200 - 30 = 170
    expect(leftSetWidth).toHaveBeenLastCalledWith(170);
  });

  it('removes both listeners on mouseup (no leaks)', () => {
    startResize({ clientX: 100, preventDefault: vi.fn() } as unknown as MouseEvent);
    expect(addSpy).toHaveBeenCalledWith('mousemove', expect.any(Function));
    expect(addSpy).toHaveBeenCalledWith('mouseup', expect.any(Function));

    const mouseupListener = addSpy.mock.calls.find(
      (c) => c[0] === 'mouseup',
    )?.[1] as () => void;
    mouseupListener!();

    expect(removeSpy).toHaveBeenCalledWith('mousemove', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('mouseup', expect.any(Function));
  });

  it('multiple drags reuse the same handler (no stale closure)', () => {
    startResize({ clientX: 100, preventDefault: vi.fn() } as unknown as MouseEvent);
    const firstUpListener = addSpy.mock.calls.find(
      (c) => c[0] === 'mouseup',
    )?.[1] as () => void;
    firstUpListener!();

    setWidth.mockClear();
    startResize({ clientX: 500, preventDefault: vi.fn() } as unknown as MouseEvent);
    const secondMoveListener = addSpy.mock.calls
      .filter((c) => c[0] === 'mousemove')
      .pop()?.[1] as (e: MouseEvent) => void;
    secondMoveListener!({ clientX: 520 } as MouseEvent);

    expect(setWidth).toHaveBeenCalledWith(220);
  });
});
