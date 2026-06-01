import { describe, expect, it } from 'vitest';
import {
  migrateLegacyHatchObject,
  roughOptionsFor,
  shouldUseRough,
  SKETCHY_FILL_STYLES,
} from './roughRender';

describe('shouldUseRough', () => {
  it('returns true when sketchy is explicitly true', () => {
    expect(shouldUseRough({ sketchy: true })).toBe(true);
  });

  it('returns true for any non-solid fillStyle', () => {
    expect(shouldUseRough({ fillStyle: 'hachure' })).toBe(true);
    expect(shouldUseRough({ fillStyle: 'cross-hatch' })).toBe(true);
    expect(shouldUseRough({ fillStyle: 'dots' })).toBe(true);
    expect(shouldUseRough({ fillStyle: 'zigzag' })).toBe(true);
  });

  it('returns false for solid fillStyle and absent sketchy', () => {
    expect(shouldUseRough({ fillStyle: 'solid' })).toBe(false);
    expect(shouldUseRough({})).toBe(false);
    expect(shouldUseRough({ sketchy: false })).toBe(false);
  });

  it('returns true when both sketchy and non-solid fillStyle are set', () => {
    expect(shouldUseRough({ sketchy: true, fillStyle: 'hachure' })).toBe(true);
  });
});

describe('roughOptionsFor', () => {
  it('passes through stroke, strokeWidth, and seed', () => {
    const opts = roughOptionsFor({
      stroke: '#ff0000',
      strokeWidth: 4,
      roughSeed: 42,
      sketchy: true,
    });
    expect(opts.stroke).toBe('#ff0000');
    expect(opts.strokeWidth).toBe(4);
    expect(opts.seed).toBe(42);
  });

  it('uses roughness=0 / bowing=0 when sketchy is false', () => {
    const opts = roughOptionsFor({ stroke: '#000', strokeWidth: 1 });
    expect(opts.roughness).toBe(0);
    expect(opts.bowing).toBe(0);
  });

  it('uses roughness=2 / bowing=1 when sketchy is true', () => {
    const opts = roughOptionsFor({ stroke: '#000', strokeWidth: 1, sketchy: true });
    expect(opts.roughness).toBe(2);
    expect(opts.bowing).toBe(1);
  });

  it('emits fill + fillStyle when fillStyle is non-solid and fill is a real color', () => {
    const opts = roughOptionsFor({
      stroke: '#000',
      strokeWidth: 2,
      fill: '#3b82f6',
      fillStyle: 'hachure',
    });
    expect(opts.fill).toBe('#3b82f6');
    expect(opts.fillStyle).toBe('hachure');
    expect(opts.fillWeight).toBeGreaterThan(0);
    expect(opts.hachureGap).toBeGreaterThanOrEqual(4);
    expect(opts.hachureAngle).toBe(-41);
  });

  it('emits fillStyle=solid + fill when sketchy with a solid fill', () => {
    const opts = roughOptionsFor({
      stroke: '#000',
      strokeWidth: 2,
      fill: '#3b82f6',
      fillStyle: 'solid',
      sketchy: true,
    });
    expect(opts.fill).toBe('#3b82f6');
    expect(opts.fillStyle).toBe('solid');
  });

  it('omits fill entirely when fill is transparent', () => {
    const opts = roughOptionsFor({
      stroke: '#000',
      strokeWidth: 2,
      fill: 'transparent',
      fillStyle: 'hachure',
    });
    expect(opts.fill).toBeUndefined();
    expect(opts.fillStyle).toBeUndefined();
  });

  it('scales fillWeight + hachureGap with strokeWidth', () => {
    const thin = roughOptionsFor({
      stroke: '#000',
      strokeWidth: 1,
      fill: '#000',
      fillStyle: 'hachure',
    });
    const thick = roughOptionsFor({
      stroke: '#000',
      strokeWidth: 4,
      fill: '#000',
      fillStyle: 'hachure',
    });
    expect(Number(thick.fillWeight)).toBeGreaterThan(Number(thin.fillWeight));
    expect(Number(thick.hachureGap)).toBeGreaterThan(Number(thin.hachureGap));
  });

  it('passes strokeDashArray through as strokeLineDash', () => {
    const opts = roughOptionsFor({
      stroke: '#000',
      strokeWidth: 2,
      strokeDashArray: [8, 4],
    });
    expect(opts.strokeLineDash).toEqual([8, 4]);
  });

  it('omits strokeLineDash when the dash array is null/empty', () => {
    expect(roughOptionsFor({ stroke: '#000', strokeWidth: 2 }).strokeLineDash).toBeUndefined();
    expect(
      roughOptionsFor({ stroke: '#000', strokeWidth: 2, strokeDashArray: [] }).strokeLineDash,
    ).toBeUndefined();
  });

  it('falls back to a sane default seed when none provided', () => {
    const opts = roughOptionsFor({ stroke: '#000', strokeWidth: 1, sketchy: true });
    expect(typeof opts.seed).toBe('number');
  });
});

