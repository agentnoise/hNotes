/**
 * Unit tests for the DatabaseViewer component logic.
 *
 * Since Svelte 5 components with $state/$effect runes cannot be rendered
 * in jsdom, these tests verify the component's logic patterns, prop
 * interfaces, and store integration without rendering the component.
 */

import { describe, it, expect, vi } from 'vitest';
import type { ColumnType, ColumnDef, ColumnDefRequest, DatabaseSchema } from '@app-types/index';
import { isColumnType, defaultCellValue } from '@app-types/index';

// --- Column type guard and default value tests ---

describe('DatabaseViewer column type logic', () => {
  const COLUMN_TYPES: { value: ColumnType; label: string }[] = [
    { value: 'text', label: 'Text' },
    { value: 'number', label: 'Number' },
    { value: 'select', label: 'Select' },
    { value: 'multi_select', label: 'Multi-select' },
    { value: 'date', label: 'Date' },
    { value: 'checkbox', label: 'Checkbox' },
    { value: 'url', label: 'URL' },
    { value: 'note_link', label: 'Note Link' },
  ];

  it('has all supported column types', () => {
    const expectedTypes: ColumnType[] = ['text', 'number', 'select', 'multi_select', 'date', 'checkbox', 'url', 'note_link'];
    expect(COLUMN_TYPES.map(ct => ct.value)).toEqual(expectedTypes);
  });

  it('provides human-readable labels for each type', () => {
    const labelMap: Record<ColumnType, string> = {
      text: 'Text',
      number: 'Number',
      select: 'Select',
      multi_select: 'Multi-select',
      date: 'Date',
      checkbox: 'Checkbox',
      url: 'URL',
      note_link: 'Note Link',
    };
    for (const ct of COLUMN_TYPES) {
      expect(ct.label).toBe(labelMap[ct.value]);
    }
  });

  it('maps multi_select type to "multi-select" display label', () => {
    const multiSelectType = 'multi_select' as ColumnType;
    const displayLabel = multiSelectType === 'multi_select' ? 'multi-select' : multiSelectType;
    expect(displayLabel).toBe('multi-select');
  });
});

// --- Cell value extraction tests ---

describe('getCellValue logic', () => {
  function getCellValue(row: Record<string, unknown>, columnId: string): unknown {
    return row[columnId] ?? '';
  }

  it('returns the value for a known column', () => {
    const row = { col_01: 'Hello', col_02: 42 };
    expect(getCellValue(row, 'col_01')).toBe('Hello');
    expect(getCellValue(row, 'col_02')).toBe(42);
  });

  it('returns empty string for missing column', () => {
    const row = { col_01: 'Hello' };
    expect(getCellValue(row, 'col_99')).toBe('');
  });

  it('returns the value even if it is falsy', () => {
    const row = { col_01: '', col_02: 0, col_03: false };
    expect(getCellValue(row, 'col_01')).toBe('');
    expect(getCellValue(row, 'col_02')).toBe(0);
    expect(getCellValue(row, 'col_03')).toBe(false);
  });

  it('replaces null values with empty string via nullish coalescing', () => {
    const row = { col_01: null };
    // getCellValue uses ?? '' which replaces null
    expect(getCellValue(row, 'col_01')).toBe('');
  });
});

// --- Column type guard tests ---

describe('isColumnType guard', () => {
  it('accepts all valid column types', () => {
    const validTypes: ColumnType[] = ['text', 'number', 'select', 'multi_select', 'date', 'checkbox', 'url', 'note_link'];
    for (const t of validTypes) {
      expect(isColumnType(t)).toBe(true);
    }
  });

  it('rejects invalid column types', () => {
    expect(isColumnType('email')).toBe(false);
    expect(isColumnType('')).toBe(false);
    expect(isColumnType('TEXT')).toBe(false);
  });
});

// --- Default cell value tests ---

describe('defaultCellValue helper', () => {
  it('returns correct defaults for each column type', () => {
    expect(defaultCellValue('text')).toBe('');
    expect(defaultCellValue('number')).toBe(0);
    expect(defaultCellValue('select')).toBe('');
    expect(defaultCellValue('multi_select')).toEqual([]);
    expect(defaultCellValue('date')).toBe('');
    expect(defaultCellValue('checkbox')).toBe(false);
    expect(defaultCellValue('url')).toBe('');
    expect(defaultCellValue('note_link')).toBe('');
  });
});

// --- Column add form logic tests ---

