import { describe, it, expect } from 'vitest';
import type {
  FileNode,
  TrashEntry,
  CreateNoteResponse,
  UpdateNoteResponse,
  MoveRequest,
  MoveResponse,
  RestoreRequest,
  RestoreResponse,
  ApiError,
  CreateNoteRequest,
  UpdateNoteRequest,
  AssetUploadResponse,
  AssetEntry,
  AssetListResponse,
  ImportEntry,
  ImportFailure,
  ImportResponse,
  DatabaseSchema,
  ColumnDef,
  DatabaseRow,
  DatabaseData,
  DatabaseResponse,
  ListDatabasesResponse,
  CreateDatabaseRequest,
  UpdateDatabaseRequest,
  ColumnUpdateRequest,
  CreateRowRequest,
  UpdateRowRequest,
  ReorderRowsRequest,
  SortConfig,
  FilterConfig,
} from '@app-types/index';
import { isColumnType, defaultCellValue } from '@app-types/index';

describe('TypeScript interfaces compile correctly', () => {
  it('FileNode interface is valid', () => {
    const node: FileNode = {
      name: 'folder',
      path: 'folder',
      is_dir: true,
      children: [],
      modified: 1712851200,
      created: 1712851000,
      size: null,
    };
    expect(node.name).toBe('folder');
    expect(node.is_dir).toBe(true);
  });

  it('FileNode allows nullable timestamp fields', () => {
    const node: FileNode = {
      name: 'note.md',
      path: 'note.md',
      is_dir: false,
      children: null,
      modified: null,
      created: null,
      size: 15,
    };
    expect(node.modified).toBeNull();
    expect(node.size).toBe(15);
  });

  it('FileNode children is required (null for files, array for dirs)', () => {
    const file: FileNode = { name: 'a.md', path: 'a.md', is_dir: false, children: null };
    const dir: FileNode = { name: 'dir', path: 'dir', is_dir: true, children: [] };
    expect(file.children).toBeNull();
    expect(dir.children).toEqual([]);
  });

  it('FileNode overview_path is optional and nullable for directories', () => {
    const dirWithOverview: FileNode = {
      name: 'projects',
      path: 'projects',
      is_dir: true,
      children: [],
      overview_path: 'projects/.projects.md',
    };
    const dirWithoutOverview: FileNode = {
      name: 'old-folder',
      path: 'old-folder',
      is_dir: true,
      children: [],
      overview_path: null,
    };
    const dirOmitted: FileNode = {
      name: 'simple',
      path: 'simple',
      is_dir: true,
      children: [],
    };
    expect(dirWithOverview.overview_path).toBe('projects/.projects.md');
    expect(dirWithoutOverview.overview_path).toBeNull();
    expect(dirOmitted.overview_path).toBeUndefined();
  });

  it('FileNode overview_path is undefined on file nodes in practice', () => {
    const file: FileNode = {
      name: 'note.md',
      path: 'note.md',
      is_dir: false,
      children: null,
      overview_path: undefined,
    };
    expect(file.overview_path).toBeUndefined();
  });

  it('TrashEntry interface is valid', () => {
    const entry: TrashEntry = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      original_path: 'folder/note.md',
      is_dir: false,
      deleted_at: '2026-04-11T17:00:00+00:00',
    };
    expect(entry.id).toBeTruthy();
  });

  it('CreateNoteResponse interface is valid', () => {
    const res: CreateNoteResponse = { path: 'folder/new-note.md' };
    expect(res.path).toBe('folder/new-note.md');
  });

  it('UpdateNoteResponse interface is valid', () => {
    const res: UpdateNoteResponse = { path: 'note.md', modified: 1712851300 };
    expect(res.modified).toBe(1712851300);
  });

  it('MoveRequest and MoveResponse interfaces are valid', () => {
    const req: MoveRequest = { old_path: 'a.md', new_path: 'b.md' };
    const res: MoveResponse = { path: 'b.md' };
    expect(req.old_path).toBe('a.md');
    expect(res.path).toBe('b.md');
  });

  it('RestoreRequest and RestoreResponse interfaces are valid', () => {
    const req: RestoreRequest = { trash_id: 'abc-123' };
    const reqWithTarget: RestoreRequest = { trash_id: 'abc-123', target_path: 'restored.md' };
    const res: RestoreResponse = { path: 'restored.md' };
    expect(req.target_path).toBeUndefined();
    expect(reqWithTarget.target_path).toBe('restored.md');
    expect(res.path).toBe('restored.md');
  });

  it('ApiError interface is valid', () => {
    const err: ApiError = { error: 'Resource not found' };
    expect(err.error).toBe('Resource not found');
  });

  it('CreateNoteRequest interface is valid', () => {
    const req: CreateNoteRequest = { path: 'new.md', content: 'Hello', is_folder: false };
    const reqMinimal: CreateNoteRequest = { path: 'folder/new' };
    expect(req.content).toBe('Hello');
    expect(reqMinimal.content).toBeUndefined();
  });

  it('UpdateNoteRequest interface is valid', () => {
    const req: UpdateNoteRequest = { content: 'Updated', expected_modified: 1712851200 };
    const reqMinimal: UpdateNoteRequest = { content: 'Simple' };
    expect(req.expected_modified).toBe(1712851200);
    expect(reqMinimal.expected_modified).toBeUndefined();
  });

  it('AssetUploadResponse interface is valid', () => {
    const res: AssetUploadResponse = { path: '.assets/images/banner.jpg' };
    expect(res.path).toBe('.assets/images/banner.jpg');
  });

  it('AssetEntry interface is valid', () => {
    const entry: AssetEntry = {
      path: '.assets/images/photo.png',
      name: 'photo.png',
      size: 12345,
    };
    expect(entry.name).toBe('photo.png');
    expect(entry.size).toBe(12345);
  });

  it('AssetListResponse interface is valid', () => {
    const res: AssetListResponse = {
      assets: [
        { path: '.assets/images/banner.jpg', name: 'banner.jpg', size: 50000 },
        { path: '.assets/images/logo.svg', name: 'logo.svg', size: 2048 },
      ],
    };
    expect(res.assets.length).toBe(2);
    expect(res.assets[0].name).toBe('banner.jpg');
  });

  it('ImportEntry interface is valid', () => {
    const entry: ImportEntry = { original: 'notes/test.md', actual: 'notes/test.md' };
    expect(entry.original).toBe('notes/test.md');
    expect(entry.actual).toBe('notes/test.md');
  });

  it('ImportEntry with collision-resolved path', () => {
    const entry: ImportEntry = { original: 'notes/test.md', actual: 'notes/test-2.md' };
    expect(entry.actual).toContain('-2');
  });

  it('ImportFailure interface is valid', () => {
    const failure: ImportFailure = { original: '../escape.md', error: 'Path traversal detected' };
    expect(failure.error).toBe('Path traversal detected');
  });

  it('ImportResponse interface is valid', () => {
    const res: ImportResponse = {
      imported: [
        { original: 'notes/a.md', actual: 'notes/a.md' },
        { original: 'notes/b.md', actual: 'notes/b-2.md' },
      ],
      failed: [
        { original: '../escape.md', error: 'Path traversal detected' },
      ],
    };
    expect(res.imported.length).toBe(2);
    expect(res.failed.length).toBe(1);
  });
});

