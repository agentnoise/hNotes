import { describe, it, expect } from 'vitest';
import {
  formatDailyNoteName,
  formatFileSize,
  formatRelativeTime,
  formatRelativeTimeISO,
  formatShortDate,
} from './format';

// ============================================================
// formatFileSize
// ============================================================

describe('formatFileSize', () => {
  it('returns "—" for null', () => {
    expect(formatFileSize(null)).toBe('—');
  });

  it('returns "—" for undefined', () => {
    expect(formatFileSize(undefined)).toBe('—');
  });

  it('returns "—" for zero', () => {
    expect(formatFileSize(0)).toBe('—');
  });

  it('formats bytes', () => {
    expect(formatFileSize(512)).toBe('512 B');
  });

  it('formats 1 byte', () => {
    expect(formatFileSize(1)).toBe('1 B');
  });

  it('formats kilobytes', () => {
    expect(formatFileSize(1024)).toBe('1.0 KB');
  });

  it('formats fractional kilobytes', () => {
    expect(formatFileSize(1536)).toBe('1.5 KB');
  });

  it('formats megabytes', () => {
    expect(formatFileSize(1048576)).toBe('1.0 MB');
  });

  it('formats gigabytes', () => {
    expect(formatFileSize(1073741824)).toBe('1.0 GB');
  });

  it('formats terabytes', () => {
    expect(formatFileSize(1099511627776)).toBe('1.0 TB');
  });

  it('does not exceed TB unit', () => {
    expect(formatFileSize(1125899906842624)).toBe('1024.0 TB');
  });

  it('formats large file sizes', () => {
    expect(formatFileSize(5242880)).toBe('5.0 MB');
  });

  it('formats small byte values', () => {
    expect(formatFileSize(100)).toBe('100 B');
  });
});

// ============================================================
// formatRelativeTime
// ============================================================

describe('formatRelativeTime', () => {
  it('returns "—" for null', () => {
    expect(formatRelativeTime(null)).toBe('—');
  });

  it('returns "—" for undefined', () => {
    expect(formatRelativeTime(undefined)).toBe('—');
  });

  it('returns "just now" for current time', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(formatRelativeTime(now)).toBe('just now');
  });

  it('returns "just now" for a few seconds ago', () => {
    const now = Math.floor(Date.now() / 1000) - 30;
    expect(formatRelativeTime(now)).toBe('just now');
  });

  it('returns "1 min ago" for 60 seconds ago', () => {
    const now = Math.floor(Date.now() / 1000) - 60;
    expect(formatRelativeTime(now)).toBe('1 min ago');
  });

  it('returns "5 min ago" for 5 minutes ago', () => {
    const now = Math.floor(Date.now() / 1000) - 300;
    expect(formatRelativeTime(now)).toBe('5 min ago');
  });

  it('returns "1 hour ago" for 1 hour ago', () => {
    const now = Math.floor(Date.now() / 1000) - 3600;
    expect(formatRelativeTime(now)).toBe('1 hour ago');
  });

  it('returns "3 hours ago" for 3 hours ago', () => {
    const now = Math.floor(Date.now() / 1000) - 10800;
    expect(formatRelativeTime(now)).toBe('3 hours ago');
  });

  it('returns "1 day ago" for 1 day ago', () => {
    const now = Math.floor(Date.now() / 1000) - 86400;
    expect(formatRelativeTime(now)).toBe('1 day ago');
  });

  it('returns "3 days ago" for 3 days ago', () => {
    const now = Math.floor(Date.now() / 1000) - 259200;
    expect(formatRelativeTime(now)).toBe('3 days ago');
  });

  it('returns "1 week ago" for 7 days ago', () => {
    const now = Math.floor(Date.now() / 1000) - 604800;
    expect(formatRelativeTime(now)).toBe('1 week ago');
  });

  it('returns "2 weeks ago" for 14 days ago', () => {
    const now = Math.floor(Date.now() / 1000) - 1209600;
    expect(formatRelativeTime(now)).toBe('2 weeks ago');
  });

  it('returns "1 month ago" for 30 days ago', () => {
    const now = Math.floor(Date.now() / 1000) - 2592000;
    expect(formatRelativeTime(now)).toBe('1 month ago');
  });

  it('returns "6 months ago" for 180 days ago', () => {
    const now = Math.floor(Date.now() / 1000) - 15552000;
    expect(formatRelativeTime(now)).toBe('6 months ago');
  });

  it('returns "1 year ago" for 365 days ago', () => {
    const now = Math.floor(Date.now() / 1000) - 31536000;
    expect(formatRelativeTime(now)).toBe('1 year ago');
  });

  it('returns "2 years ago" for 730 days ago', () => {
    const now = Math.floor(Date.now() / 1000) - 63072000;
    expect(formatRelativeTime(now)).toBe('2 years ago');
  });

  it('returns "just now" for future timestamps', () => {
    const future = Math.floor(Date.now() / 1000) + 300;
    expect(formatRelativeTime(future)).toBe('just now');
  });
});

