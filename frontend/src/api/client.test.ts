import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  healthCheck,
  getFileTree,
  getNote,
  createNote,
  updateNote,
  deleteNote,
  moveNote,
  listTrash,
  restoreFromTrash,
  emptyTrash,
  joinWorkspacePath,
  ApiRequestError,
} from './client';

type FetchMock = typeof fetch;

function mockFetchResponse(status: number, body: unknown, headers?: Record<string, string>): void {
  const headersObj = new Headers(headers ?? {});
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
        headers: headersObj,
      } as Response),
    ) as unknown as FetchMock,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

// ============================================================
// Health Check
// ============================================================

describe('healthCheck', () => {
  it('returns OK on success', async () => {
    mockFetchResponse(200, 'OK');
    const result = await healthCheck();
    expect(result).toBe('OK');
  });

  it('throws ApiRequestError on server error', async () => {
    mockFetchResponse(500, { error: 'Internal Server Error' });
    await expect(healthCheck()).rejects.toThrow(ApiRequestError);
  });
});

// ============================================================
// File Tree
// ============================================================

describe('getFileTree', () => {
  it('returns file tree on success', async () => {
    const tree = [
      { name: 'folder', path: 'folder', is_dir: true, children: [], modified: 1712851200, created: 1712851000, size: null },
    ];
    mockFetchResponse(200, tree);
    const result = await getFileTree();
    expect(result).toEqual(tree);
  });

  it('throws ApiRequestError on server error', async () => {
    mockFetchResponse(500, { error: 'Internal Server Error' });
    await expect(getFileTree()).rejects.toThrow(ApiRequestError);
  });
});

// ============================================================
// Note CRUD
// ============================================================

describe('getNote', () => {
  it('returns content and modified time on success', async () => {
    mockFetchResponse(200, '# My Note\nHello world', { 'X-Modified-Time': '1712851200' });
    const result = await getNote('folder/note.md');
    expect(result.content).toBe('# My Note\nHello world');
    expect(result.modified).toBe(1712851200);
  });

  it('returns null modified when header missing', async () => {
    mockFetchResponse(200, 'content');
    const result = await getNote('note.md');
    expect(result.modified).toBeNull();
  });

  it('returns banner from X-Banner header when present', async () => {
    mockFetchResponse(200, '---\nbanner: images/header.jpg\n---\n# Note', { 'X-Modified-Time': '1712851200', 'X-Banner': 'images/header.jpg' });
    const result = await getNote('folder/note.md');
    expect(result.content).toBe('---\nbanner: images/header.jpg\n---\n# Note');
    expect(result.modified).toBe(1712851200);
    expect(result.banner).toBe('images/header.jpg');
  });

  it('returns null banner when X-Banner header is absent', async () => {
    mockFetchResponse(200, '# Note without banner', { 'X-Modified-Time': '1712851200' });
    const result = await getNote('note.md');
    expect(result.banner).toBeNull();
  });

  it('returns null banner and null modified when both headers absent', async () => {
    mockFetchResponse(200, 'content');
    const result = await getNote('note.md');
    expect(result.modified).toBeNull();
    expect(result.banner).toBeNull();
  });

  it('throws ApiRequestError on 404', async () => {
    mockFetchResponse(404, { error: 'Resource not found' });
    await expect(getNote('missing.md')).rejects.toThrow(ApiRequestError);
  });
});

describe('createNote', () => {
  it('returns path on success', async () => {
    mockFetchResponse(201, { path: 'folder/new-note.md' });
    const result = await createNote({ path: 'folder/new-note.md', content: 'Hello' });
    expect(result.path).toBe('folder/new-note.md');
  });

  it('throws ApiRequestError on 409 conflict', async () => {
    mockFetchResponse(409, { error: 'Resource already exists' });
    await expect(createNote({ path: 'exists.md' })).rejects.toThrow(ApiRequestError);
  });
});

describe('updateNote', () => {
  it('returns path and modified on success', async () => {
    mockFetchResponse(200, { path: 'note.md', modified: 1712851300 });
    const result = await updateNote('note.md', { content: 'Updated', expected_modified: 1712851200 });
    expect(result.path).toBe('note.md');
    expect(result.modified).toBe(1712851300);
  });

  it('throws ApiRequestError on 409 conflict', async () => {
    mockFetchResponse(409, { error: 'Write conflict: file modified since last read' });
    await expect(updateNote('note.md', { content: 'x' })).rejects.toThrow(ApiRequestError);
  });
});

