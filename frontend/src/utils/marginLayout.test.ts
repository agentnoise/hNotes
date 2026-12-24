import { describe, expect, it } from 'vitest';
import { firstFree } from '@utils/marginLayout';

describe('firstFree', () => {
  const taken = [{ top: 100, bottom: 200 }, { top: 230, bottom: 300 }];
  it('stays where it is when that is free', () => {
    expect(firstFree(20, 40, taken, 10)).toBe(20);
    expect(firstFree(400, 40, taken, 10)).toBe(400);
  });
  it('goes under what is in the way, and past a gap that is too small', () => {
    expect(firstFree(120, 40, taken, 10)).toBe(310);
    expect(firstFree(120, 5, taken, 10)).toBe(210);
  });
});
