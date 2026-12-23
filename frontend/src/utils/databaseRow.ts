/** How a database row is shown away from its table: its name, and the steady
 *  color of each option. */
import { defaultCellValue, type ColumnDef, type DatabaseRow } from '@app-types/index';
import { ICON_COLORS, type IconColor } from '@constants/iconGlyphs';
import { assignSlots } from '@utils/notebookPages';

/** The column that names a row: the first text column, or else the first. */
export function titleColumn(columns: ColumnDef[]): ColumnDef | null {
  return columns.find((c) => c.type === 'text') ?? columns[0] ?? null;
}

/** A row's name; '' while it has none. */
export function rowTitle(row: Pick<DatabaseRow, 'fields'>, columns: ColumnDef[]): string {
  const column = titleColumn(columns);
  return column ? String(row.fields[column.id] ?? '').trim() : '';
}

/** A cell's value, or an empty one of the right kind. */
export function cellValue(row: Pick<DatabaseRow, 'fields'>, column: ColumnDef): unknown {
  return row.fields[column.id] ?? defaultCellValue(column.type);
}

/** The color of an option: picked by its name, so it stays the same when
 *  options are added or moved. Neutral for a value that is no longer one. */
export function optionColor(options: string[], value: string): IconColor {
  const slot = assignSlots(options, ICON_COLORS.length).get(value);
  return slot === undefined ? 'neutral' : ICON_COLORS[slot];
}
