import { describe, it, expect } from 'vitest';
import { createFrameMembership } from './useFrameMembership';

// Fake fabric objects + canvas. `isFrameObject` lives in the real Frame
// module and checks `obj.type === 'Frame'`, so we set that field on the
// fakes. The hook only ever uses canvas.getObjects() so we don't have
// to mock anything else.
function makeFakeObj(props: Record<string, unknown>) {
  return {
    type: 'rect',
    left: 0,
    top: 0,
    width: 10,
    height: 10,
    scaleX: 1,
    scaleY: 1,
    ...props,
    // getCenterPoint returns the user's specified center or a default
    // derived from left/top/width/height.
    getCenterPoint(): { x: number; y: number } {
      const cx =
        (this.left as number) +
        ((this.width as number) * (this.scaleX as number)) / 2;
      const cy =
        (this.top as number) +
        ((this.height as number) * (this.scaleY as number)) / 2;
      return { x: cx, y: cy };
    },
  } as any;
}

function makeFakeFrame(id: string, props: Record<string, unknown>) {
  // isFrameObject() checks `obj instanceof Frame || (obj.kind === 'frame'
  // && obj.frameId != null)`. We use the duck-type branch here so we
  // don't have to instantiate a real Frame in tests.
  return makeFakeObj({ ...props, kind: 'frame', frameId: id });
}

function makeFakeCanvas(objects: any[]) {
  return { getObjects: () => objects } as any;
}

describe('createFrameMembership', () => {
  it('rebuild() is a no-op for a null canvas', () => {
    const fm = createFrameMembership();
    fm.memberIndex.set('preserved', new Set());
    fm.rebuild(null);
    expect(fm.memberIndex.has('preserved')).toBe(true);
  });

  it('rebuild() indexes owned objects under their frame id', () => {
    const frame = makeFakeFrame('frame-1', { left: 0, top: 0, width: 100, height: 100 });
    const owned1 = makeFakeObj({ frameId: 'frame-1' });
    const owned2 = makeFakeObj({ frameId: 'frame-1' });
    const stray = makeFakeObj({ frameId: null });
    const canvas = makeFakeCanvas([frame, owned1, owned2, stray]);

    const fm = createFrameMembership();
    fm.rebuild(canvas);

    expect(fm.memberIndex.size).toBe(1);
    const set = fm.memberIndex.get('frame-1');
    expect(set).toBeDefined();
    expect(set!.size).toBe(2);
    expect(set!.has(owned1)).toBe(true);
    expect(set!.has(owned2)).toBe(true);
  });

  it('rebuild() never adds the frame to its own member set', () => {
    // Frames carry frameId = own-id; the rebuild logic must skip them
    // explicitly or recomputeFrameBounds would grow the frame forever
    // by feeding its own bbox back into the union.
    const frame = makeFakeFrame('frame-self', { left: 0, top: 0, width: 100, height: 100 });
    const owned = makeFakeObj({ frameId: 'frame-self' });
    const canvas = makeFakeCanvas([frame, owned]);

    const fm = createFrameMembership();
    fm.rebuild(canvas);

    const set = fm.memberIndex.get('frame-self')!;
    expect(set.has(frame as any)).toBe(false);
    expect(set.has(owned)).toBe(true);
  });

  it('rebuild() clears stale entries before re-indexing', () => {
    const fm = createFrameMembership();
    fm.memberIndex.set('gone', new Set([makeFakeObj({})]));

    const owned = makeFakeObj({ frameId: 'present' });
    fm.rebuild(makeFakeCanvas([owned]));

    expect(fm.memberIndex.has('gone')).toBe(false);
    expect(fm.memberIndex.has('present')).toBe(true);
  });

  it('findOwning() returns null when the object is outside every frame', () => {
    const frame = makeFakeFrame('f', { left: 0, top: 0, width: 50, height: 50 });
    const outside = makeFakeObj({ left: 100, top: 100, width: 10, height: 10 });
    const canvas = makeFakeCanvas([frame, outside]);

    const fm = createFrameMembership();
    expect(fm.findOwning(canvas, outside)).toBeNull();
  });

  it('findOwning() returns the enclosing frame when the center is inside', () => {
    const frame = makeFakeFrame('f', { left: 0, top: 0, width: 100, height: 100 });
    const inside = makeFakeObj({ left: 20, top: 20, width: 10, height: 10 });
    const canvas = makeFakeCanvas([frame, inside]);

    const fm = createFrameMembership();
    expect(fm.findOwning(canvas, inside)).toBe(frame);
  });

  it('findOwning() picks the SMALLEST enclosing frame on overlap', () => {
    // Big frame fully containing a small frame; an object inside the
    // small frame should pair with the small one (tightest bbox).
    const big = makeFakeFrame('big', { left: 0, top: 0, width: 200, height: 200 });
    const small = makeFakeFrame('small', { left: 50, top: 50, width: 50, height: 50 });
    const inside = makeFakeObj({ left: 60, top: 60, width: 10, height: 10 });
    const canvas = makeFakeCanvas([big, small, inside]);

    const fm = createFrameMembership();
    expect(fm.findOwning(canvas, inside)).toBe(small);
  });

  it('findOwning() never returns the object itself', () => {
    // A frame passed in as the object-being-placed should not be
    // considered its own owner.
    const frame = makeFakeFrame('f', { left: 0, top: 0, width: 100, height: 100 });
    const canvas = makeFakeCanvas([frame]);

    const fm = createFrameMembership();
    expect(fm.findOwning(canvas, frame as any)).toBeNull();
  });

  it('findOwning() returns null on null canvas', () => {
    const fm = createFrameMembership();
    expect(fm.findOwning(null, makeFakeObj({}))).toBeNull();
  });

  it('findOwning() accounts for the frame scale', () => {
    // Frame is 50x50 at scale 2 → covers (0,0)–(100,100).
    const frame = makeFakeFrame('f', {
      left: 0,
      top: 0,
      width: 50,
      height: 50,
      scaleX: 2,
      scaleY: 2,
    });
    const insideScaled = makeFakeObj({ left: 80, top: 80, width: 10, height: 10 });
    const canvas = makeFakeCanvas([frame, insideScaled]);

    const fm = createFrameMembership();
    expect(fm.findOwning(canvas, insideScaled)).toBe(frame);
  });
});
