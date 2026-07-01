import { describe, it, expect } from 'vitest';
import {
  rectCenter,
  borderPoint,
  connectorEndpoints,
  arrowHead,
  midpoint,
  type Rect,
} from './connectorMath';

const box = (left: number, top: number, w = 100, h = 100): Rect => ({
  left, top, width: w, height: h,
});

describe('rectCenter', () => {
  it('returns the geometric center', () => {
    expect(rectCenter(box(0, 0, 100, 60))).toEqual({ x: 50, y: 30 });
  });
});

describe('borderPoint', () => {
  it('exits the right edge toward a target to the right', () => {
    // center (50,50); target far right → crosses right edge at x=100, y=50.
    expect(borderPoint(box(0, 0), { x: 500, y: 50 })).toEqual({ x: 100, y: 50 });
  });

  it('exits the top edge toward a target above', () => {
    expect(borderPoint(box(0, 0), { x: 50, y: -500 })).toEqual({ x: 50, y: 0 });
  });

  it('exits a corner toward a diagonal target', () => {
    // 45° target → clips at the corner (100,100).
    expect(borderPoint(box(0, 0), { x: 1000, y: 1000 })).toEqual({ x: 100, y: 100 });
  });

  it('returns the center when the target coincides with it', () => {
    expect(borderPoint(box(0, 0), { x: 50, y: 50 })).toEqual({ x: 50, y: 50 });
  });
});

describe('connectorEndpoints', () => {
  it('anchors on the facing edges of two horizontally separated boxes', () => {
    const a = box(0, 0); // center (50,50), right edge x=100
    const b = box(200, 0); // center (250,50), left edge x=200
    const { p1, p2 } = connectorEndpoints(a, b);
    expect(p1).toEqual({ x: 100, y: 50 });
    expect(p2).toEqual({ x: 200, y: 50 });
  });

  it('is symmetric top/bottom for vertically separated boxes', () => {
    const a = box(0, 0);
    const b = box(0, 200);
    const { p1, p2 } = connectorEndpoints(a, b);
    expect(p1).toEqual({ x: 50, y: 100 });
    expect(p2).toEqual({ x: 50, y: 200 });
  });
});

describe('arrowHead', () => {
  it('opens back toward the incoming direction (horizontal)', () => {
    // tip at (100,0), arriving from the left → barbs sit left of the tip,
    // symmetric above/below the axis.
    const [a, b] = arrowHead({ x: 100, y: 0 }, { x: 0, y: 0 }, 10, Math.PI / 6);
    expect(a.x).toBeLessThan(100);
    expect(b.x).toBeLessThan(100);
    expect(a.y).toBeCloseTo(-b.y, 6);
    expect(Math.abs(a.y)).toBeGreaterThan(0);
  });
});

describe('midpoint', () => {
  it('averages the two points', () => {
    expect(midpoint({ x: 0, y: 0 }, { x: 10, y: 20 })).toEqual({ x: 5, y: 10 });
  });
});