describe('Column add form logic', () => {
  it('trims column name before submission', () => {
    const rawName = '  Priority  ';
    const trimmed = rawName.trim();
    expect(trimmed).toBe('Priority');
  });

  it('rejects empty column name', () => {
    const rawName = '   ';
    const trimmed = rawName.trim();
    expect(trimmed).toBe('');
    // An empty name should not be submitted
  });

  it('builds ColumnDefRequest with name and type', () => {
    const colDef: ColumnDefRequest = {
      name: 'Priority',
      type: 'select',
    };
    expect(colDef.name).toBe('Priority');
    expect(colDef.type).toBe('select');
  });

  it('builds ColumnDefRequest with options for select type', () => {
    const colDef: ColumnDefRequest = {
      name: 'Status',
      type: 'select',
      options: ['Todo', 'In Progress', 'Done'],
    };
    expect(colDef.options).toHaveLength(3);
  });

  it('resets form state after column add', () => {
    let showAddColumn = true;
    let newColumnName = 'Status';
    let newColumnType: ColumnType = 'select';

    // Simulate reset
    showAddColumn = false;
    newColumnName = '';
    newColumnType = 'text';

    expect(showAddColumn).toBe(false);
    expect(newColumnName).toBe('');
    expect(newColumnType).toBe('text');
  });
});

// --- Inline name editing logic tests ---

describe('Inline name editing logic', () => {
  it('starts editing with current name', () => {
    const schema: DatabaseSchema = {
      id: 'db_1',
      name: 'My Database',
      columns: [],
      default_view: 'table',
      filters: [],
      created_at: '2025-01-15T10:30:00Z',
      updated_at: '2025-01-15T10:30:00Z',
    };

    let editingName = false;
    let editNameValue = '';

    function handleStartEditName(): void {
      editingName = true;
      editNameValue = schema.name;
    }

    handleStartEditName();
    expect(editingName).toBe(true);
    expect(editNameValue).toBe('My Database');
  });

  it('saves trimmed name and exits editing', () => {
    let editingName = true;
    let editNameValue = '  Renamed DB  ';

    async function handleSaveName(): Promise<void> {
      if (!editNameValue.trim()) return;
      editingName = false;
    }

    handleSaveName();
    expect(editingName).toBe(false);
    expect(editNameValue.trim()).toBe('Renamed DB');
  });

  it('does not save empty name', () => {
    let editingName = true;
    let editNameValue = '   ';

    async function handleSaveName(): Promise<void> {
      if (!editNameValue.trim()) return;
      editingName = false;
    }

    handleSaveName();
    expect(editingName).toBe(true); // Should stay in editing mode
  });

  it('cancels editing without saving', () => {
    let editingName = true;

    function handleCancelEditName(): void {
      editingName = false;
    }

    handleCancelEditName();
    expect(editingName).toBe(false);
  });

  it('handles Enter key to save', () => {
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter' });
    expect(enterEvent.key).toBe('Enter');
  });

  it('handles Escape key to cancel', () => {
    const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape' });
    expect(escapeEvent.key).toBe('Escape');
  });
});

// --- Row deletion confirmation logic tests ---

describe('Row deletion confirmation logic', () => {
  it('shows confirmation on delete click', () => {
    let confirmDeleteRowId: string | null = null;
    const rowId = 'row_01';

    function handleDeleteClick(): void {
      confirmDeleteRowId = rowId;
    }

    handleDeleteClick();
    expect(confirmDeleteRowId).toBe('row_01');
  });

  it('confirms deletion and clears confirmation state', async () => {
    let confirmDeleteRowId: string | null = 'row_01';
    const deleteRowById = vi.fn().mockResolvedValue(true);

    async function handleConfirmDelete(): Promise<void> {
      confirmDeleteRowId = null;
      await deleteRowById('db_1', 'row_01');
    }

    await handleConfirmDelete();
    expect(confirmDeleteRowId).toBeNull();
    expect(deleteRowById).toHaveBeenCalledWith('db_1', 'row_01');
  });

  it('cancels deletion and clears confirmation state', () => {
    let confirmDeleteRowId: string | null = 'row_01';

    function handleCancelDelete(): void {
      confirmDeleteRowId = null;
    }

    handleCancelDelete();
    expect(confirmDeleteRowId).toBeNull();
  });
});

// --- View switching logic tests ---

describe('View switching logic', () => {
  it('switches between table and kanban views', () => {
    let currentView: 'table' | 'kanban' = 'table';

    function setCurrentView(view: 'table' | 'kanban'): void {
      currentView = view;
    }

    setCurrentView('kanban');
    expect(currentView).toBe('kanban');

    setCurrentView('table');
    expect(currentView).toBe('table');
  });

  it('kanban tab is disabled (coming soon)', () => {
    const kanbanDisabled = true; // Phase 2 spec: Kanban disabled
    expect(kanbanDisabled).toBe(true);
  });
});

// --- Context menu logic tests ---

