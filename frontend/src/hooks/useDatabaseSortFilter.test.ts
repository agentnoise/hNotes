import { describe, it, expect } from 'vitest';
import {
  buildDisplayRows,
  removeFilter,
  removeFilterOption,
  type ActiveFilter,
  type SortFilterRow,
  type SortFilterSchema,
} from './useDatabaseSortFilter';

const schema: SortFilterSchema = {
  columns: [
    { id: 'col_name', type: 'text' },
    { id: 'col_qty', type: 'number' },
    { id: 'col_done', type: 'checkbox' },
    { id: 'col_status', type: 'select' },
    { id: 'col_tags', type: 'multi_select' },
  ],
};

function row(id: string, fields: Record<string, unknown>): SortFilterRow {
  return { id, fields };
}

const baseData: SortFilterRow[] = [
  row('a', { col_name: 'apple', col_qty: 3, col_done: true, col_status: 'in progress', col_tags: ['red', 'sweet'] }),
  row('b', { col_name: 'banana', col_qty: 7, col_done: false, col_status: 'done', col_tags: ['yellow'] }),
  row('c', { col_name: 'cherry', col_qty: 2, col_done: true, col_status: 'todo', col_tags: ['red', 'tart'] }),
];

describe('buildDisplayRows — pass-through', () => {
  it('returns [] when schema is null', () => {
    expect(buildDisplayRows(null, baseData, null, null, [])).toEqual([]);
  });

  it('returns [] when data is null', () => {
    expect(buildDisplayRows(schema, null, null, null, [])).toEqual([]);
  });

  it('returns a fresh copy of data when no sort/filter applies', () => {
    const out = buildDisplayRows(schema, baseData, null, null, []);
    expect(out).toEqual(baseData);
    expect(out).not.toBe(baseData);
  });
});