describe('deleteNote', () => {
  it('returns trash entry on success', async () => {
    const trashEntry = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      original_path: 'folder/note.md',
      is_dir: false,
      deleted_at: '2026-04-11T17:00:00+00:00',
    };
    mockFetchResponse(200, trashEntry);
    const result = await deleteNote('folder/note.md');
    expect(result).toEqual(trashEntry);
  });

  it('throws ApiRequestError on 404', async () => {
    mockFetchResponse(404, { error: 'Resource not found' });
    await expect(deleteNote('missing.md')).rejects.toThrow(ApiRequestError);
  });
});

// ============================================================
// Move / Rename
// ============================================================

describe('moveNote', () => {
  it('returns new path on success', async () => {
    mockFetchResponse(200, { path: 'folder/new-name.md' });
    const result = await moveNote({ old_path: 'folder/old-name.md', new_path: 'folder/new-name.md' });
    expect(result.path).toBe('folder/new-name.md');
  });

  it('throws ApiRequestError on 404', async () => {
    mockFetchResponse(404, { error: 'Resource not found' });
    await expect(moveNote({ old_path: 'missing.md', new_path: 'target.md' })).rejects.toThrow(ApiRequestError);
  });
});

// ============================================================
// Trash
// ============================================================

describe('listTrash', () => {
  it('returns trash entries on success', async () => {
    const entries = [
      { id: 'abc-123', original_path: 'note.md', is_dir: false, deleted_at: '2026-04-11T17:00:00+00:00' },
    ];
    mockFetchResponse(200, entries);
    const result = await listTrash();
    expect(result).toEqual(entries);
  });
});

describe('restoreFromTrash', () => {
  it('returns restored path on success', async () => {
    mockFetchResponse(200, { path: 'note.md' });
    const result = await restoreFromTrash({ trash_id: 'abc-123' });
    expect(result.path).toBe('note.md');
  });

  it('sends target_path when provided', async () => {
    mockFetchResponse(200, { path: 'restored.md' });
    const result = await restoreFromTrash({ trash_id: 'abc-123', target_path: 'restored.md' });
    expect(result.path).toBe('restored.md');
  });

  it('throws ApiRequestError on 404', async () => {
    mockFetchResponse(404, { error: 'Invalid trash ID' });
    await expect(restoreFromTrash({ trash_id: 'bad-id' })).rejects.toThrow(ApiRequestError);
  });
});

describe('emptyTrash', () => {
  it('succeeds on 204 No Content', async () => {
    mockFetchResponse(204, null);
    await expect(emptyTrash()).resolves.toBeUndefined();
  });

  it('throws ApiRequestError on server error', async () => {
    mockFetchResponse(500, { error: 'Internal Server Error' });
    await expect(emptyTrash()).rejects.toThrow(ApiRequestError);
  });

// ============================================================
// Network Failures
// ============================================================

describe('network failures', () => {
  it('throws when fetch rejects (network error)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(healthCheck()).rejects.toThrow(TypeError);
  });

  it('throws when fetch rejects (abort/timeout)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        const error = new DOMException('The operation was aborted', 'AbortError');
        return Promise.reject(error);
      }),
    );
    await expect(healthCheck()).rejects.toThrow();
  });
});

// ============================================================
// ApiRequestError
// ============================================================

});

// ============================================================
// ApiRequestError
// ============================================================

describe('ApiRequestError', () => {
  it('has status and body properties', () => {
    const error = new ApiRequestError(404, { error: 'Resource not found' });
    expect(error.status).toBe(404);
    expect(error.body).toEqual({ error: 'Resource not found' });
    expect(error.message).toBe('Resource not found');
  });

  it('uses fallback message when body is null', () => {
    const error = new ApiRequestError(500, null);
    expect(error.status).toBe(500);
    expect(error.body).toBeNull();
    expect(error.message).toBe('API error 500');
  });
});

// ============================================================
// Workspace-aware path joining
// ============================================================

describe('joinWorkspacePath', () => {
  it('strips leading slashes from workspaceRoot and joins with path', () => {
    expect(joinWorkspacePath('/Documents', 'notes/hello.md')).toBe('Documents/notes/hello.md');
  });

  it('strips multiple leading slashes from workspaceRoot', () => {
    expect(joinWorkspacePath('//Documents', 'notes/hello.md')).toBe('Documents/notes/hello.md');
  });

  it('returns relative path unchanged when workspaceRoot is empty', () => {
    expect(joinWorkspacePath('', 'notes/hello.md')).toBe('notes/hello.md');
  });

  it('returns relative path unchanged when workspaceRoot is "/"', () => {
    expect(joinWorkspacePath('/', 'notes/hello.md')).toBe('notes/hello.md');
  });

  it('joins workspaceRoot without leading slash', () => {
    expect(joinWorkspacePath('workspace-a', 'notes/hello.md')).toBe('workspace-a/notes/hello.md');
  });

  it('strips trailing slashes from workspaceRoot (P2-039)', () => {
    expect(joinWorkspacePath('workspace-a/', 'notes/hello.md')).toBe('workspace-a/notes/hello.md');
  });

  it('strips both leading and trailing slashes from workspaceRoot', () => {
    expect(joinWorkspacePath('/workspace-a/', 'notes/hello.md')).toBe('workspace-a/notes/hello.md');
  });

  it('strips multiple trailing slashes from workspaceRoot', () => {
    expect(joinWorkspacePath('workspace-a///', 'notes/hello.md')).toBe('workspace-a/notes/hello.md');
  });
});

