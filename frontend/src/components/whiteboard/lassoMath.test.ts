import { describe, it, expect } from 'vitest';
import { pointInPolygon, selectByLasso, type Point2D } from './lassoMath';

const square: Point2D[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

describe('pointInPolygon', () => {
  it('returns false for degenerate polygons (< 3 points)', () => {
    expect(pointInPolygon({ x: 0, y: 0 }, [])).toBe(false);
    expect(pointInPolygon({ x: 0, y: 0 }, [{ x: 0, y: 0 }])).toBe(false);
    expect(
      pointInPolygon({ x: 0, y: 0 }, [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ]),
    ).toBe(false);
  });

  it('detects an inside point', () => {
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
  });

  it('detects an outside point', () => {
    expect(pointInPolygon({ x: 20, y: 5 }, square)).toBe(false);
    expect(pointInPolygon({ x: -1, y: 5 }, square)).toBe(false);
    expect(pointInPolygon({ x: 5, y: 20 }, square)).toBe(false);
  });

  it('handles concave polygons (C-shape)', () => {
    // C-shape: bay open to the right
    const cShape: Point2D[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 2 },
      { x: 2, y: 2 },
      { x: 2, y: 8 },
      { x: 10, y: 8 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    // Center of the bay (inside the bay = outside the polygon)
    expect(pointInPolygon({ x: 6, y: 5 }, cShape)).toBe(false);
    // Within the left thick spine (inside the polygon)
    expect(pointInPolygon({ x: 1, y: 5 }, cShape)).toBe(true);
    // Inside the top horn (inside the polygon)
    expect(pointInPolygon({ x: 6, y: 1 }, cShape)).toBe(true);
  });

  it('works for a triangle', () => {
    const tri: Point2D[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 5, y: 10 },
    ];
    expect(pointInPolygon({ x: 5, y: 5 }, tri)).toBe(true);
    expect(pointInPolygon({ x: 0, y: 5 }, tri)).toBe(false);
  });
});

describe('selectByLasso', () => {
  const objs = [
    { id: 'a', center: { x: 5, y: 5 } }, // inside square
    { id: 'b', center: { x: 20, y: 5 } }, // outside
    { id: 'c', center: { x: 9, y: 9 } }, // inside (near corner)
    { id: 'd', center: { x: 11, y: 11 } }, // outside
  ];

  it('returns objects whose centers fall inside the polygon', () => {
    const out = selectByLasso(objs, square);
    expect(out.map((o) => o.id).sort()).toEqual(['a', 'c']);
  });

  it('returns empty for degenerate polygons', () => {
    expect(selectByLasso(objs, [])).toEqual([]);
    expect(
      selectByLasso(objs, [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
    ).toEqual([]);
  });

  it('returns empty when no object centers are inside', () => {
    // Tiny polygon away from any center
    const tiny: Point2D[] = [
      { x: 100, y: 100 },
      { x: 101, y: 100 },
      { x: 100, y: 101 },
    ];
    expect(selectByLasso(objs, tiny)).toEqual([]);
  });
});