describe('buildDisplayRows — filtering', () => {
  it('text "contains" is case-insensitive', () => {
    const f: ActiveFilter = { columnId: 'col_name', columnName: 'Name', operator: 'contains', value: 'AN' };
    const out = buildDisplayRows(schema, baseData, null, null, [f]);
    expect(out.map((r) => r.id)).toEqual(['b']);
  });

  it('number eq/gt/lt operators', () => {
    const eq: ActiveFilter = { columnId: 'col_qty', columnName: 'Qty', operator: 'eq', value: 3 };
    expect(buildDisplayRows(schema, baseData, null, null, [eq]).map((r) => r.id)).toEqual(['a']);

    const gt: ActiveFilter = { columnId: 'col_qty', columnName: 'Qty', operator: 'gt', value: 5 };
    expect(buildDisplayRows(schema, baseData, null, null, [gt]).map((r) => r.id)).toEqual(['b']);

    const lt: ActiveFilter = { columnId: 'col_qty', columnName: 'Qty', operator: 'lt', value: 3 };
    expect(buildDisplayRows(schema, baseData, null, null, [lt]).map((r) => r.id)).toEqual(['c']);
  });

  it('checkbox true keeps only checked', () => {
    const f: ActiveFilter = { columnId: 'col_done', columnName: 'Done', operator: 'checked', value: true };
    expect(buildDisplayRows(schema, baseData, null, null, [f]).map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('checkbox false keeps only unchecked', () => {
    const f: ActiveFilter = { columnId: 'col_done', columnName: 'Done', operator: 'unchecked', value: false };
    expect(buildDisplayRows(schema, baseData, null, null, [f]).map((r) => r.id)).toEqual(['b']);
  });

  it('select with option list keeps only matching rows', () => {
    const f: ActiveFilter = { columnId: 'col_status', columnName: 'Status', operator: 'in', value: ['todo', 'in progress'] };
    expect(buildDisplayRows(schema, baseData, null, null, [f]).map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('select with empty option list is a no-op', () => {
    const f: ActiveFilter = { columnId: 'col_status', columnName: 'Status', operator: 'in', value: [] };
    expect(buildDisplayRows(schema, baseData, null, null, [f]).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('multi_select matches when ANY tag is in the filter list', () => {
    const f: ActiveFilter = { columnId: 'col_tags', columnName: 'Tags', operator: 'in', value: ['red'] };
    expect(buildDisplayRows(schema, baseData, null, null, [f]).map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('filters compose (AND across multiple filters)', () => {
    const fDone: ActiveFilter = { columnId: 'col_done', columnName: 'Done', operator: 'checked', value: true };
    const fLow: ActiveFilter = { columnId: 'col_qty', columnName: 'Qty', operator: 'lt', value: 3 };
    expect(
      buildDisplayRows(schema, baseData, null, null, [fDone, fLow]).map((r) => r.id),
    ).toEqual(['c']);
  });

  it('unknown column is silently ignored', () => {
    const f: ActiveFilter = { columnId: 'missing', columnName: 'Missing', operator: 'contains', value: 'x' };
    expect(buildDisplayRows(schema, baseData, null, null, [f]).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('buildDisplayRows — sorting', () => {
  it('sorts strings asc', () => {
    const out = buildDisplayRows(schema, baseData, 'col_name', 'asc', []);
    expect(out.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('sorts strings desc', () => {
    const out = buildDisplayRows(schema, baseData, 'col_name', 'desc', []);
    expect(out.map((r) => r.id)).toEqual(['c', 'b', 'a']);
  });

  it('sorts numbers numerically (not lexicographically)', () => {
    const out = buildDisplayRows(schema, baseData, 'col_qty', 'asc', []);
    expect(out.map((r) => r.id)).toEqual(['c', 'a', 'b']);
  });

  it('sorts booleans (false < true)', () => {
    const out = buildDisplayRows(schema, baseData, 'col_done', 'asc', []);
    // Two truthy values — order between them is stable (insertion order).
    expect(out.map((r) => r.id)).toEqual(['b', 'a', 'c']);
  });

  it('null sortDirection is a no-op (preserves input order)', () => {
    const out = buildDisplayRows(schema, baseData, 'col_name', null, []);
    expect(out.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('filter + sort compose', () => {
    const f: ActiveFilter = { columnId: 'col_qty', columnName: 'Qty', operator: 'gt', value: 1 };
    const out = buildDisplayRows(schema, baseData, 'col_qty', 'desc', [f]);
    expect(out.map((r) => r.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('removeFilter', () => {
  it('drops the filter for the given column', () => {
    const a: ActiveFilter = { columnId: 'x', columnName: 'X', operator: 'contains', value: '1' };
    const b: ActiveFilter = { columnId: 'y', columnName: 'Y', operator: 'contains', value: '2' };
    expect(removeFilter([a, b], 'x')).toEqual([b]);
  });

  it('is a no-op when the column has no filter', () => {
    const a: ActiveFilter = { columnId: 'x', columnName: 'X', operator: 'contains', value: '1' };
    expect(removeFilter([a], 'y')).toEqual([a]);
  });

  it('returns a new array', () => {
    const input: ActiveFilter[] = [];
    expect(removeFilter(input, 'x')).not.toBe(input);
  });
});

describe('removeFilterOption', () => {
  it('removes one option from an array-valued filter', () => {
    const f: ActiveFilter = { columnId: 'x', columnName: 'X', operator: 'in', value: ['a', 'b', 'c'] };
    expect(removeFilterOption([f], 'x', 'b')).toEqual([{ ...f, value: ['a', 'c'] }]);
  });

  it('drops the whole filter when the last option is removed', () => {
    const f: ActiveFilter = { columnId: 'x', columnName: 'X', operator: 'in', value: ['only'] };
    expect(removeFilterOption([f], 'x', 'only')).toEqual([]);
  });

  it('leaves non-array filters untouched', () => {
    const f: ActiveFilter = { columnId: 'x', columnName: 'X', operator: 'eq', value: 5 };
    expect(removeFilterOption([f], 'x', 'whatever')).toEqual([f]);
  });

  it('only affects the requested column', () => {
    const f1: ActiveFilter = { columnId: 'x', columnName: 'X', operator: 'in', value: ['a', 'b'] };
    const f2: ActiveFilter = { columnId: 'y', columnName: 'Y', operator: 'in', value: ['a', 'b'] };
    expect(removeFilterOption([f1, f2], 'x', 'a')).toEqual([
      { ...f1, value: ['b'] },
      f2,
    ]);
  });
});
