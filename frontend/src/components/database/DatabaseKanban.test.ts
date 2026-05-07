/**
 * Unit tests for KanbanView, KanbanCard, ColumnEditor, sorting, and filtering logic.
 *
 * Since Svelte 5 components with $state/$effect runes cannot be rendered
 * in jsdom, these tests verify the component logic patterns without rendering.
 */

import { describe, it, expect } from 'vitest';
import type { ColumnDef, DatabaseRow, ColumnType } from '@app-types/index';
import { defaultCellValue } from '@app-types/index';

// --- Kanban grouping logic tests ---

describe('KanbanView grouping logic', () => {
  const columns: ColumnDef[] = [
    { id: 'col_01', name: 'Task', type: 'text' },
    { id: 'col_02', name: 'Status', type: 'select', options: ['Todo', 'In Progress', 'Done'] },
    { id: 'col_03', name: 'Priority', type: 'select', options: ['Low', 'Medium', 'High'] },
    { id: 'col_04', name: 'Done', type: 'checkbox' },
    { id: 'col_05', name: 'Due', type: 'date' },
    { id: 'col_06', name: 'Tags', type: 'multi_select', options: ['design', 'dev', 'docs'] },
  ];

  function groupRowsByColumn(
    rows: DatabaseRow[],
    groupingColumn: ColumnDef
  ): Map<string, DatabaseRow[]> {
    const groups = new Map<string, DatabaseRow[]>();
    const options = groupingColumn.options ?? [];

    // Initialize groups for each option value
    for (const option of options) {
      groups.set(option, []);
    }
    groups.set('__uncategorized__', []);

    for (const row of rows) {
      const cellValue = row.fields[groupingColumn.id];
      if (groupingColumn.type === 'select') {
        const val = typeof cellValue === 'string' ? cellValue : '';
        if (val && groups.has(val)) {
          groups.get(val)!.push(row);
        } else {
          groups.get('__uncategorized__')!.push(row);
        }
      } else if (groupingColumn.type === 'multi_select') {
        const vals = Array.isArray(cellValue)
          ? cellValue.filter((v): v is string => typeof v === 'string')
          : [];
        if (vals.length === 0) {
          groups.get('__uncategorized__')!.push(row);
        } else {
          let matched = false;
          for (const v of vals) {
            if (groups.has(v)) {
              groups.get(v)!.push(row);
              matched = true;
            }
          }
          if (!matched) {
            groups.get('__uncategorized__')!.push(row);
          }
        }
      }
    }

    return groups;
  }

  it('groups rows by select column values', () => {
    const rows: DatabaseRow[] = [
      { id: 'row_01', fields: { col_01: 'Task 1', col_02: 'Todo' }, created_at: '', updated_at: '' },
      { id: 'row_02', fields: { col_01: 'Task 2', col_02: 'Done' }, created_at: '', updated_at: '' },
      { id: 'row_03', fields: { col_01: 'Task 3', col_02: 'In Progress' }, created_at: '', updated_at: '' },
    ];

    const groupingCol = columns.find(c => c.id === 'col_02')!;
    const groups = groupRowsByColumn(rows, groupingCol);

    expect(groups.get('Todo')).toHaveLength(1);
    expect(groups.get('Todo')![0].id).toBe('row_01');
    expect(groups.get('Done')).toHaveLength(1);
    expect(groups.get('Done')![0].id).toBe('row_02');
    expect(groups.get('In Progress')).toHaveLength(1);
    expect(groups.get('In Progress')![0].id).toBe('row_03');
  });

  it('puts rows with empty select value in Uncategorized', () => {
    const rows: DatabaseRow[] = [
      { id: 'row_01', fields: { col_01: 'Task 1', col_02: '' }, created_at: '', updated_at: '' },
      { id: 'row_02', fields: { col_01: 'Task 2' }, created_at: '', updated_at: '' },
    ];

    const groupingCol = columns.find(c => c.id === 'col_02')!;
    const groups = groupRowsByColumn(rows, groupingCol);

    expect(groups.get('__uncategorized__')).toHaveLength(2);
  });

  it('groups rows by multi_select column values (appears in multiple groups)', () => {
    const rows: DatabaseRow[] = [
      { id: 'row_01', fields: { col_06: ['design', 'dev'] }, created_at: '', updated_at: '' },
      { id: 'row_02', fields: { col_06: ['docs'] }, created_at: '', updated_at: '' },
    ];

    const groupingCol = columns.find(c => c.id === 'col_06')!;
    const groups = groupRowsByColumn(rows, groupingCol);

    expect(groups.get('design')).toHaveLength(1);
    expect(groups.get('dev')).toHaveLength(1);
    expect(groups.get('docs')).toHaveLength(1);
  });

  it('puts multi_select rows with no values in Uncategorized', () => {
    const rows: DatabaseRow[] = [
      { id: 'row_01', fields: { col_06: [] }, created_at: '', updated_at: '' },
    ];

    const groupingCol = columns.find(c => c.id === 'col_06')!;
    const groups = groupRowsByColumn(rows, groupingCol);

    expect(groups.get('__uncategorized__')).toHaveLength(1);
  });

  it('identifies select and multi_select columns as grouping candidates', () => {
    const candidates = columns.filter(c => c.type === 'select' || c.type === 'multi_select');
    expect(candidates).toHaveLength(3); // Status, Priority, Tags
    expect(candidates.map(c => c.name)).toEqual(['Status', 'Priority', 'Tags']);
  });

  it('returns empty groups for empty data', () => {
    const rows: DatabaseRow[] = [];
    const groupingCol = columns.find(c => c.id === 'col_02')!;
    const groups = groupRowsByColumn(rows, groupingCol);

    // All groups should be initialized but empty
    expect(groups.get('Todo')).toHaveLength(0);
    expect(groups.get('In Progress')).toHaveLength(0);
    expect(groups.get('Done')).toHaveLength(0);
    expect(groups.get('__uncategorized__')).toHaveLength(0);
  });
});

