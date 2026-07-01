/**
 * Unit tests for the §59 note-node overlay's pure helpers — the excerpt
 * clamp/frontmatter-strip and the screen-space body layout math.
 */
import { describe, it, expect } from 'vitest';
import { excerpt, computeBodyLayout, type BodyLayoutInput } from './useNoteNodeOverlay';

const IDENTITY = [1, 0, 0, 1, 0, 0];

function input(over: Partial<BodyLayoutInput> = {}): BodyLayoutInput {
  return {
    left: 100, top: 50, width: 240, height: 180,
    scaleX: 1, scaleY: 1,
    vt: IDENTITY, canvasWidth: 1000, canvasHeight: 800, barH: 28,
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

describe('computeBodyLayout', () => {
  it('at identity, offsets the body below the title bar and keeps local size', () => {
    const l = computeBodyLayout(input());
    expect(l.visible).toBe(true);
    expect(l.width).toBe(240);
    expect(l.height).toBe(180 - 28);
    // top-left at (100, 50); body starts 28px below the top.
    expect(l.transform).toBe('translate(100px, 78px) scale(1, 1)');
  });

  it('applies pan (viewport translate)', () => {
    const l = computeBodyLayout(input({ vt: [1, 0, 0, 1, 30, -20] }));
    expect(l.transform).toBe('translate(130px, 58px) scale(1, 1)');
  });

  it('applies zoom to position, title-bar offset, and scale', () => {
    const l = computeBodyLayout(input({ vt: [2, 0, 0, 2, 0, 0] }));
    // screenLeft = 2*100 = 200; screenTop = 2*50 = 100; +barH*scaleY*zoom = 28*2 = 56.
    expect(l.transform).toBe('translate(200px, 156px) scale(2, 2)');
  });

  it('folds object scale into the screen scale', () => {
    const l = computeBodyLayout(input({ scaleX: 1.5, scaleY: 2 }));
    expect(l.transform).toBe('translate(100px, 106px) scale(1.5, 2)');
  });

  it('culls a node fully off the left edge', () => {
    const l = computeBodyLayout(input({ left: -500 }));
    expect(l.visible).toBe(false);
  });

  it('culls a node fully below the viewport', () => {
    const l = computeBodyLayout(input({ top: 900 }));
    expect(l.visible).toBe(false);
  });

  it('keeps a node straddling the top edge visible', () => {
    const l = computeBodyLayout(input({ top: -50 }));
    expect(l.visible).toBe(true);
  });
});
