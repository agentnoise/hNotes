import { describe, expect, it } from 'vitest';
import type { Source } from '@api/sources';
import { readingNow, sourceMeta, toReadCount } from './sources';

const s = (title: string, status: string, started = '', author = ''): Source => ({
  row_id: title,
  title,
  note: '',
  type: '',
  author,
  status,
  started,
  finished: '',
  link: '',
  rating: null,
});

describe('sources', () => {
  const all = [s('A', 'Reading', '2026-12-01'), s('B', 'To read'), s('C', 'reading', '2026-12-10'), s('D', 'Read'), s('E', 'Reading')];
  it('lists what is being read, newest start first', () => {
    expect(readingNow(all).map((x) => x.title)).toEqual(['C', 'A', 'E']);
    expect(toReadCount(all)).toBe(1);
  });
  it('describes a source', () => {
    expect(sourceMeta(s('X', 'Reading', '2026-12-02', 'Graeber'), 'en-US')).toBe('Graeber · since Dec 2');
    expect(sourceMeta(s('X', 'Reading'))).toBe('');
  });
});
