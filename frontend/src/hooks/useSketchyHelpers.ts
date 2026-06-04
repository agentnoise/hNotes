/**
 * Whiteboard sketchy / rough.js helpers.
 *
 * The §45 "sketchy" mode renders shapes through rough.js prototype
 * patches instead of fabric's normal `_render`. A handful of small
 * functions glue the per-object flags (`sketchy`, `fillStyle`,
 * `roughSeed`) to fabric's caching + serialisation model. Originally
 * inline in `WhiteboardEditor.svelte`; extracted here so the pure
 * helpers (`sketchyOptionsFor`, `applyPenStyleToPath`, `isFabricGroup`)
 * get unit-tested without spinning up fabric.
 */

import type { Canvas } from 'fabric';
import { migrateLegacyHatchObject } from '@utils/roughRender';

export type PenStyle = 'solid' | 'dashed' | 'dotted';

/** Construction-time options that flag a brand-new shape as sketchy. */
export interface SketchyConstructionOptions {
  sketchy?: boolean;
  roughSeed?: number;
  objectCaching?: boolean;
}

/** True when the object is a fabric Group (or fabric v7's ActiveSelection
 *  whose `type` capitalisation differs across the codebase). Used as a
 *  recursive container test by `forEachRoughTarget`. */
export function isFabricGroup(o: unknown): boolean {
  const t = (o as { type?: string } | null)?.type;
  return t === 'group' || t === 'Group';
}

/** Walk a fabric object treating Groups as recursive containers of
 *  their `_objects`. The callback fires on each leaf object whose
 *  rendering goes through the rough.js patches. */
export function forEachRoughTarget(o: unknown, fn: (child: unknown) => void): void {
  if (isFabricGroup(o)) {
    const children = (o as { _objects?: unknown[] })._objects ?? [];
    for (const child of children) forEachRoughTarget(child, fn);
  } else {
    fn(o);
  }
}

/** §45 — Fabric's per-object cache canvas is incompatible with rough.js
 *  because RoughCanvas draws to the *main* canvas. Disabling the cache
 *  forces fabric to call _render directly on the main canvas where
 *  rough.js is drawing. Persists via fabric's default serializer so the
 *  flag survives save/load. */
export function syncRoughCaching(o: unknown): void {
  const obj = o as { sketchy?: boolean; fillStyle?: string; objectCaching?: boolean; dirty?: boolean } | null;
  if (!obj) return;
  const wantsRough = obj.sketchy === true || (!!obj.fillStyle && obj.fillStyle !== 'solid');
  if (wantsRough && obj.objectCaching !== false) {
    obj.objectCaching = false;
    obj.dirty = true;
  }
}

/** Random 31-bit seed for rough.js's deterministic-per-object jitter. */
export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

/** Construction-time options for new shapes when the global sketchy
 *  toggle is on. Returns an empty object otherwise — spread into a
 *  fabric constructor argument. */
export function sketchyOptionsFor(globalSketchy: boolean): SketchyConstructionOptions {
  if (!globalSketchy) return {};
  return { sketchy: true, roughSeed: randomSeed(), objectCaching: false };
}

/** §45F — One-shot migration of §42 legacy hatch fields after
 *  loadFromJSON. Also runs syncRoughCaching for boards saved with
 *  sketchy/non-solid-fillStyle before the cache-disable fix. */
export function migrateLegacyHatchFields(c: Canvas): void {
  for (const obj of c.getObjects()) {
    migrateLegacyHatchObject(obj as unknown as Record<string, unknown>);
    syncRoughCaching(obj);
  }
}

/** §44 — Apply the current pen style (dashed / dotted) to a Path
 *  produced by PencilBrush. Dash array scales with stroke width so
 *  thick strokes still read as broken. Solid paths are left untouched.
 *
 *  The path arg is `unknown` because fabric's Path type is a moving
 *  target across versions; we narrow internally. */
export function applyPenStyleToPath(
  path: unknown,
  penWidth: number,
  penStyle: PenStyle,
): void {
  if (!path) return;
  const p = path as { strokeWidth?: number; set?: (opts: object) => void };
  if (!p.set) return;
  const w = p.strokeWidth ?? penWidth ?? 1;
  if (penStyle === 'dashed') {
    p.set({ strokeDashArray: [w * 3, w * 2] });
  } else if (penStyle === 'dotted') {
    p.set({ strokeDashArray: [0, w * 2.5], strokeLineCap: 'round' });
  }
}
