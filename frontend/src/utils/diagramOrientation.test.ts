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
  it('vertical → target Top, source Bottom (top-to-bottom flow)', () => {
    expect(handlePositions('vertical')).toEqual({
      target: Position.Top,
      source: Position.Bottom,
    });
  });

  it('horizontal → target Left, source Right (left-to-right flow)', () => {
    expect(handlePositions('horizontal')).toEqual({
      target: Position.Left,
      source: Position.Right,
    });
  });
});