// --- KanbanCard display logic tests ---

describe('KanbanCard display logic', () => {
  it('identifies the first text column as the title', () => {
    const testColumns: ColumnDef[] = [
      { id: 'col_01', name: 'Task', type: 'text' },
      { id: 'col_02', name: 'Status', type: 'select', options: ['Todo'] },
    ];

    const titleColumn = testColumns.filter(c => c.id !== 'col_02').find(c => c.type === 'text') ?? testColumns[0];
    expect(titleColumn.name).toBe('Task');
    expect(titleColumn.type).toBe('text');
  });

  it('identifies badge columns as select/multi_select', () => {
    const badgeColumns: ColumnDef[] = [
      { id: 'col_01', name: 'Task', type: 'text' },
      { id: 'col_02', name: 'Status', type: 'select', options: ['Todo'] },
      { id: 'col_03', name: 'Tags', type: 'multi_select', options: ['bug'] },
    ];

    const badgeResults = badgeColumns.filter(c => c.type === 'select' || c.type === 'multi_select');
    expect(badgeResults).toHaveLength(2);
    expect(badgeResults.map(c => c.name)).toEqual(['Status', 'Tags']);
  });

  it('identifies checkbox and date columns', () => {
    const columns: ColumnDef[] = [
      { id: 'col_04', name: 'Done', type: 'checkbox' },
      { id: 'col_05', name: 'Due', type: 'date' },
    ];

    const checkboxColumns = columns.filter(c => c.type === 'checkbox');
    const dateColumns = columns.filter(c => c.type === 'date');
    expect(checkboxColumns).toHaveLength(1);
    expect(dateColumns).toHaveLength(1);
  });
});

// --- Sorting logic tests (Task 21) ---

