import { describe, it, expect } from 'vitest';
import { nextFrameName } from './useFrameDraw';

function makeFakeFrame(name: string) {
  return { kind: 'frame', frameId: name, name } as any;
}

function makeFakeCanvas(objects: unknown[]) {
  return { getObjects: () => objects } as any;
}

describe('nextFrameName', () => {
  it('returns Frame 1 when no canvas is supplied', () => {
    expect(nextFrameName(null)).toBe('Frame 1');
  });

  it('returns Frame 1 when no frames exist on the canvas', () => {
    const canvas = makeFakeCanvas([
      { type: 'rect', name: 'foo' },
      { type: 'ellipse' },
    ]);
    expect(nextFrameName(canvas)).toBe('Frame 1');
  });

  it('returns the next integer after the highest existing Frame N', () => {
    const canvas = makeFakeCanvas([
      makeFakeFrame('Frame 1'),
      makeFakeFrame('Frame 2'),
      makeFakeFrame('Frame 3'),
    ]);
    expect(nextFrameName(canvas)).toBe('Frame 4');
  });

  it('skips frames with custom (non-default) names', () => {
    const canvas = makeFakeCanvas([
      makeFakeFrame('Frame 1'),
      makeFakeFrame('My Renamed Frame'),
      makeFakeFrame('Frame 2'),
    ]);
    expect(nextFrameName(canvas)).toBe('Frame 3');
  });

  it('handles gaps in the existing numbering', () => {
    // Existing names: Frame 1, Frame 5 → next = 6, not 2.
    const canvas = makeFakeCanvas([
      makeFakeFrame('Frame 1'),
      makeFakeFrame('Frame 5'),
    ]);
    expect(nextFrameName(canvas)).toBe('Frame 6');
  });

  it('ignores non-frame objects with names matching the pattern', () => {
    // A rect literally named "Frame 99" should not influence the
    // counter — only real frames do.
    const canvas = makeFakeCanvas([
      { type: 'rect', name: 'Frame 99' },
      makeFakeFrame('Frame 1'),
    ]);
    expect(nextFrameName(canvas)).toBe('Frame 2');
  });
});
