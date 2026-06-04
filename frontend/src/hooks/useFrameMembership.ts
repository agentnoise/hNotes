/**
 * Whiteboard frame-membership bookkeeping.
 *
 * Frames (the §43 container abstraction) carry an `id` on the frame
 * itself; every other object on the canvas carries an `frameId` pointing
 * at its owning frame (or `null` for unattached objects). The editor
 * keeps two derived structures over that relation:
 *
 *   - `memberIndex` — `Map<frameId, Set<FabricObject>>` — every owned
 *     object indexed by its owning frame. Used by recompute / cleanup
 *     paths that need to walk a frame's members.
 *   - `dragStash` — `Map<frameId, { lastLeft, lastTop, moving }>` —
 *     per-frame drag state used by `object:moving` to propagate frame
 *     position to its members.
 *
 * Originally inline in `WhiteboardEditor.svelte`. Extracted here so the
 * pure walks (`rebuildMemberIndex`, `findOwningFrame`) get tested
 * without a real fabric runtime.
 */

import type { Canvas, FabricObject } from 'fabric';
import { isFrameObject, type Frame } from '../components/whiteboard/Frame';

export interface FrameDragStashEntry {
  lastLeft: number;
  lastTop: number;
  moving: boolean;
}

export interface FrameMembership {
  /** `frameId` → set of owned objects. */
  memberIndex: Map<string, Set<FabricObject>>;
  /** `frameId` → per-frame drag delta tracking. */
  dragStash: Map<string, FrameDragStashEntry>;
  /** Refresh `memberIndex` from a full walk of `canvas.getObjects()`.
   *  Cheap (O(n) over canvas objects) — call after any structural
   *  change (add/remove/load). */
  rebuild: (canvas: Canvas | null) => void;
  /** Find the smallest enclosing frame for `obj`. Returns `null` when
   *  the object's center falls outside every frame on the canvas. */
  findOwning: (canvas: Canvas | null, obj: FabricObject) => Frame | null;
}

/**
 * Returns the four-tuple of helpers + the two persistent maps. The
 * editor keeps the returned object live for the component's lifetime
 * (no re-creation on tab switch — the canvas is destroyed and recreated
 * but the maps reset via `rebuild`).
 */
export function createFrameMembership(): FrameMembership {
  const memberIndex = new Map<string, Set<FabricObject>>();
  const dragStash = new Map<string, FrameDragStashEntry>();

  function rebuild(canvas: Canvas | null): void {
    if (!canvas) return;
    memberIndex.clear();
    for (const obj of canvas.getObjects()) {
      // `frameId` is overloaded: on a Frame it's the frame's *own* id;
      // on every other object it's the id of the owning frame. Skip
      // frames here — including a frame in its own member set causes
      // recomputeFrameBounds to feed its current bbox back into the
      // new bbox calc and grow by 2*pad on every member move.
      if (isFrameObject(obj)) continue;
      const fid = (obj as unknown as { frameId?: string }).frameId;
      if (!fid) continue;
      let set = memberIndex.get(fid);
      if (!set) {
        set = new Set();
        memberIndex.set(fid, set);
      }
      set.add(obj);
    }
  }

  function findOwning(canvas: Canvas | null, obj: FabricObject): Frame | null {
    if (!canvas) return null;
    // Use the object's own center via getCenterPoint() — fabric handles
    // origin and scale internally, so we don't have to reimplement the
    // arithmetic. A previous origin/scale formula here both ignored
    // scale for non-center origins and over-counted it for center, so
    // the center was wrong for any scaled shape.
    const center =
      (obj as unknown as { getCenterPoint?: () => { x: number; y: number } })
        .getCenterPoint?.() ?? {
        x: (obj.left ?? 0) + (obj.width ?? 0) / 2,
        y: (obj.top ?? 0) + (obj.height ?? 0) / 2,
      };
    const cx = center.x;
    const cy = center.y;
    // Walk the canvas live rather than reading from a `$derived`
    // snapshot — Svelte 5 `$derived` only re-evaluates when tracked
    // deps change, and `canvas.getObjects()` is a method call on a
    // stable reference. The snapshot used to stay empty as new frames
    // were added, so drag-end pairing missed them.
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
          frame.width! *
          (frame.scaleX ?? 1) *
          frame.height! *
          (frame.scaleY ?? 1);
        if (area < bestArea) {
          bestArea = area;
          best = frame;
        }
      }
    }
    return best;
  }

  return { memberIndex, dragStash, rebuild, findOwning };
}
