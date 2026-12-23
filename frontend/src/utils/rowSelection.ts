/**
 * Ticking rows in a table. `shown` is the rows' ids in the order on screen.
 */

/** Tick or untick one row, or with `from` (a shift-click) every row between. */
export function tickRows(
  selected: ReadonlySet<string>,
  shown: readonly string[],
  id: string,
  ticked: boolean,
  from: string | null = null,
): Set<string> {
  const end = shown.indexOf(id);
  const start = from === null ? -1 : shown.indexOf(from);
  const ids = start === -1 || end === -1
    ? [id]
    : shown.slice(Math.min(start, end), Math.max(start, end) + 1);
  const next = new Set(selected);
  for (const i of ids) {
    if (ticked) next.add(i);
    else next.delete(i);
  }
  return next;
}

/** The ticked rows that are on screen, in that order: a filter must not leave
 *  hidden rows ticked. */
export function tickedShown(selected: ReadonlySet<string>, shown: readonly string[]): string[] {
  return shown.filter((id) => selected.has(id));
}
