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
