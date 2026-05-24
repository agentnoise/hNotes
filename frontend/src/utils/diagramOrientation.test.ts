import { describe, it, expect } from 'vitest';
import { Position } from '@xyflow/svelte';
import {
  nodeOrientation,
  handlePositions,
  DEFAULT_ORIENTATION,
} from './diagramOrientation';

describe('nodeOrientation', () => {
  it('defaults to vertical when the field is absent (legacy nodes)', () => {
    expect(nodeOrientation({ label: 'A' })).toBe('vertical');
  });

  it('returns horizontal when explicitly set', () => {
    expect(nodeOrientation({ label: 'A', orientation: 'horizontal' })).toBe('horizontal');
  });

  it('returns vertical when explicitly set', () => {
    expect(nodeOrientation({ label: 'A', orientation: 'vertical' })).toBe('vertical');
  });

  it('falls back to vertical for unknown values', () => {
    // Defends against bad data coming off disk.
    const data = { label: 'A', orientation: 'diagonal' } as unknown as Parameters<typeof nodeOrientation>[0];
    expect(nodeOrientation(data)).toBe('vertical');
  });

  it('DEFAULT_ORIENTATION is vertical', () => {
    expect(DEFAULT_ORIENTATION).toBe('vertical');
  });
});

describe('handlePositions', () => {
  it('vertical → primary Top/Bottom, alt Left/Right', () => {
    expect(handlePositions('vertical')).toEqual({
      primaryTarget: Position.Top,
      primarySource: Position.Bottom,
      altTarget: Position.Left,
      altSource: Position.Right,
    });
  });

  it('horizontal → primary Left/Right, alt Top/Bottom', () => {
    expect(handlePositions('horizontal')).toEqual({
      primaryTarget: Position.Left,
      primarySource: Position.Right,
      altTarget: Position.Top,
      altSource: Position.Bottom,
    });
  });

  it('alt positions live on the perpendicular axis to the primaries', () => {
    // Connections across orientations need somewhere reachable to drop. The
    // alts give every node a target + source on the off-axis so a drag from
    // a horizontal source (Right) can land on a vertical node's left side,
    // not just its top.
    const v = handlePositions('vertical');
    const h = handlePositions('horizontal');
    expect([v.primaryTarget, v.primarySource]).not.toContain(v.altTarget);
    expect([v.primaryTarget, v.primarySource]).not.toContain(v.altSource);
    expect([h.primaryTarget, h.primarySource]).not.toContain(h.altTarget);
    expect([h.primaryTarget, h.primarySource]).not.toContain(h.altSource);
  });
});