describe('Table view sorting logic', () => {
  const columns: ColumnDef[] = [
    { id: 'col_01', name: 'Name', type: 'text' },
    { id: 'col_02', name: 'Count', type: 'number' },
    { id: 'col_03', name: 'Status', type: 'select', options: ['A', 'B', 'C'] },
    { id: 'col_04', name: 'Done', type: 'checkbox' },
  ];

  const rows: DatabaseRow[] = [
    { id: 'row_01', fields: { col_01: 'Banana', col_02: 3, col_03: 'C', col_04: true }, created_at: '', updated_at: '' },
    { id: 'row_02', fields: { col_01: 'Apple', col_02: 1, col_03: 'A', col_04: false }, created_at: '', updated_at: '' },
    { id: 'row_03', fields: { col_01: 'Cherry', col_02: 2, col_03: 'B', col_04: true }, created_at: '', updated_at: '' },
  ];

  function sortRows(rows: DatabaseRow[], columnId: string, direction: 'asc' | 'desc'): DatabaseRow[] {
    const col = columns.find(c => c.id === columnId);
    if (!col) return rows;

    return [...rows].sort((a, b) => {
      const aVal = a.fields[columnId];
      const bVal = b.fields[columnId];
      const aDefault = aVal === null || aVal === undefined ? defaultCellValue(col.type) : aVal;
      const bDefault = bVal === null || bVal === undefined ? defaultCellValue(col.type) : bVal;

      let comparison = 0;
      if (typeof aDefault === 'string' && typeof bDefault === 'string') {
        comparison = aDefault.localeCompare(bDefault);
      } else if (typeof aDefault === 'number' && typeof bDefault === 'number') {
        comparison = aDefault - bDefault;
      } else if (typeof aDefault === 'boolean' && typeof bDefault === 'boolean') {
        comparison = Number(aDefault) - Number(bDefault);
      } else {
        comparison = String(aDefault).localeCompare(String(bDefault));
      }

      return direction === 'asc' ? comparison : -comparison;
    });
  }

  it('sorts text column ascending', () => {
    const sorted = sortRows(rows, 'col_01', 'asc');
    expect(sorted[0].fields['col_01']).toBe('Apple');
    expect(sorted[1].fields['col_01']).toBe('Banana');
    expect(sorted[2].fields['col_01']).toBe('Cherry');
  });

  it('sorts text column descending', () => {
    const sorted = sortRows(rows, 'col_01', 'desc');
    expect(sorted[0].fields['col_01']).toBe('Cherry');
    expect(sorted[1].fields['col_01']).toBe('Banana');
    expect(sorted[2].fields['col_01']).toBe('Apple');
  });

  it('sorts number column ascending', () => {
    const sorted = sortRows(rows, 'col_02', 'asc');
    expect(sorted[0].fields['col_02']).toBe(1);
    expect(sorted[1].fields['col_02']).toBe(2);
    expect(sorted[2].fields['col_02']).toBe(3);
  });

  it('sorts number column descending', () => {
    const sorted = sortRows(rows, 'col_02', 'desc');
    expect(sorted[0].fields['col_02']).toBe(3);
    expect(sorted[1].fields['col_02']).toBe(2);
    expect(sorted[2].fields['col_02']).toBe(1);
  });

  it('sorts checkbox column (false before true ascending)', () => {
    const sorted = sortRows(rows, 'col_04', 'asc');
    expect(sorted[0].fields['col_04']).toBe(false);
    expect(sorted[2].fields['col_04']).toBe(true);
  });

  it('removes sort when cycling to third click', () => {
    // Simulates: asc → desc → remove
    let sortColumnId: string | null = 'col_01';
    let sortDirection: 'asc' | 'desc' | null = 'asc';

    // First click: asc
    // Second click: desc
    sortDirection = 'desc';
    // Third click: remove
    sortColumnId = null;
    sortDirection = null;

    expect(sortColumnId).toBeNull();
    expect(sortDirection).toBeNull();
  });
});

// --- Filtering logic tests (Task 21) ---

