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
} from '@app-types/index';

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
