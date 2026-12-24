import { describe, expect, it } from 'vitest';
import { dropSide } from './folderDrag';

describe('dropSide', () => {
  it('is before in the upper half and after in the lower', () => {
    const box = { top: 100, height: 40 };
    expect(dropSide(105, box)).toBe('before');
    expect(dropSide(120, box)).toBe('after');
    expect(dropSide(139, box)).toBe('after');
  });
});
