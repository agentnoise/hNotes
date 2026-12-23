import { describe, it, expect } from 'vitest';
import { placeBeside } from './popover';

const room = { width: 1000, height: 800 };
const box = { width: 300, height: 200 };

describe('placeBeside', () => {
  it('goes under what opened it, or above when there is no room', () => {
    expect(placeBeside({ left: 100, top: 100, bottom: 130 }, box, room)).toEqual({ left: 100, top: 136 });
    expect(placeBeside({ left: 100, top: 700, bottom: 730 }, box, room)).toEqual({ left: 100, top: 494 });
  });
  it('stays inside the window', () => {
    expect(placeBeside({ left: 950, top: 100, bottom: 130 }, box, room).left).toBe(694);
    expect(placeBeside({ left: -50, top: 100, bottom: 130 }, { width: 300, height: 790 }, room)).toEqual({ left: 6, top: 6 });
  });
});
