import { describe, it, expect } from 'vitest';
import { WhiteboardHistory } from './useWhiteboardHistory';

describe('WhiteboardHistory', () => {
  it('starts empty (no undo / no redo) before initialize', () => {
    const h = new WhiteboardHistory();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  it('initialize seeds a baseline; no undo until at least one snapshot', () => {
    const h = new WhiteboardHistory();
    h.initialize('S0');
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
  });

  it('snapshot moves the cursor and enables undo', () => {
    const h = new WhiteboardHistory();
    h.initialize('S0');
    h.snapshot('S1');
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(false);
  });

  it('undo returns the previous state and enables redo', () => {
    const h = new WhiteboardHistory();
    h.initialize('S0');
    h.snapshot('S1');
    h.snapshot('S2');
    expect(h.undo()).toBe('S1');
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(true);
    expect(h.undo()).toBe('S0');
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(true);
  });

  it('redo walks back forward to a previously-undone state', () => {
    const h = new WhiteboardHistory();
    h.initialize('S0');
    h.snapshot('S1');
    h.snapshot('S2');
    h.undo();
    h.undo();
    expect(h.redo()).toBe('S1');
    expect(h.redo()).toBe('S2');
    expect(h.canRedo).toBe(false);
  });

  it('snapshot after an undo prunes the redo tail (branching)', () => {
    const h = new WhiteboardHistory();
    h.initialize('S0');
    h.snapshot('S1');
    h.snapshot('S2');
    h.undo(); // now at S1
    h.snapshot('S3'); // branches; S2 is gone
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBe('S1');
    expect(h.redo()).toBe('S3');
  });

  it('dedupes consecutive identical states', () => {
    const h = new WhiteboardHistory();
    h.initialize('S0');
    h.snapshot('S1');
    h.snapshot('S1'); // ignored
    h.snapshot('S1'); // ignored
    expect(h.undo()).toBe('S0');
    expect(h.canUndo).toBe(false);
  });

  it('caps the stack and drops the oldest entry', () => {
    const h = new WhiteboardHistory(3);
    h.initialize('S0');
    h.snapshot('S1');
    h.snapshot('S2'); // [S0, S1, S2], cursor=2 — capped
    h.snapshot('S3'); // overflow → drop S0 → [S1, S2, S3], cursor=2
    expect(h.undo()).toBe('S2');
    expect(h.undo()).toBe('S1');
    // S0 is gone — bottom of the stack is S1 now
    expect(h.canUndo).toBe(false);
  });

  it('withSuppression blocks snapshots inside the callback', () => {
    const h = new WhiteboardHistory();
    h.initialize('S0');
    h.snapshot('S1');
    h.withSuppression(() => {
      h.snapshot('SX');
      h.snapshot('SY');
    });
    // SX and SY did not record
    expect(h.undo()).toBe('S0');
    expect(h.canUndo).toBe(false);
  });

  it('withSuppression restores prior suppression state on exit', () => {
    const h = new WhiteboardHistory();
    h.initialize('S0');
    h.withSuppression(() => {
      h.withSuppression(() => {
        // still suppressed
      });
      // still suppressed by outer
      h.snapshot('SX');
    });
    // back to normal
    h.snapshot('S1');
    expect(h.canUndo).toBe(true);
    expect(h.undo()).toBe('S0');
  });
});
