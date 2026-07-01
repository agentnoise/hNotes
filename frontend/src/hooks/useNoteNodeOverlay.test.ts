/**
 * Unit tests for the §59 note-node overlay's pure helpers — the excerpt
 * clamp/frontmatter-strip and the screen-space card layout math.
 */
import { describe, it, expect } from 'vitest';
import { excerpt, computeCardLayout, type CardLayoutInput } from './useNoteNodeOverlay';

const IDENTITY = [1, 0, 0, 1, 0, 0];

function input(over: Partial<CardLayoutInput> = {}): CardLayoutInput {
  return {
    left: 100, top: 50, width: 240, height: 180,
    scaleX: 1, scaleY: 1,
    vt: IDENTITY, canvasWidth: 1000, canvasHeight: 800,
    ...over,
  };
}

describe('excerpt', () => {
  it('strips a leading YAML frontmatter block', () => {
    expect(excerpt('---\ntitle: X\ntags: [a]\n---\n# Body\ntext')).toBe('# Body\ntext');
  });

  it('leaves content without frontmatter untouched', () => {
    expect(excerpt('# Just a heading\n\nbody')).toBe('# Just a heading\n\nbody');
  });

  it('clamps very long content', () => {
    const long = 'x'.repeat(5000);
    expect(excerpt(long).length).toBe(2000);
  });
});

describe('computeCardLayout', () => {
  it('at identity, maps the full node rect to its top-left with local size', () => {
    const l = computeCardLayout(input());
    expect(l.visible).toBe(true);
    expect(l.width).toBe(240);
    expect(l.height).toBe(180);
    expect(l.transform).toBe('translate(100px, 50px) scale(1, 1)');
  });

  it('applies pan (viewport translate)', () => {
    const l = computeCardLayout(input({ vt: [1, 0, 0, 1, 30, -20] }));
    expect(l.transform).toBe('translate(130px, 30px) scale(1, 1)');
  });

  it('applies zoom to position and scale', () => {
    const l = computeCardLayout(input({ vt: [2, 0, 0, 2, 0, 0] }));
    expect(l.transform).toBe('translate(200px, 100px) scale(2, 2)');
  });

  it('folds object scale into the screen scale', () => {
    const l = computeCardLayout(input({ scaleX: 1.5, scaleY: 2 }));
    expect(l.transform).toBe('translate(100px, 50px) scale(1.5, 2)');
  });

  it('culls a node fully off the left edge', () => {
    const l = computeCardLayout(input({ left: -500 }));
    expect(l.visible).toBe(false);
  });

  it('culls a node fully below the viewport', () => {
    const l = computeCardLayout(input({ top: 900 }));
    expect(l.visible).toBe(false);
  });

  it('keeps a node straddling the top edge visible', () => {
    const l = computeCardLayout(input({ top: -50 }));
    expect(l.visible).toBe(true);
  });
});
