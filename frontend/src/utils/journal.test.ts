import { describe, it, expect } from 'vitest';
import { journalMonths, dayHeading, monthHeading } from './journal';

describe('journal helpers', () => {
  it('lists months once, newest first', () => {
    const notes = [{ date: '2026-12-02' }, { date: '2026-11-29' }, { date: '2026-11-09' }, { date: '2025-06-18' }];
    expect(journalMonths(notes)).toEqual(['2026-12', '2026-11', '2025-06']);
  });

  it('heads days and months in local time', () => {
    expect(dayHeading('2025-12-18')).toContain('2025');
    expect(dayHeading('2025-12-18')).toMatch(/18/);
    expect(monthHeading('2025-12')).toContain('2025');
    expect(monthHeading('2025-12')).not.toMatch(/30|31/);
  });
});