describe('SKETCHY_FILL_STYLES', () => {
  it('lists exactly the five supported styles in order', () => {
    expect(SKETCHY_FILL_STYLES).toEqual([
      'solid',
      'hachure',
      'cross-hatch',
      'dots',
      'zigzag',
    ]);
  });
});

describe('migrateLegacyHatchObject', () => {
  it('returns false and leaves the object alone when no legacy field is present', () => {
    const obj: Record<string, unknown> = { type: 'Rect', width: 100, height: 50 };
    const migrated = migrateLegacyHatchObject(obj);
    expect(migrated).toBe(false);
    expect(obj).toEqual({ type: 'Rect', width: 100, height: 50 });
  });

  it('maps fillHatchStyle:hatch → fillStyle:hachure', () => {
    const obj: Record<string, unknown> = {
      type: 'Rect',
      fillHatchStyle: 'hatch',
      fillHatchColor: '#3b82f6',
    };
    expect(migrateLegacyHatchObject(obj)).toBe(true);
    expect(obj.fillStyle).toBe('hachure');
    expect(obj.fill).toBe('#3b82f6');
    expect(obj.fillHatchStyle).toBeUndefined();
    expect(obj.fillHatchColor).toBeUndefined();
  });

  it('preserves cross-hatch and dots verbatim', () => {
    const a: Record<string, unknown> = { fillHatchStyle: 'cross-hatch', fillHatchColor: '#000' };
    const b: Record<string, unknown> = { fillHatchStyle: 'dots', fillHatchColor: '#000' };
    migrateLegacyHatchObject(a);
    migrateLegacyHatchObject(b);
    expect(a.fillStyle).toBe('cross-hatch');
    expect(b.fillStyle).toBe('dots');
  });

  it('assigns a stable roughSeed if none exists', () => {
    const obj: Record<string, unknown> = { fillHatchStyle: 'hatch', fillHatchColor: '#000' };
    migrateLegacyHatchObject(obj);
    expect(typeof obj.roughSeed).toBe('number');
    expect(obj.roughSeed).toBeGreaterThanOrEqual(0);
  });

  it('does not overwrite an existing roughSeed', () => {
    const obj: Record<string, unknown> = {
      fillHatchStyle: 'hatch',
      fillHatchColor: '#000',
      roughSeed: 999,
    };
    migrateLegacyHatchObject(obj);
    expect(obj.roughSeed).toBe(999);
  });

  it('is idempotent — second call returns false and does not double-migrate', () => {
    const obj: Record<string, unknown> = {
      fillHatchStyle: 'hatch',
      fillHatchColor: '#3b82f6',
    };
    expect(migrateLegacyHatchObject(obj)).toBe(true);
    expect(migrateLegacyHatchObject(obj)).toBe(false);
    expect(obj.fillStyle).toBe('hachure');
  });

  it('drops legacy fields even if the style is unrecognised (cleanup-only)', () => {
    const obj: Record<string, unknown> = {
      fillHatchStyle: 'bogus',
      fillHatchColor: '#000',
    };
    expect(migrateLegacyHatchObject(obj)).toBe(true);
    // Unknown style → no fillStyle assigned, but legacy fields are gone
    expect(obj.fillStyle).toBeUndefined();
    expect(obj.fillHatchStyle).toBeUndefined();
    expect(obj.fillHatchColor).toBeUndefined();
  });
});
