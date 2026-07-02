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
  it('at identity, maps the node rect to its screen box with fontScale 1', () => {
    const l = computeCardLayout(input());
    expect(l.visible).toBe(true);
    expect(l).toMatchObject({ left: 100, top: 50, width: 240, height: 180, fontScale: 1 });
  });

  it('applies pan (viewport translate)', () => {
    const l = computeCardLayout(input({ vt: [1, 0, 0, 1, 30, -20] }));
    expect(l).toMatchObject({ left: 130, top: 30 });
  });

  it('applies zoom to position, size, and fontScale', () => {
    const l = computeCardLayout(input({ vt: [2, 0, 0, 2, 0, 0] }));
    expect(l).toMatchObject({ left: 200, top: 100, width: 480, height: 360, fontScale: 2 });
  });

  it('folds object scale into the screen size; fontScale follows the Y scale', () => {
    const l = computeCardLayout(input({ scaleX: 1.5, scaleY: 2 }));
    expect(l).toMatchObject({ width: 360, height: 360, fontScale: 2 });
  });

  it('culls a node fully off the left edge', () => {
    expect(computeCardLayout(input({ left: -500 })).visible).toBe(false);
  });

  it('culls a node fully below the viewport', () => {
    expect(computeCardLayout(input({ top: 900 })).visible).toBe(false);
  });

  it('keeps a node straddling the top edge visible', () => {
    expect(computeCardLayout(input({ top: -50 })).visible).toBe(true);
  });
});
