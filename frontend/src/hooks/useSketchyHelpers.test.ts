import { describe, it, expect, vi } from 'vitest';
import {
  applyPenStyleToPath,
  forEachRoughTarget,
  isFabricGroup,
  randomSeed,
  sketchyOptionsFor,
  syncRoughCaching,
} from './useSketchyHelpers';

describe('isFabricGroup', () => {
  it.each([
    ['lowercase group', { type: 'group' }, true],
    ['capitalised Group', { type: 'Group' }, true],
    ['rect is not a group', { type: 'rect' }, false],
    ['null is not a group', null, false],
    ['object without type', {}, false],
  ])('%s', (_label, input, expected) => {
    expect(isFabricGroup(input as unknown)).toBe(expected);
  });
});

describe('forEachRoughTarget', () => {
  it('visits a non-group object once', () => {
    const obj = { type: 'rect' };
    const fn = vi.fn();
    forEachRoughTarget(obj, fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(obj);
  });

  it('visits every leaf of a group', () => {
    const a = { type: 'rect' };
    const b = { type: 'ellipse' };
    const c = { type: 'line' };
    const group = { type: 'group', _objects: [a, b, c] };
    const fn = vi.fn();
    forEachRoughTarget(group, fn);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(fn).toHaveBeenNthCalledWith(1, a);
    expect(fn).toHaveBeenNthCalledWith(2, b);
    expect(fn).toHaveBeenNthCalledWith(3, c);
  });

  it('recurses into nested groups', () => {
    const leaf = { type: 'rect' };
    const inner = { type: 'group', _objects: [leaf] };
    const outer = { type: 'group', _objects: [inner] };
    const fn = vi.fn();
    forEachRoughTarget(outer, fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(leaf);
  });

  it('handles an empty group', () => {
    const group = { type: 'group', _objects: [] };
    const fn = vi.fn();
    forEachRoughTarget(group, fn);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('syncRoughCaching', () => {
  it('disables the object cache when sketchy is true', () => {
    const obj = { sketchy: true, objectCaching: true, dirty: false };
    syncRoughCaching(obj);
    expect(obj.objectCaching).toBe(false);
    expect(obj.dirty).toBe(true);
  });

  it('disables the object cache for non-solid fill styles', () => {
    const obj = { fillStyle: 'hachure', objectCaching: true, dirty: false };
    syncRoughCaching(obj);
    expect(obj.objectCaching).toBe(false);
    expect(obj.dirty).toBe(true);
  });

  it('leaves solid + non-sketchy objects untouched', () => {
    const obj = { fillStyle: 'solid', objectCaching: true, dirty: false };
    syncRoughCaching(obj);
    expect(obj.objectCaching).toBe(true);
    expect(obj.dirty).toBe(false);
  });

  it('does not re-disable an already-disabled cache', () => {
    const obj = { sketchy: true, objectCaching: false, dirty: false };
    syncRoughCaching(obj);
    expect(obj.objectCaching).toBe(false);
    expect(obj.dirty).toBe(false);
  });

  it('tolerates null', () => {
    expect(() => syncRoughCaching(null)).not.toThrow();
  });
});

describe('randomSeed', () => {
  it('returns a non-negative 31-bit integer', () => {
    for (let i = 0; i < 100; i++) {
      const s = randomSeed();
      expect(Number.isInteger(s)).toBe(true);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(2 ** 31);
    }
  });
});

describe('sketchyOptionsFor', () => {
  it('returns an empty options object when global sketchy is off', () => {
    expect(sketchyOptionsFor(false)).toEqual({});
  });

  it('returns sketchy + roughSeed + objectCaching:false when on', () => {
    const opts = sketchyOptionsFor(true);
    expect(opts.sketchy).toBe(true);
    expect(opts.objectCaching).toBe(false);
    expect(typeof opts.roughSeed).toBe('number');
  });
});

describe('applyPenStyleToPath', () => {
  it('leaves solid paths untouched', () => {
    const set = vi.fn();
    applyPenStyleToPath({ strokeWidth: 2, set }, 2, 'solid');
    expect(set).not.toHaveBeenCalled();
  });

  it('applies a dashed array scaled to the stroke width', () => {
    const set = vi.fn();
    applyPenStyleToPath({ strokeWidth: 4, set }, 4, 'dashed');
    expect(set).toHaveBeenCalledWith({ strokeDashArray: [12, 8] });
  });

  it('applies a dotted array + round line cap', () => {
    const set = vi.fn();
    applyPenStyleToPath({ strokeWidth: 2, set }, 2, 'dotted');
    expect(set).toHaveBeenCalledWith({
      strokeDashArray: [0, 5],
      strokeLineCap: 'round',
    });
  });

  it('falls back to the supplied penWidth when the path has no strokeWidth', () => {
    const set = vi.fn();
    applyPenStyleToPath({ set }, 3, 'dashed');
    expect(set).toHaveBeenCalledWith({ strokeDashArray: [9, 6] });
  });

  it('is a no-op for null path', () => {
    expect(() => applyPenStyleToPath(null, 1, 'dashed')).not.toThrow();
  });
});
