import { describe, it, expect } from 'vitest';
import { tickRows, tickedShown } from './rowSelection';

const shown = ['a', 'b', 'c', 'd', 'e'];

describe('rowSelection', () => {
  it('ticks and unticks one row, leaving the given set alone', () => {
    const before = new Set(['a']);
    expect([...tickRows(before, shown, 'c', true)]).toEqual(['a', 'c']);
    expect([...tickRows(before, shown, 'a', false)]).toEqual([]);
    expect([...before]).toEqual(['a']);
  });

  it('a shift-click takes every row between, both ways', () => {
    expect([...tickRows(new Set(['b']), shown, 'd', true, 'b')]).toEqual(['b', 'c', 'd']);
    expect([...tickRows(new Set(['d']), shown, 'b', true, 'd')].sort()).toEqual(['b', 'c', 'd']);
    expect([...tickRows(new Set(shown), shown, 'b', false, 'd')]).toEqual(['a', 'e']);
  });

  it('a shift-click from a row that is no longer shown takes one row', () => {
    expect([...tickRows(new Set(), shown, 'd', true, 'gone')]).toEqual(['d']);
  });

  it('counts only rows on screen, in their order', () => {
    expect(tickedShown(new Set(['e', 'hidden', 'b']), shown)).toEqual(['b', 'e']);
  });
});