// ============================================================
// Database types
// ============================================================

describe('Database types', () => {
  it('ColumnType union type is valid', () => {
    const types: string[] = ['text', 'number', 'select', 'multi_select', 'date', 'checkbox', 'url', 'note_link'];
    types.forEach(t => expect(isColumnType(t)).toBe(true));
  });

  it('isColumnType rejects invalid types', () => {
    expect(isColumnType('invalid')).toBe(false);
    expect(isColumnType('')).toBe(false);
    expect(isColumnType('TEXT')).toBe(false); // case-sensitive
  });

  it('defaultCellValue returns correct defaults', () => {
    expect(defaultCellValue('text')).toBe('');
    expect(defaultCellValue('number')).toBe(0);
    expect(defaultCellValue('select')).toBe('');
    expect(defaultCellValue('multi_select')).toEqual([]);
    expect(defaultCellValue('date')).toBe('');
    expect(defaultCellValue('checkbox')).toBe(false);
    expect(defaultCellValue('url')).toBe('');
    expect(defaultCellValue('note_link')).toBe('');
  });

  it('ColumnDef interface is valid', () => {
    const col: ColumnDef = {
      id: 'col_01',
      name: 'Status',
      type: 'select',
      options: ['Todo', 'In Progress', 'Done'],
    };
    expect(col.type).toBe('select');
    expect(col.options).toHaveLength(3);
  });

  it('DatabaseSchema interface is valid', () => {
    const schema: DatabaseSchema = {
      id: 'db_abc123',
      name: 'Project Tracker',
      columns: [
        { id: 'col_01', name: 'Task', type: 'text' },
        { id: 'col_02', name: 'Status', type: 'select', options: ['Todo', 'Done'] },
      ],
      default_view: 'table',
      sort: { column_id: 'col_02', direction: 'asc' },
      filters: [] as FilterConfig[],
      created_at: '2025-01-15T10:30:00Z',
      updated_at: '2025-01-15T10:30:00Z',
    };
    expect(schema.id).toBe('db_abc123');
    expect(schema.columns).toHaveLength(2);
    expect(schema.sort?.direction).toBe('asc');
  });

  it('DatabaseSchema with null sort is valid', () => {
    const schema: DatabaseSchema = {
      id: 'db_xyz',
      name: 'Simple DB',
      columns: [],
      default_view: 'table',
      sort: null,
      filters: [] as FilterConfig[],
      created_at: '2025-01-15T10:30:00Z',
      updated_at: '2025-01-15T10:30:00Z',
    };
    expect(schema.sort).toBeNull();
  });

  it('DatabaseRow interface is valid', () => {
    const row: DatabaseRow = {
      id: 'row_01',
      fields: { col_01: 'Hello', col_02: 42, col_03: false },
      created_at: '2025-01-15T10:30:00Z',
      updated_at: '2025-01-15T10:30:00Z',
    };
    expect(row.fields['col_01']).toBe('Hello');
  });

  it('DatabaseData interface is valid', () => {
    const data: DatabaseData = {
      database_id: 'db_abc123',
      rows: [
        { id: 'row_01', fields: {}, created_at: '', updated_at: '' },
      ],
    };
    expect(data.database_id).toBe('db_abc123');
  });

  it('DatabaseResponse interface is valid', () => {
    const response: DatabaseResponse = {
      schema: { id: 'db_1', name: 'DB', columns: [], default_view: 'table', filters: [] as FilterConfig[], created_at: '', updated_at: '' },
      data: { database_id: 'db_1', rows: [] },
    };
    expect(response.schema.id).toBe('db_1');
  });

  it('ListDatabasesResponse interface is valid', () => {
    const response: ListDatabasesResponse = {
      databases: [
        { id: 'db_1', name: 'DB 1', columns: [], default_view: 'table', filters: [] as FilterConfig[], created_at: '', updated_at: '' },
      ],
    };
    expect(response.databases).toHaveLength(1);
  });

  it('CreateDatabaseRequest interface is valid', () => {
    const req: CreateDatabaseRequest = {
      name: 'New DB',
      columns: [{ name: 'Name', type: 'text' }],
    };
    expect(req.name).toBe('New DB');
  });

  it('UpdateDatabaseRequest interface is valid', () => {
    const colUpdate: ColumnUpdateRequest = { options: ['A', 'B', 'C'] };
    const req: UpdateDatabaseRequest = {
      name: 'Renamed',
      add_columns: [{ name: 'New Col', type: 'number' }],
      remove_columns: ['col_01'],
      update_columns: { col_02: colUpdate },
    };
    expect(req.name).toBe('Renamed');
    expect(req.update_columns!['col_02'].options).toEqual(['A', 'B', 'C']);
  });

  it('CreateRowRequest interface is valid', () => {
    const req: CreateRowRequest = { fields: { col_01: 'Hello' } };
    expect(req.fields!['col_01']).toBe('Hello');
  });

  it('UpdateRowRequest interface is valid', () => {
    const req: UpdateRowRequest = { fields: { col_01: 'Updated' } };
    expect(req.fields['col_01']).toBe('Updated');
  });

  it('ReorderRowsRequest interface is valid', () => {
    const req: ReorderRowsRequest = { row_ids: ['row_1', 'row_2', 'row_3'] };
    expect(req.row_ids).toHaveLength(3);
  });

  it('SortConfig interface is valid', () => {
    const sort: SortConfig = { column_id: 'col_01', direction: 'asc' };
    expect(sort.direction).toBe('asc');
  });

  it('FilterConfig interface is valid', () => {
    const filter: FilterConfig = { column_id: 'col_02', operator: 'equals', value: 'Done' };
    expect(filter.operator).toBe('equals');
  });
});
