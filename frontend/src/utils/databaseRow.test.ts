import { describe, expect, it } from 'vitest';
import type { ColumnDef, DatabaseRow } from '@app-types/index';
import { cellValue, optionColor, rowTitle, titleColumn } from './databaseRow';

const columns: ColumnDef[] = [
  { id: 'n', name: 'Count', type: 'number' },
  { id: 't', name: 'Name', type: 'text' },
  { id: 'd', name: 'Done', type: 'checkbox' },
];
const row = (fields: Record<string, unknown>): DatabaseRow =>
  ({ id: 'r', fields, created_at: 0, updated_at: 0 }) as unknown as DatabaseRow;

describe('databaseRow', () => {
  it('names a row by its first text column, or its first column', () => {
    expect(rowTitle(row({ n: 3, t: ' Flux ' }), columns)).toBe('Flux');
    expect(titleColumn([columns[0]])?.id).toBe('n');
    expect(titleColumn([])).toBeNull();
    expect(rowTitle(row({}), columns)).toBe('');
  });

  it('gives an empty cell a value of its kind', () => {
    expect(cellValue(row({}), columns[2])).toBe(false);
    expect(cellValue(row({ n: 0 }), columns[0])).toBe(0);
  });

  it('gives options different colors that do not depend on their order', () => {
    const options = ['Waiting', 'Reading', 'Finished'];
    const colors = options.map((o) => optionColor(options, o));
    expect(new Set(colors).size).toBe(3);
    expect([...options].reverse().map((o) => optionColor([...options].reverse(), o)).reverse()).toEqual(colors);
    expect(optionColor(options, 'Gone')).toBe('neutral');
  });
});
