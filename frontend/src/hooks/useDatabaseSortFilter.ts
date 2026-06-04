/**
 * Database table sort + filter pipeline.
 *
 * Extracted from `DatabaseViewer.svelte` so the per-type filter logic
 * and the comparator chain can be unit-tested without mounting Svelte.
 * The hook is stateless — it exports a pure `buildDisplayRows` that
 * accepts schema + data + sort state + filter state and returns the
 * rows to render. Filter state lives in the calling component as
 * Svelte 5 `$state(...)` arrays; this module owns the per-type
 * predicates and the comparator.
 */

import type { ColumnType } from '@app-types/index';
import { defaultCellValue } from '@app-types/index';

export type SortDirection = 'asc' | 'desc' | null;

export type FilterValue = string | string[] | boolean | number | null;

export interface ActiveFilter {
  columnId: string;
  columnName: string;
  /** "contains" / "in" / "checked" / "unchecked" / "eq" / "gt" / "lt" */
  operator: string;
  value: FilterValue;
}

export interface SortFilterColumn {
  id: string;
  type: ColumnType;
}

export interface SortFilterSchema {
  columns: readonly SortFilterColumn[];
}

export interface SortFilterRow {
  id: string;
  fields: Record<string, unknown>;
}

/**
 * Apply the filter chain in order, then the sort. Returns a new array;
 * never mutates the input.
 */
export function buildDisplayRows(
  schema: SortFilterSchema | null,
  data: readonly SortFilterRow[] | null,
  sortColumnId: string | null,
  sortDirection: SortDirection,
  filters: readonly ActiveFilter[],
): SortFilterRow[] {
  if (!schema || !data) return [];

  let rows: SortFilterRow[] = [...data];

  for (const filter of filters) {
    const col = schema.columns.find((c) => c.id === filter.columnId);
    if (!col) continue;
    rows = rows.filter((row) => matchesFilter(row, col, filter));
  }

  if (sortColumnId && sortDirection) {
    const col = schema.columns.find((c) => c.id === sortColumnId);
    if (col) {
      rows.sort((a, b) => compareCells(a, b, col, sortDirection));
    }
  }

  return rows;
}

function matchesFilter(
  row: SortFilterRow,
  col: SortFilterColumn,
  filter: ActiveFilter,
): boolean {
  const raw = row.fields[col.id];
  const val =
    raw === null || raw === undefined ? defaultCellValue(col.type) : raw;

  switch (col.type) {
    case 'text':
    case 'url':
    case 'note_link': {
      const str = String(val).toLowerCase();
      const filterStr = String(filter.value).toLowerCase();
      return str.includes(filterStr);
    }
    case 'select': {
      const filterArr = filter.value as string[] | null;
      if (!filterArr || filterArr.length === 0) return true;
      return filterArr.includes(String(val));
    }
    case 'multi_select': {
      const filterArr = filter.value as string[] | null;
      if (!filterArr || filterArr.length === 0) return true;
      const arr = Array.isArray(val) ? (val as string[]) : [];
      return arr.some((v) => filterArr.includes(v));
    }
    case 'checkbox': {
      if (filter.value === true) return !!val;
      if (filter.value === false) return !val;
      return true;
    }
    case 'number': {
      const num = typeof val === 'number' ? val : NaN;
      const filterNum = typeof filter.value === 'number' ? filter.value : NaN;
      if (isNaN(num) || isNaN(filterNum)) return true;
      if (filter.operator === 'eq') return num === filterNum;
      if (filter.operator === 'gt') return num > filterNum;
      if (filter.operator === 'lt') return num < filterNum;
      return true;
    }
    case 'date': {
      const str = String(val).toLowerCase();
      const filterStr = String(filter.value).toLowerCase();
      return str.includes(filterStr);
    }
    default:
      return true;
  }
}

function compareCells(
  a: SortFilterRow,
  b: SortFilterRow,
  col: SortFilterColumn,
  direction: SortDirection,
): number {
  const aRaw = a.fields[col.id];
  const bRaw = b.fields[col.id];
  const aVal =
    aRaw === null || aRaw === undefined ? defaultCellValue(col.type) : aRaw;
  const bVal =
    bRaw === null || bRaw === undefined ? defaultCellValue(col.type) : bRaw;

  let comparison = 0;
  if (typeof aVal === 'string' && typeof bVal === 'string') {
    comparison = aVal.localeCompare(bVal);
  } else if (typeof aVal === 'number' && typeof bVal === 'number') {
    comparison = aVal - bVal;
  } else if (typeof aVal === 'boolean' && typeof bVal === 'boolean') {
    comparison = Number(aVal) - Number(bVal);
  } else {
    comparison = String(aVal).localeCompare(String(bVal));
  }

  return direction === 'asc' ? comparison : -comparison;
}

/**
 * Drop a filter for the given column entirely. Returns a new array.
 */
export function removeFilter(
  filters: readonly ActiveFilter[],
  columnId: string,
): ActiveFilter[] {
  return filters.filter((f) => f.columnId !== columnId);
}

/**
 * Remove one option from a select / multi-select filter's value array.
 * If removing the last option leaves the filter empty, the filter
 * itself is dropped. Returns a new array.
 */
export function removeFilterOption(
  filters: readonly ActiveFilter[],
  columnId: string,
  option: string,
): ActiveFilter[] {
  const out: ActiveFilter[] = [];
  for (const f of filters) {
    if (f.columnId === columnId && Array.isArray(f.value)) {
      const newVal = (f.value as string[]).filter((v) => v !== option);
      if (newVal.length === 0) continue; // drop the whole filter
      out.push({ ...f, value: newVal });
    } else {
      out.push(f);
    }
  }
  return out;
}
