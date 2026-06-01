import { describe, expect, it, beforeEach } from 'vitest';
import {
  _resetHatchPatternCache,
  buildHatchPattern,
  getPatternPreviewDataURL,
  isPatternStyle,
  readHatchMeta,
} from './hatchPattern';

beforeEach(() => {
  _resetHatchPatternCache();
});

describe('isPatternStyle', () => {
  it('returns false only for solid', () => {
    expect(isPatternStyle('solid')).toBe(false);
    expect(isPatternStyle('hatch')).toBe(true);
    expect(isPatternStyle('cross-hatch')).toBe(true);
    expect(isPatternStyle('dots')).toBe(true);
  });
});

describe('buildHatchPattern', () => {
  it('returns a fabric Pattern with an HTMLCanvasElement source', () => {
    const p = buildHatchPattern('hatch', '#3b82f6', 1);
    expect(p.repeat).toBe('repeat');
    expect(p.source).toBeInstanceOf(HTMLCanvasElement);
    const c = p.source as HTMLCanvasElement;
    expect(c.width).toBe(16);
    expect(c.height).toBe(16);
  });

  it('stamps the style/color/opacity meta on the Pattern', () => {
    const p = buildHatchPattern('cross-hatch', '#ff0000', 0.5);
    const meta = readHatchMeta(p);
    expect(meta).toEqual({ style: 'cross-hatch', color: '#ff0000', opacity: 0.5 });
  });

  it('returns the same Pattern instance for identical (style, color, opacity)', () => {
    const a = buildHatchPattern('hatch', '#3b82f6', 1);
    const b = buildHatchPattern('hatch', '#3b82f6', 1);
    expect(a).toBe(b);
  });

  it('returns distinct Patterns for different colors', () => {
    const a = buildHatchPattern('hatch', '#3b82f6', 1);
    const b = buildHatchPattern('hatch', '#10b981', 1);
    expect(a).not.toBe(b);
  });

  it('returns distinct Patterns for different opacities', () => {
    const a = buildHatchPattern('hatch', '#3b82f6', 1);
    const b = buildHatchPattern('hatch', '#3b82f6', 0.5);
    expect(a).not.toBe(b);
  });

  // Pixel-level rendering verification lives in manual QA — jsdom does
  // not implement Canvas 2D rendering, so getImageData/toDataURL return
  // empty results. Tests below cover the surface that doesn't require a
  // real canvas backend: identity, caching, metadata, color parsing.

  it('returns distinct Patterns across the three styles', () => {
    const a = buildHatchPattern('hatch', '#000000', 1);
    const b = buildHatchPattern('cross-hatch', '#000000', 1);
    const c = buildHatchPattern('dots', '#000000', 1);
    expect(a).not.toBe(b);
    expect(b).not.toBe(c);
    expect(a).not.toBe(c);
  });

  it('handles short hex (#RGB) colors', () => {
    expect(() => buildHatchPattern('hatch', '#f00', 1)).not.toThrow();
  });

  it('handles rgb()/rgba() color strings', () => {
    expect(() =>
      buildHatchPattern('hatch', 'rgb(255, 0, 0)', 1),
    ).not.toThrow();
    expect(() =>
      buildHatchPattern('hatch', 'rgba(255, 0, 0, 0.5)', 1),
    ).not.toThrow();
  });
});

describe('readHatchMeta', () => {
  it('returns null for plain color strings', () => {
    expect(readHatchMeta('#ff0000')).toBeNull();
    expect(readHatchMeta('transparent')).toBeNull();
  });

  it('returns null for falsy values', () => {
    expect(readHatchMeta(null)).toBeNull();
    expect(readHatchMeta(undefined)).toBeNull();
  });

  it('returns null for patterns without the hatch marker', () => {
    // Simulating an image-pattern fill from elsewhere (no marker stamp).
    const fakePattern = { repeat: 'repeat', source: document.createElement('canvas') };
    expect(readHatchMeta(fakePattern)).toBeNull();
  });
});

describe('getPatternPreviewDataURL', () => {
  // jsdom returns null for canvases without a real backend, so we can't
  // assert content here. Just verify the call shape doesn't blow up.
  it('does not throw', () => {
    expect(() => getPatternPreviewDataURL('hatch', '#3b82f6')).not.toThrow();
  });
});
