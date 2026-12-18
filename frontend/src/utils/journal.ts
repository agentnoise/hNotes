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