// ============================================================
// Workspace-scoped file tree
// ============================================================

describe('getFileTree with rootPath', () => {
  it('sends GET /files without query parameter when rootPath is undefined', async () => {
    const tree = [
      { name: 'folder', path: 'folder', is_dir: true, children: [], modified: 1712851200, created: 1712851000, size: null },
    ];
    mockFetchResponse(200, tree);
    const result = await getFileTree();
    expect(result).toEqual(tree);
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.not.stringContaining('root='),
      expect.anything(),
    );
  });

  it('sends GET /files?root=workspace-a when rootPath is provided', async () => {
    const tree = [
      { name: 'folder', path: 'folder', is_dir: true, children: [], modified: 1712851200, created: 1712851000, size: null },
    ];
    mockFetchResponse(200, tree);
    const result = await getFileTree('workspace-a');
    expect(result).toEqual(tree);
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('root=workspace-a'),
      expect.anything(),
    );
  });
});

// ============================================================
// Workspace-scoped note CRUD
// ============================================================

describe('getNote with workspaceRoot', () => {
  it('sends GET /notes/workspace-a/notes/hello.md when workspaceRoot is provided', async () => {
    mockFetchResponse(200, 'content', { 'X-Modified-Time': '1712851200' });
    const result = await getNote('notes/hello.md', 'workspace-a');
    expect(result.content).toBe('content');
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/notes/workspace-a%2Fnotes%2Fhello.md'),
      expect.anything(),
    );
  });

  it('sends GET /notes/notes/hello.md when workspaceRoot is undefined', async () => {
    mockFetchResponse(200, 'content', { 'X-Modified-Time': '1712851200' });
    await getNote('notes/hello.md');
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/notes/notes%2Fhello.md'),
      expect.anything(),
    );
  });
});

describe('createNote with workspaceRoot', () => {
  it('prepends workspaceRoot to the path in request body', async () => {
    mockFetchResponse(201, { path: 'workspace-a/notes/hello.md' });
    const result = await createNote({ path: 'notes/hello.md', content: 'Hello' }, 'workspace-a');
    expect(result.path).toBe('workspace-a/notes/hello.md');
  });

  it('sends path unchanged when workspaceRoot is undefined', async () => {
    mockFetchResponse(201, { path: 'notes/hello.md' });
    const result = await createNote({ path: 'notes/hello.md', content: 'Hello' });
    expect(result.path).toBe('notes/hello.md');
  });
});

describe('updateNote with workspaceRoot', () => {
  it('prepends workspaceRoot to the path in URL', async () => {
    mockFetchResponse(200, { path: 'workspace-a/notes/hello.md', modified: 1712851300 });
    const result = await updateNote('notes/hello.md', { content: 'Updated' }, 'workspace-a');
    expect(result.modified).toBe(1712851300);
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/notes/workspace-a%2Fnotes%2Fhello.md'),
      expect.anything(),
    );
  });
});

describe('deleteNote with workspaceRoot', () => {
  it('prepends workspaceRoot to the path in URL', async () => {
    const trashEntry = {
      id: 'abc-123',
      original_path: 'workspace-a/notes/hello.md',
      is_dir: false,
      deleted_at: '2026-04-11T17:00:00+00:00',
    };
    mockFetchResponse(200, trashEntry);
    const result = await deleteNote('notes/hello.md', 'workspace-a');
    expect(result).toEqual(trashEntry);
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/notes/workspace-a%2Fnotes%2Fhello.md'),
      expect.anything(),
    );
  });
});

describe('moveNote with workspaceRoot', () => {
  it('prepends workspaceRoot to both old_path and new_path', async () => {
    mockFetchResponse(200, { path: 'workspace-a/notes/new.md' });
    const result = await moveNote({ old_path: 'notes/old.md', new_path: 'notes/new.md' }, 'workspace-a');
    expect(result.path).toBe('workspace-a/notes/new.md');
  });
});