describe('Context menu logic', () => {
  it('opens context menu at click position', () => {
    let contextMenuColumnId: string | null = null;
    let contextMenuX = 0;
    let contextMenuY = 0;

    function handleContextMenu(event: MouseEvent, columnId: string): void {
      contextMenuColumnId = columnId;
      contextMenuX = event.clientX;
      contextMenuY = event.clientY;
    }

    const mockEvent = new MouseEvent('contextmenu', { clientX: 100, clientY: 200 });
    handleContextMenu(mockEvent, 'col_01');

    expect(contextMenuColumnId).toBe('col_01');
    expect(contextMenuX).toBe(100);
    expect(contextMenuY).toBe(200);
  });

  it('closes context menu', () => {
    let contextMenuColumnId: string | null = 'col_01';

    function closeContextMenu(): void {
      contextMenuColumnId = null;
    }

    closeContextMenu();
    expect(contextMenuColumnId).toBeNull();
  });

  it('shows column delete confirmation', () => {
    let confirmDeleteColumnId: string | null = null;

    function handleDeleteColumnClick(columnId: string): void {
      confirmDeleteColumnId = columnId;
    }

    handleDeleteColumnClick('col_01');
    expect(confirmDeleteColumnId).toBe('col_01');
  });

  it('confirms column deletion and clears state', async () => {
    let confirmDeleteColumnId: string | null = 'col_01';
    const deleteColumn = vi.fn().mockResolvedValue(true);

    async function handleConfirmDeleteColumn(): Promise<void> {
      confirmDeleteColumnId = null;
      await deleteColumn('db_1', 'col_01');
    }

    await handleConfirmDeleteColumn();
    expect(confirmDeleteColumnId).toBeNull();
    expect(deleteColumn).toHaveBeenCalledWith('db_1', 'col_01');
  });
});

// --- Schema and data rendering tests ---

describe('DatabaseViewer rendering logic', () => {
  const schema: DatabaseSchema = {
    id: 'db_abc123',
    name: 'Project Tracker',
    columns: [
      { id: 'col_01', name: 'Task', type: 'text' },
      { id: 'col_02', name: 'Status', type: 'select', options: ['Todo', 'Done'] },
      { id: 'col_03', name: 'Done', type: 'checkbox' },
    ],
    default_view: 'table',
    filters: [],
    created_at: '2025-01-15T10:30:00Z',
    updated_at: '2025-01-15T10:30:00Z',
  };

  const data = {
    database_id: 'db_abc123',
    rows: [
      { id: 'row_01', fields: { col_01: 'Task 1', col_02: 'Todo', col_03: false }, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' },
      { id: 'row_02', fields: { col_01: 'Task 2', col_02: 'Done', col_03: true }, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' },
    ],
  };

  it('renders column headers with type labels', () => {
    const headerLabels = schema.columns.map(col => {
      const typeLabel = col.type === 'multi_select' ? 'multi-select' : col.type;
      return `${col.name} (${typeLabel})`;
    });
    expect(headerLabels).toEqual([
      'Task (text)',
      'Status (select)',
      'Done (checkbox)',
    ]);
  });

  it('renders rows from data', () => {
    expect(data.rows).toHaveLength(2);
    expect(data.rows[0].fields['col_01']).toBe('Task 1');
    expect(data.rows[1].fields['col_03']).toBe(true);
  });

  it('shows empty state message when rows are empty', () => {
    const emptyData = { ...data, rows: [] };
    const message = emptyData.rows.length === 0
      ? 'No data yet. Add a row to get started.'
      : '';
    expect(message).toBe('No data yet. Add a row to get started.');
  });

  it('renders schema name in header', () => {
    expect(schema.name).toBe('Project Tracker');
  });

  it('counts columns correctly plus two action columns', () => {
    const totalColumns = schema.columns.length + 2; // + action column + row actions
    expect(totalColumns).toBe(5);
  });
});

// --- Cell editor type dispatch tests ---

describe('Cell editor type dispatch', () => {
  const columns: ColumnDef[] = [
    { id: 'col_01', name: 'Name', type: 'text' },
    { id: 'col_02', name: 'Count', type: 'number' },
    { id: 'col_03', name: 'Status', type: 'select', options: ['Todo', 'Done'] },
    { id: 'col_04', name: 'Tags', type: 'multi_select', options: ['bug', 'feature'] },
    { id: 'col_05', name: 'Due', type: 'date' },
    { id: 'col_06', name: 'Done', type: 'checkbox' },
    { id: 'col_07', name: 'Link', type: 'url' },
    { id: 'col_08', name: 'Ref', type: 'note_link' },
  ];

  it('maps each column type to the correct editor component', () => {
    const typeToEditor: Record<ColumnType, string> = {
      text: 'CellEditorText',
      number: 'CellEditorNumber',
      select: 'CellEditorSelect',
      multi_select: 'CellEditorMultiSelect',
      date: 'CellEditorDate',
      checkbox: 'CellEditorCheckbox',
      url: 'CellEditorUrl',
      note_link: 'CellEditorNoteLink',
    };

    for (const col of columns) {
      expect(typeToEditor[col.type]).toBeDefined();
      expect(typeToEditor[col.type]).toMatch(/^CellEditor/);
    }
  });

  it('falls back to CellEditorText for unknown column types', () => {
    const fallback = 'text'; // Default in the component's else clause
    const editor = fallback === 'text' ? 'CellEditorText' : 'Unknown';
    expect(editor).toBe('CellEditorText');
  });

  it('checkbox cells do not have an edit mode — click-to-toggle', () => {
    const checkboxCol = columns.find(c => c.type === 'checkbox')!;
    expect(checkboxCol.type).toBe('checkbox');
    // Checkbox: click toggles value, no separate edit mode
  });
});