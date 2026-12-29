import type { ColumnDef } from '@app-types/index';

const DONE_OPTIONS = ['done', 'complete', 'completed', 'finished', 'cancelled', 'canceled', "won't do"];

/**
 * Whether a database's rows count as tasks by its columns: a select column
 * named Status, else the first one, has a done option. The server decides;
 * keep this in step with `detect` in src/databases/task_rows.rs.
 */
export function looksLikeTasks(columns: ColumnDef[]): boolean {
  const selects = columns.filter((c) => c.type === 'select');
  const status = selects.find((c) => c.name.trim().toLowerCase() === 'status') ?? selects[0];
  return (status?.options ?? []).some((o) => DONE_OPTIONS.includes(o.trim().toLowerCase()));
}