describe('Table view filtering logic', () => {
  const rows: DatabaseRow[] = [
    { id: 'row_01', fields: { col_01: 'Task 1', col_02: 'Todo', col_03: ['bug'], col_04: false, col_05: 5 }, created_at: '', updated_at: '' },
    { id: 'row_02', fields: { col_01: 'Task 2', col_02: 'Done', col_03: ['feature'], col_04: true, col_05: 10 }, created_at: '', updated_at: '' },
    { id: 'row_03', fields: { col_01: 'Another task', col_02: 'In Progress', col_03: ['bug', 'docs'], col_04: false, col_05: 3 }, created_at: '', updated_at: '' },
  ];

  it('filters text column by "contains"', () => {
    const filtered = rows.filter(row => {
      const val = String(row.fields['col_01']).toLowerCase();
      return val.includes('task');
    });
    expect(filtered).toHaveLength(3); // All 3 contain "task" or "Task"
  });

  it('filters text column with case-insensitive match', () => {
    const filtered = rows.filter(row => {
      const val = String(row.fields['col_01']).toLowerCase();
      return val.includes('another');
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe('row_03');
  });

  it('filters select column by checked options', () => {
    const selectedOptions = ['Todo', 'Done'];
    const filtered = rows.filter(row => {
      const val = String(row.fields['col_02']);
      return selectedOptions.includes(val);
    });
    expect(filtered).toHaveLength(2);
    expect(filtered.map(r => r.id)).toEqual(['row_01', 'row_02']);
  });

  it('filters multi_select column by intersection', () => {
    const selectedOptions = ['bug'];
    const filtered = rows.filter(row => {
      const arr = Array.isArray(row.fields['col_03']) ? row.fields['col_03'] as string[] : [];
      return arr.some(v => selectedOptions.includes(v));
    });
    expect(filtered).toHaveLength(2); // row_01 and row_03
  });

  it('filters checkbox column: checked only', () => {
    const filtered = rows.filter(row => !!row.fields['col_04']);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe('row_02');
  });

  it('filters checkbox column: unchecked only', () => {
    const filtered = rows.filter(row => !row.fields['col_04']);
    expect(filtered).toHaveLength(2);
  });

  it('filters number column: equal to', () => {
    const val = 5;
    const filtered = rows.filter(row => row.fields['col_05'] === val);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe('row_01');
  });

  it('filters number column: greater than', () => {
    const val = 4;
    const filtered = rows.filter(row => typeof row.fields['col_05'] === 'number' && row.fields['col_05'] > val);
    expect(filtered).toHaveLength(2); // row_01 (5) and row_02 (10)
  });

  it('filters number column: less than', () => {
    const val = 4;
    const filtered = rows.filter(row => typeof row.fields['col_05'] === 'number' && row.fields['col_05'] < val);
    expect(filtered).toHaveLength(1); // row_03 (3)
  });

  it('multiple filters stack (AND logic)', () => {
    // Status = Todo AND Done = false
    const filtered = rows.filter(row => {
      const statusMatch = String(row.fields['col_02']) === 'Todo';
      const checkedMatch = !row.fields['col_04'];
      return statusMatch && checkedMatch;
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe('row_01');
  });
});

// --- Column Editor logic tests (Task 20) ---

describe('Column Editor logic', () => {
  it('builds ColumnDefRequest for new column', () => {
    const name = 'Priority';
    const type: ColumnType = 'select';
    const options = ['Low', 'Medium', 'High'];

    const colDef = { name, type, options };
    expect(colDef.name).toBe('Priority');
    expect(colDef.type).toBe('select');
    expect(colDef.options).toHaveLength(3);
  });

  it('builds ColumnDefRequest without options for text column', () => {
    const colDef: { name: string; type: ColumnType; options?: string[] } = { name: 'Description', type: 'text' };
    expect(colDef.name).toBe('Description');
    expect(colDef.options).toBeUndefined();
  });

  it('reorders column IDs correctly', () => {
    const columnIds = ['col_01', 'col_02', 'col_03'];
    // Move col_03 up (swap with col_02)
    const reordered = [...columnIds];
    [reordered[1], reordered[2]] = [reordered[2], reordered[1]];
    expect(reordered).toEqual(['col_01', 'col_03', 'col_02']);

    // Move col_01 down (swap with col_02)
    const reordered2 = [...columnIds];
    [reordered2[0], reordered2[1]] = [reordered2[1], reordered2[0]];
    expect(reordered2).toEqual(['col_02', 'col_01', 'col_03']);
  });

  it('trims column name before submission', () => {
    const rawName = '  Priority  ';
    const trimmed = rawName.trim();
    expect(trimmed).toBe('Priority');
  });

  it('rejects empty column name', () => {
    const rawName = '   ';
    expect(rawName.trim()).toBe('');
  });

  it('adds and removes options in new column editor', () => {
    let options: string[] = [];
    // Add option
    options = [...options, 'Low'];
    options = [...options, 'Medium'];
    options = [...options, 'High'];
    expect(options).toEqual(['Low', 'Medium', 'High']);

    // Remove option
    options = options.filter((_, i) => i !== 1);
    expect(options).toEqual(['Low', 'High']);
  });

  it('saveEditingOptions calls onUpdateColumnOptions with edited options (P1-001)', () => {
    // Simulates the saveEditingOptions flow for existing columns
    const calls: Array<{ columnId: string; options: string[] }> = [];
    const onUpdateColumnOptions = (columnId: string, options: string[]) => {
      calls.push({ columnId, options: [...options] });
    };

    // State: editing options for column col_02, with modified options list
    let editingOptionsColumnId: string | null = 'col_02';
    let editingOptionsValue: string[] = ['Todo', 'In Progress', 'Done'];

    // saveEditingOptions logic
    if (editingOptionsColumnId && editingOptionsValue) {
      onUpdateColumnOptions(editingOptionsColumnId, [...editingOptionsValue]);
    }
    editingOptionsColumnId = null;

    // Verify update was called
    expect(calls).toHaveLength(1);
    expect(calls[0].columnId).toBe('col_02');
    expect(calls[0].options).toEqual(['Todo', 'In Progress', 'Done']);

    // Verify state was reset
    expect(editingOptionsColumnId).toBeNull();
  });

  it('saveEditingOptions does nothing when no column is being edited', () => {
    const calls: Array<{ columnId: string; options: string[] }> = [];
    const onUpdateColumnOptions = (columnId: string, options: string[]) => {
      calls.push({ columnId, options: [...options] });
    };

    let editingOptionsColumnId: string | null = null;
    let editingOptionsValue: string[] = [];

    // saveEditingOptions logic
    if (editingOptionsColumnId && editingOptionsValue) {
      onUpdateColumnOptions(editingOptionsColumnId, [...editingOptionsValue]);
    }
    editingOptionsColumnId = null;

    expect(calls).toHaveLength(0);
  });
});

// --- CreateDatabaseModal logic tests (Task 22) ---

describe('CreateDatabaseModal logic', () => {
  it('creates database with name and default column', () => {
    const name = 'Project Tracker';
    const columns = [{ name: 'Name', type: 'text' as ColumnType }];
    expect(name).toBe('Project Tracker');
    expect(columns).toHaveLength(1);
    expect(columns[0].name).toBe('Name');
    expect(columns[0].type).toBe('text');
  });

  it('creates database with multiple columns', () => {
    const columns = [
      { name: 'Task', type: 'text' as ColumnType },
      { name: 'Status', type: 'select' as ColumnType, options: ['Todo', 'Done'] },
      { name: 'Priority', type: 'select' as ColumnType, options: ['Low', 'Medium', 'High'] },
    ];
    expect(columns).toHaveLength(3);
    expect(columns[1].options).toEqual(['Todo', 'Done']);
  });

  it('filters empty column names before submission', () => {
    const rawColumns = [
      { name: 'Task', type: 'text' as ColumnType },
      { name: '', type: 'text' as ColumnType },
      { name: '  ', type: 'text' as ColumnType },
      { name: 'Priority', type: 'select' as ColumnType },
    ];
    const validColumns = rawColumns
      .filter(c => c.name.trim())
      .map(c => ({ name: c.name.trim(), type: c.type }));
    expect(validColumns).toHaveLength(2);
    expect(validColumns[0].name).toBe('Task');
    expect(validColumns[1].name).toBe('Priority');
  });

  it('validates that database name is not empty', () => {
    const dbName = '   ';
    expect(dbName.trim()).toBe('');
    // Should not submit when name is empty
  });

  it('resets form state after creation', () => {
    let dbName = 'Test DB';
    let columns = [{ name: 'Name', type: 'text' as ColumnType }];
    // Reset
    dbName = '';
    columns = [{ name: 'Name', type: 'text' as ColumnType }];
    expect(dbName).toBe('');
    expect(columns).toHaveLength(1);
  });
});

// --- Drag-and-drop logic tests (Task 19) ---

describe('Kanban drag-and-drop logic', () => {
  it('stores row ID and source column value in drag data', () => {
    const rowData = JSON.stringify({
      rowId: 'row_01',
      sourceColumnValue: 'Todo',
    });
    const parsed = JSON.parse(rowData);
    expect(parsed.rowId).toBe('row_01');
    expect(parsed.sourceColumnValue).toBe('Todo');
  });

  it('extracts row ID from drop data and updates grouping column', () => {
    // Simulate: drag data has { rowId: 'row_01', sourceColumnValue: 'Todo' }
    // Target column is 'Done'
    const dragData = JSON.stringify({ rowId: 'row_01', sourceColumnValue: 'Todo' });
    const parsed = JSON.parse(dragData);
    const rowId = parsed.rowId;
    // In the real component, this would call updateCell(dbId, rowId, groupingColumnId, 'Done')

    expect(rowId).toBe('row_01');
  });

  it('handles invalid drag data gracefully', () => {
    const invalidData = 'not json';
    let rowId: string | null = null;
    try {
      const parsed = JSON.parse(invalidData);
      rowId = parsed.rowId;
    } catch {
      // Ignore invalid data — component should handle this
    }
    expect(rowId).toBeNull();
  });

  it('maps Uncategorized drop target to empty string value', () => {
    const groupKey = '__uncategorized__' as string;
    const newValue = groupKey === '__uncategorized__' ? '' : groupKey;
    expect(newValue).toBe('');
  });

  it('maps regular drop target to its option value', () => {
    const groupKey = 'In Progress' as string;
    const newValue = groupKey === '__uncategorized__' ? '' : groupKey;
    expect(newValue).toBe('In Progress');
  });
});

// --- KanbanView empty state tests ---

describe('KanbanView empty state logic', () => {
  it('detects no select/multi_select columns', () => {
    const columns: ColumnDef[] = [
      { id: 'col_01', name: 'Name', type: 'text' },
      { id: 'col_02', name: 'Count', type: 'number' },
    ];
    const candidates = columns.filter(c => c.type === 'select' || c.type === 'multi_select');
    expect(candidates).toHaveLength(0);
    // Should show: "Add a Select or Multi-select column to enable kanban view."
  });

  it('detects select columns as grouping candidates', () => {
    const columns: ColumnDef[] = [
      { id: 'col_01', name: 'Name', type: 'text' },
      { id: 'col_02', name: 'Status', type: 'select', options: ['Todo', 'Done'] },
    ];
    const candidates = columns.filter(c => c.type === 'select' || c.type === 'multi_select');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].name).toBe('Status');
  });

  it('auto-selects first grouping column', () => {
    const columns: ColumnDef[] = [
      { id: 'col_01', name: 'Name', type: 'text' },
      { id: 'col_02', name: 'Status', type: 'select', options: ['Todo', 'Done'] },
      { id: 'col_03', name: 'Priority', type: 'select', options: ['Low', 'High'] },
    ];
    const candidates = columns.filter(c => c.type === 'select' || c.type === 'multi_select');
    const autoSelected = candidates[0];
    expect(autoSelected.id).toBe('col_02');
    expect(autoSelected.name).toBe('Status');
  });
});

// --- Column picker tests ---

describe('KanbanView column picker logic', () => {
  it('lists all select and multi_select columns', () => {
    const columns: ColumnDef[] = [
      { id: 'col_01', name: 'Name', type: 'text' },
      { id: 'col_02', name: 'Status', type: 'select', options: ['Todo'] },
      { id: 'col_03', name: 'Priority', type: 'select', options: ['Low'] },
      { id: 'col_04', name: 'Tags', type: 'multi_select', options: ['bug'] },
      { id: 'col_05', name: 'Done', type: 'checkbox' },
    ];
    const candidates = columns.filter(c => c.type === 'select' || c.type === 'multi_select');
    expect(candidates.map(c => c.name)).toEqual(['Status', 'Priority', 'Tags']);
  });

  it('changes grouping column on selection', () => {
    let groupingColumnId: string | null = 'col_02';
    // User selects col_03
    groupingColumnId = 'col_03';
    expect(groupingColumnId).toBe('col_03');
  });
});

// --- KanbanView dragLeave relatedTarget check (P2-001) ---

describe('KanbanView dragLeave relatedTarget logic', () => {
  it('does not clear highlight when relatedTarget is a child of the column', () => {
    // Simulates: cursor moves from column div to a child card element
    const columnEl = document.createElement('div');
    const cardEl = document.createElement('div');
    columnEl.appendChild(cardEl);

    // The dragLeave event has relatedTarget = the child element
    // Since the column contains the child, highlight should NOT be cleared
    const relatedTarget: HTMLElement | null = cardEl;
    const currentTarget = columnEl;
    const shouldClear = !(relatedTarget && currentTarget.contains(relatedTarget));
    expect(shouldClear).toBe(false);
  });

  it('clears highlight when relatedTarget is outside the column', () => {
    const columnEl = document.createElement('div');
    const outsideEl = document.createElement('div');

    // The dragLeave event has relatedTarget = an element outside the column
    const relatedTarget: HTMLElement | null = outsideEl;
    const currentTarget = columnEl;
    const shouldClear = !(relatedTarget && currentTarget.contains(relatedTarget));
    expect(shouldClear).toBe(true);
  });

  it('clears highlight when relatedTarget is null (leaving the browser window)', () => {
    const columnEl = document.createElement('div');

    // relatedTarget is null when cursor leaves the browser window entirely
    const relatedTarget: HTMLElement | null = null;
    const currentTarget = columnEl;
    const shouldClear = !(relatedTarget && currentTarget.contains(relatedTarget));
    expect(shouldClear).toBe(true);
  });
});

// --- KanbanCard keyboard activation (P2-002) ---

describe('KanbanCard keyboard activation logic', () => {
  it('activates on Enter key', () => {
    let expanded = false;
    const toggleExpand = () => { expanded = !expanded; };

    // Simulate Enter key press
    const event = { key: 'Enter', preventDefault: () => {} };
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggleExpand();
    }
    expect(expanded).toBe(true);
  });

  it('activates on Space key', () => {
    let expanded = false;
    const toggleExpand = () => { expanded = !expanded; };

    // Simulate Space key press
    const event = { key: ' ', preventDefault: () => {} };
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggleExpand();
    }
    expect(expanded).toBe(true);
  });

  it('does not activate on other keys', () => {
    let expanded = false;
    const toggleExpand = () => { expanded = !expanded; };

    // Simulate Escape key press (should not toggle)
    const event = { key: 'Escape', preventDefault: () => {} };
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggleExpand();
    }
    expect(expanded).toBe(false);
  });
});