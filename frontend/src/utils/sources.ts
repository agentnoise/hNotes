/** §77 Sources — pure helpers for Today's "Currently reading". */
import type { Source } from '@api/sources';

/** Sources being read, most recently started first. */
export function readingNow(sources: Source[]): Source[] {
  return sources
    .filter((s) => s.status.toLowerCase() === 'reading')
    .sort((a, b) => (b.started || '').localeCompare(a.started || '') || a.title.localeCompare(b.title));
}

/** How many are waiting to be read. */
export function toReadCount(sources: Source[]): number {
  return sources.filter((s) => s.status.toLowerCase() === 'to read').length;
}

/** "Graeber · since Dec 2" (author and start date, when known). */
export function sourceMeta(s: Source, locale?: string): string {
  const parts: string[] = [];
  if (s.author) parts.push(s.author);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.started);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    parts.push(`since ${d.toLocaleDateString(locale, { month: 'short', day: 'numeric' })}`);
  }
  return parts.join(' · ');
}
