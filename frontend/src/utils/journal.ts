// §75 Journal page helpers: month list and date headings for daily notes
// keyed by `YYYY-MM-DD`.

/** The `YYYY-MM` months that have daily notes, in the notes' order (newest first). */
export function journalMonths(notes: { date: string }[]): string[] {
  const out: string[] = [];
  for (const n of notes) {
    const m = n.date.slice(0, 7);
    if (out[out.length - 1] !== m) out.push(m);
  }
  return [...new Set(out)];
}

function localDate(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** "Thursday, December 18, 2025". */
export function dayHeading(date: string): string {
  return localDate(date).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

/** "December 2025" for `2025-12`. */
export function monthHeading(month: string): string {
  return localDate(`${month}-01`).toLocaleDateString(undefined, { year: 'numeric', month: 'long' });
}

/** `YYYY-MM-DD` of a local date. */
export function dateKey(date: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The month before (-1) or after (1) `YYYY-MM`. */
export function stepMonth(month: string, step: -1 | 1): string {
  const d = localDate(`${month}-01`);
  return dateKey(new Date(d.getFullYear(), d.getMonth() + step, 1)).slice(0, 7);
}

/** The weeks of a month as dates, with null before the first and after the
 *  last day. `firstDay` is the day a week starts on: 0 is Sunday. */
export function monthWeeks(month: string, firstDay: number): (string | null)[][] {
  const first = localDate(`${month}-01`);
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() - firstDay + 7) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= length; d++) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/** The day weeks start on where the reader lives: 0 is Sunday. */
export function firstWeekday(language?: string): number {
  try {
    const locale = new Intl.Locale(language ?? navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 0) % 7;
  } catch {
    return 0;
  }
}

/** Names of the weekdays, starting with `firstDay`. January 2023 began on a Sunday. */
export function weekdayNames(firstDay: number, style: 'long' | 'short'): string[] {
  return Array.from({ length: 7 }, (_, i) =>
    new Date(2023, 0, 1 + ((firstDay + i) % 7)).toLocaleDateString(undefined, { weekday: style }),
  );
}

/** "Wednesday 23". */
export function dayInMonth(date: string): string {
  return `${localDate(date).toLocaleDateString(undefined, { weekday: 'long' })} ${Number(date.slice(8))}`;
}
