import { describe, it, expect } from 'vitest';
import { journalMonths, dateKey, dayHeading, firstWeekday, monthHeading, monthWeeks, stepMonth } from './journal';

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

describe('calendar', () => {
  it('steps through months and years', () => {
    expect([stepMonth('2026-12', 1), stepMonth('2026-01', -1)]).toEqual(['2027-01', '2025-12']);
    expect(dateKey(new Date(2026, 1, 3))).toBe('2026-02-03');
  });
  it('fills weeks that start on the day asked for', () => {
    // December 2026 begins on a Tuesday.
    const monday = monthWeeks('2026-12', 1);
    expect(monday[0].slice(0, 2)).toEqual([null, '2026-12-01']);
    expect(monthWeeks('2026-12', 0)[0].indexOf('2026-12-01')).toBe(2);
    expect(monday.flat().filter(Boolean)).toHaveLength(31);
    expect(monday.every((week) => week.length === 7)).toBe(true);
    expect(monthWeeks('2024-02', 0).flat().filter(Boolean)).toHaveLength(29);
  });
  it('knows a first weekday for any language, and falls back to Sunday', () => {
    expect(firstWeekday('en-US')).toBe(0);
    expect(firstWeekday('not a language')).toBe(0);
  });
});
