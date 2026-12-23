import { describe, expect, it } from 'vitest';
import { pagesShown } from './pdfSpread';

describe('pagesShown', () => {
  it('shows one page, or the pair it is in', () => {
    expect(pagesShown(4, 5, false)).toEqual([4]);
    expect(pagesShown(3, 5, true)).toEqual([3, 4]);
    expect(pagesShown(4, 5, true)).toEqual([3, 4]);
  });
  it('leaves an odd last page alone', () => {
    expect(pagesShown(5, 5, true)).toEqual([5]);
    expect(pagesShown(1, 1, true)).toEqual([1]);
  });
});