describe('formatRelativeTimeISO', () => {
  it('returns "—" for null', () => {
    expect(formatRelativeTimeISO(null)).toBe('—');
  });

  it('returns "—" for undefined', () => {
    expect(formatRelativeTimeISO(undefined)).toBe('—');
  });

  it('returns "just now" for current time', () => {
    const now = new Date().toISOString();
    expect(formatRelativeTimeISO(now)).toBe('just now');
  });

  it('returns "5 min ago" for 5 minutes ago', () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    expect(formatRelativeTimeISO(fiveMinAgo)).toBe('5 min ago');
  });

  it('returns "1 day ago" for 1 day ago', () => {
    const oneDayAgo = new Date(Date.now() - 86400 * 1000).toISOString();
    expect(formatRelativeTimeISO(oneDayAgo)).toBe('1 day ago');
  });

  it('returns original string for unparseable input', () => {
    expect(formatRelativeTimeISO('not-a-date')).toBe('not-a-date');
  });
});

// ============================================================
// formatDailyNoteName
// ============================================================

describe('formatDailyNoteName', () => {
  // Use a fixed date so assertions are deterministic.
  const date = new Date('2026-06-18T14:05:09');

  it('renders the default YYYY-MM-DD format', () => {
    expect(formatDailyNoteName('YYYY-MM-DD', date)).toBe('2026-06-18');
  });

  it('renders YYYY/MM/DD with slashes producing folder separators', () => {
    expect(formatDailyNoteName('YYYY/MM/DD', date)).toBe('2026/06/18');
  });

  it('renders YYYY_MM_DD with underscores', () => {
    expect(formatDailyNoteName('YYYY_MM_DD', date)).toBe('2026_06_18');
  });

  it('renders all 5 tokens including HH and mm', () => {
    expect(formatDailyNoteName('YYYY-MM-DD HH:mm', date)).toBe('2026-06-18 14:05');
  });

  it('pads single-digit months and days with leading zeros', () => {
    const single = new Date('2026-01-07T09:03:00');
    expect(formatDailyNoteName('YYYY-MM-DD HH:mm', single)).toBe('2026-01-07 09:03');
  });

  it('passes through unknown characters verbatim', () => {
    expect(formatDailyNoteName('Year YYYY Day DD', date)).toBe('Year 2026 Day 18');
  });

  it('passes through literal dots and colons', () => {
    expect(formatDailyNoteName('YYYY.MM.DD-HH.mm', date)).toBe('2026.06.18-14.05');
  });

  it('handles a format with only literal text (no tokens)', () => {
    expect(formatDailyNoteName('daily-note', date)).toBe('daily-note');
  });

  it('handles empty format string', () => {
    expect(formatDailyNoteName('', date)).toBe('');
  });

  it('uses the current Date when none is provided', () => {
    // Just verify it doesn't throw and returns a non-empty string with the default format.
    const result = formatDailyNoteName('YYYY-MM-DD');
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('does not treat lowercase yyyy/dd as tokens (case-sensitive for year/day)', () => {
    // `mm` IS a token (minutes, lowercase by design). But `yyyy` and `dd`
    // are NOT tokens — only the uppercase YYYY / DD are. So `yyyy-dd`
    // passes through verbatim while `mm` resolves to minutes.
    expect(formatDailyNoteName('yyyy-dd', date)).toBe('yyyy-dd');
  });

  it('handles YYYYMMDD compact format', () => {
    expect(formatDailyNoteName('YYYYMMDD', date)).toBe('20260618');
  });
});

describe('formatShortDate', () => {
  const now = new Date(2026, 11, 23, 9, 0);
  const at = (...d: [number, number, number, number?]): number => new Date(...d).getTime() / 1000;
  it('goes by the calendar day, not by hours', () => {
    expect(formatShortDate(at(2026, 11, 23, 0), now)).toBe('today');
    expect(formatShortDate(at(2026, 11, 22, 23), now)).toBe('yesterday');
    expect(formatShortDate(at(2026, 11, 24), now)).toBe('today');
  });
  it('is a weekday for a week, then a date, with its year when it is another', () => {
    const day = (d: Date, o: Intl.DateTimeFormatOptions): string => d.toLocaleDateString(undefined, o);
    expect(formatShortDate(at(2026, 11, 17), now)).toBe(day(new Date(2026, 11, 17), { weekday: 'short' }));
    expect(formatShortDate(at(2026, 11, 16), now)).toBe(day(new Date(2026, 11, 16), { day: 'numeric', month: 'short' }));
    expect(formatShortDate(at(2025, 11, 30), now)).toBe(day(new Date(2025, 11, 30), { month: 'short', year: 'numeric' }));
  });
  it('is empty without a date', () => expect(formatShortDate(null, now)).toBe(''));
});
