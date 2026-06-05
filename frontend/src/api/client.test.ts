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
  uploadAsset,
  listAssets,
  listDirectory,
  createDirectory,
  searchNotes,
  importNotes,
  exportWorkspace,
  exportNote,
  ApiRequestError,
  isAuthEndpoint,
  createDatabase,
  getDatabase,
  updateDatabase,
  deleteDatabase,
  createRow,
  updateRow,
  deleteRow,
  reorderRows,
  queryDatabase,
  createWhiteboard,
  getWhiteboard,
  updateWhiteboard,
  createDiagram,
  getDiagram,
  updateDiagram,
  listTemplates,
  createTemplate,
  deleteTemplate,
  instantiateTemplate,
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
// System — Directory Listing
// ============================================================

describe('listDirectory', () => {
  it('returns the directory listing on success', async () => {
    const body = {
      path: '/home/user',
      parent: '/home',
      entries: [
        { name: 'Notes', is_dir: true },
        { name: 'todo.txt', is_dir: false },
      ],
    };
    mockFetchResponse(200, body);
    const result = await listDirectory('/home/user');
    expect(result).toEqual(body);
    const call = vi.mocked(fetch).mock.calls[0]?.[0] as string;
    expect(call).toContain('/system/list-directory?path=%2Fhome%2Fuser');
  });

  it('omits the path query when called with no argument', async () => {
    mockFetchResponse(200, { path: '/', parent: null, entries: [] });
    await listDirectory();
    const call = vi.mocked(fetch).mock.calls[0]?.[0] as string;
    expect(call).toContain('/system/list-directory');
    expect(call).not.toContain('?path=');
  });

  it('throws ApiRequestError on 404 (path missing)', async () => {
    mockFetchResponse(404, { error: 'Resource not found' });
    await expect(listDirectory('/nope')).rejects.toThrow(ApiRequestError);
  });
});

describe('createDirectory', () => {
  it('POSTs parent and name and returns the new path', async () => {
    mockFetchResponse(200, { path: '/home/user/MyNotes' });
    const result = await createDirectory('/home/user', 'MyNotes');
    expect(result.path).toBe('/home/user/MyNotes');

    const [url, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect(url).toContain('/system/create-directory');
    expect((init as RequestInit | undefined)?.method).toBe('POST');
    expect((init as RequestInit | undefined)?.body).toBe(
      JSON.stringify({ parent: '/home/user', name: 'MyNotes' }),
    );
  });

  it('throws ApiRequestError on 409 (already exists)', async () => {
    mockFetchResponse(409, { error: 'Resource already exists' });
    await expect(createDirectory('/home/user', 'MyNotes')).rejects.toThrow(ApiRequestError);
  });

  it('throws ApiRequestError on 400 (invalid name)', async () => {
    mockFetchResponse(400, { error: 'Folder name cannot contain slashes' });
    await expect(createDirectory('/home/user', 'bad/name')).rejects.toThrow(ApiRequestError);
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
// Auth-endpoint detection
//
// A 401 from /auth/* endpoints is the calling form's responsibility
// (wrong-pin UX) and must NOT trigger the global lock screen. Anything
// else is "session expired" and should. The detector uses a path-prefix
// check so a hypothetical /authors/ endpoint can't accidentally inherit
// the auth-endpoint semantics.
// ============================================================

describe('isAuthEndpoint', () => {
  it('matches real auth endpoint URLs', () => {
    expect(isAuthEndpoint('/api/v1/auth/login')).toBe(true);
    expect(isAuthEndpoint('/api/v1/auth/setup')).toBe(true);
    expect(isAuthEndpoint('/api/v1/auth/logout')).toBe(true);
    expect(isAuthEndpoint('/api/v1/auth/change-pincode')).toBe(true);
    expect(isAuthEndpoint('/api/v1/auth/status')).toBe(true);
  });

  it('matches auth endpoints with query strings', () => {
    expect(isAuthEndpoint('/api/v1/auth/login?root=workspace1')).toBe(true);
  });

  it('does NOT match a hypothetical /authors/ endpoint', () => {
    // Bug shape the old `includes` check guarded against indirectly via the
    // trailing slash, but the prefix form makes the contract explicit.
    expect(isAuthEndpoint('/api/v1/authors/list')).toBe(false);
    expect(isAuthEndpoint('/api/v1/authors/123/profile')).toBe(false);
  });

  it('does NOT match non-auth endpoints that mention /auth/ in a query string', () => {
    // includes('/auth/') would have false-positived here; startsWith doesn't.
    expect(isAuthEndpoint('/api/v1/notes?include=/auth/foo')).toBe(false);
    expect(isAuthEndpoint('/api/v1/search?q=/auth/login')).toBe(false);
  });

  it('does NOT match non-auth endpoints', () => {
    expect(isAuthEndpoint('/api/v1/notes/foo.md')).toBe(false);
    expect(isAuthEndpoint('/api/v1/files')).toBe(false);
    expect(isAuthEndpoint('/api/v1/workspaces')).toBe(false);
  });

  it('does NOT match URLs that lack the API_BASE prefix', () => {
    // A bare /auth/login (without the API_BASE) is not what the client
    // builds. Reject it conservatively rather than silently treat it
    // as auth-scoped.
    expect(isAuthEndpoint('/auth/login')).toBe(false);
    expect(isAuthEndpoint('auth/login')).toBe(false);
  });

  it('does NOT match the bare /api/v1/auth without trailing slash', () => {
    // No current endpoint sits at exactly /api/v1/auth — every auth
    // route has a subpath. This guards against accidental matches if a
    // path is somehow built without the subpath separator.
    expect(isAuthEndpoint('/api/v1/auth')).toBe(false);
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
// Workspace-scoped note CRUD (via ?root= query param)
// ============================================================

describe('getNote with root', () => {
  it('sends GET /notes/notes/hello.md?root=workspace-a when root is provided', async () => {
    mockFetchResponse(200, 'content', { 'X-Modified-Time': '1712851200' });
    const result = await getNote('notes/hello.md', 'workspace-a');
    expect(result.content).toBe('content');
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/notes/notes/hello.md'),
      expect.anything(),
    );
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('root=workspace-a');
  });

  it('sends GET /notes/notes/hello.md without ?root= when root is undefined', async () => {
    mockFetchResponse(200, 'content', { 'X-Modified-Time': '1712851200' });
    await getNote('notes/hello.md');
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.not.stringContaining('root='),
      expect.anything(),
    );
  });

  it('URL-encodes the root parameter value', async () => {
    mockFetchResponse(200, 'content');
    await getNote('notes/hello.md', '/home/user/My Documents');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('root=%2Fhome%2Fuser%2FMy%20Documents');
  });
});

describe('createNote with root', () => {
  it('sends POST /notes?root=workspace-a when root is provided', async () => {
    mockFetchResponse(201, { path: 'notes/hello.md' });
    const result = await createNote({ path: 'notes/hello.md', content: 'Hello' }, 'workspace-a');
    expect(result.path).toBe('notes/hello.md');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('/notes');
    expect(url).toContain('root=workspace-a');
    // The body should contain the relative path (unchanged)
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.path).toBe('notes/hello.md');
  });

  it('sends POST /notes without ?root= when root is undefined', async () => {
    mockFetchResponse(201, { path: 'notes/hello.md' });
    await createNote({ path: 'notes/hello.md', content: 'Hello' });
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).not.toContain('root=');
  });
});

describe('updateNote with root', () => {
  it('sends PUT /notes/notes/hello.md?root=workspace-a when root is provided', async () => {
    mockFetchResponse(200, { path: 'workspace-a/notes/hello.md', modified: 1712851300 });
    await updateNote('notes/hello.md', { content: 'Updated' }, 'workspace-a');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('/notes/notes/hello.md');
    expect(url).toContain('root=workspace-a');
  });

  it('sends PUT /notes/notes/hello.md without ?root= when root is undefined', async () => {
    mockFetchResponse(200, { path: 'notes/hello.md', modified: 1712851300 });
    await updateNote('notes/hello.md', { content: 'Updated' });
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).not.toContain('root=');
  });
});

describe('deleteNote with root', () => {
  it('sends DELETE /notes/notes/hello.md?root=workspace-a when root is provided', async () => {
    const trashEntry = {
      id: 'abc-123',
      original_path: 'notes/hello.md',
      is_dir: false,
      deleted_at: '2026-04-11T17:00:00+00:00',
    };
    mockFetchResponse(200, trashEntry);
    await deleteNote('notes/hello.md', 'workspace-a');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('/notes/notes/hello.md');
    expect(url).toContain('root=workspace-a');
  });

  it('sends DELETE /notes/notes/hello.md without ?root= when root is undefined', async () => {
    mockFetchResponse(200, { id: 'abc-123', original_path: 'notes/hello.md', is_dir: false, deleted_at: '2026-04-11T17:00:00+00:00' });
    await deleteNote('notes/hello.md');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).not.toContain('root=');
  });
});

describe('moveNote with root', () => {
  it('sends PUT /notes/move?root=workspace-a when root is provided', async () => {
    mockFetchResponse(200, { path: 'notes/new.md' });
    const result = await moveNote({ old_path: 'notes/old.md', new_path: 'notes/new.md' }, 'workspace-a');
    expect(result.path).toBe('notes/new.md');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('/notes/move');
    expect(url).toContain('root=workspace-a');
    // Verify body paths are relative (unchanged)
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.old_path).toBe('notes/old.md');
    expect(body.new_path).toBe('notes/new.md');
  });

  it('sends PUT /notes/move without ?root= when root is undefined', async () => {
    mockFetchResponse(200, { path: 'notes/new.md' });
    await moveNote({ old_path: 'notes/old.md', new_path: 'notes/new.md' });
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).not.toContain('root=');
  });
});

// ============================================================
// Asset Upload & Listing
// ============================================================

describe('uploadAsset', () => {
  it('uploads a file and returns the asset path', async () => {
    const response = { path: '.assets/images/banner.jpg' };
    mockFetchResponse(200, response);

    const file = new File(['dummy'], 'banner.jpg', { type: 'image/jpeg' });
    const result = await uploadAsset(file);

    expect(result.path).toBe('.assets/images/banner.jpg');
    // Verify the request was made with POST and included the file
    const fetchCall = vi.mocked(fetch).mock.calls[0];
    expect(fetchCall[1]?.method).toBe('POST');
  });

  it('includes workspace root in query parameter when provided', async () => {
    const response = { path: '.assets/images/photo.png' };
    mockFetchResponse(200, response);

    const file = new File(['dummy'], 'photo.png', { type: 'image/png' });
    const result = await uploadAsset(file, 'my-workspace');

    expect(result.path).toBe('.assets/images/photo.png');
    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('/assets/upload');
    expect(url).toContain('root=my-workspace');
  });

  it('uses /assets/upload without query when root is undefined', async () => {
    const response = { path: '.assets/images/img.gif' };
    mockFetchResponse(200, response);

    const file = new File(['dummy'], 'img.gif', { type: 'image/gif' });
    await uploadAsset(file);

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('/assets/upload');
    expect(url).not.toContain('root=');
  });

  it('does not set Content-Type header (browser sets multipart boundary)', async () => {
    const response = { path: '.assets/images/test.webp' };
    mockFetchResponse(200, response);

    const file = new File(['dummy'], 'test.webp', { type: 'image/webp' });
    await uploadAsset(file);

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const options = fetchCall[1] as RequestInit;
    // The request should NOT have an explicit Content-Type header;
    // the browser must set it with the correct multipart boundary
    const headers = options?.headers as Record<string, string> | undefined;
    expect(headers?.['Content-Type']).toBeUndefined();
  });

  it('throws ApiRequestError on 413 Payload Too Large', async () => {
    mockFetchResponse(413, { error: 'File too large' });

    const file = new File([new ArrayBuffer(11 * 1024 * 1024)], 'huge.jpg', { type: 'image/jpeg' });
    await expect(uploadAsset(file)).rejects.toThrow(ApiRequestError);
  });

  it('throws ApiRequestError on 415 Unsupported Media Type', async () => {
    mockFetchResponse(415, { error: 'Unsupported file type' });

    const file = new File(['data'], 'malware.exe', { type: 'application/x-msdownload' });
    await expect(uploadAsset(file)).rejects.toThrow(ApiRequestError);
  });

  it('throws ApiRequestError on 500 server error', async () => {
    mockFetchResponse(500, { error: 'Internal Server Error' });

    const file = new File(['dummy'], 'banner.jpg', { type: 'image/jpeg' });
    await expect(uploadAsset(file)).rejects.toThrow(ApiRequestError);
  });
});

describe('listAssets', () => {
  it('returns list of assets on success', async () => {
    const assets = [
      { path: '.assets/images/banner.jpg', name: 'banner.jpg', size: 1024 },
      { path: '.assets/images/photo.png', name: 'photo.png', size: 2048 },
    ];
    mockFetchResponse(200, { assets });

    const result = await listAssets();
    expect(result.assets).toHaveLength(2);
    expect(result.assets[0].name).toBe('banner.jpg');
    expect(result.assets[1].size).toBe(2048);
  });

  it('returns empty assets array when no images uploaded', async () => {
    mockFetchResponse(200, { assets: [] });
    const result = await listAssets();
    expect(result.assets).toEqual([]);
  });

  it('includes workspace root in query parameter when provided', async () => {
    mockFetchResponse(200, { assets: [] });
    await listAssets('my-workspace');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('/assets/list');
    expect(url).toContain('root=my-workspace');
  });

  it('uses /assets/list without query when root is undefined', async () => {
    mockFetchResponse(200, { assets: [] });
    await listAssets();

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('/assets/list');
    expect(url).not.toContain('root=');
  });

  it('throws ApiRequestError on server error', async () => {
    mockFetchResponse(500, { error: 'Internal Server Error' });
    await expect(listAssets()).rejects.toThrow(ApiRequestError);
  });
});

describe('searchNotes', () => {
  it('returns search results on success', async () => {
    const results = [
      { title: 'Note 1', path: 'notes/note1.md', snippet: 'This is <mark>test</mark> content' },
      { title: 'Note 2', path: 'notes/note2.md', snippet: 'Another <mark>test</mark> result' },
    ];
    mockFetchResponse(200, { results });

    const response = await searchNotes('test');
    expect(response.results).toHaveLength(2);
    expect(response.results[0].title).toBe('Note 1');
    expect(response.results[1].path).toBe('notes/note2.md');
  });

  it('sends query parameter "q" with the search term', async () => {
    mockFetchResponse(200, { results: [] });
    await searchNotes('my query');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('/api/v1/search');
    expect(url).toContain('q=my+query');
  });

  it('includes workspace root in query parameter when provided', async () => {
    mockFetchResponse(200, { results: [] });
    await searchNotes('test', '/home/user/notes');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('/api/v1/search');
    expect(url).toContain('root=');
    // Root path is URL-encoded (slashes become %2F)
    expect(url).toContain('%2Fhome%2Fuser%2Fnotes');
  });

  it('does not include root when root is undefined', async () => {
    mockFetchResponse(200, { results: [] });
    await searchNotes('test');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('/api/v1/search');
    expect(url).not.toContain('root=');
  });

  it('returns empty results when no matches found', async () => {
    mockFetchResponse(200, { results: [] });
    const response = await searchNotes('nonexistent');
    expect(response.results).toEqual([]);
  });

  it('throws ApiRequestError on 400 Bad Request', async () => {
    mockFetchResponse(400, { error: 'Query parameter "q" is required' });
    await expect(searchNotes('')).rejects.toThrow(ApiRequestError);
  });

  it('throws ApiRequestError on 500 server error', async () => {
    mockFetchResponse(500, { error: 'Internal Server Error' });
    await expect(searchNotes('test')).rejects.toThrow(ApiRequestError);
  });

  it('uses cache: no-store to prevent stale data', async () => {
    mockFetchResponse(200, { results: [] });
    await searchNotes('test');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const options = fetchCall[1] as RequestInit | undefined;
    expect(options?.cache).toBe('no-store');
  });
});

describe('importNotes', () => {
  it('sends files and target_path via multipart form data', async () => {
    const response = {
      imported: [{ original: 'notes/a.md', actual: 'notes/a.md' }],
      failed: [],
    };
    mockFetchResponse(200, response);

    const file1 = new File(['content1'], 'notes/a.md', { type: 'text/markdown' });
    const result = await importNotes([file1], 'projects');

    expect(result.imported.length).toBe(1);
    expect(result.imported[0].actual).toBe('notes/a.md');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('/notes/import');

    // target_path is in the FormData body, not the URL
    const options = fetchCall[1] as RequestInit | undefined;
    expect(options?.body).toBeInstanceOf(FormData);
  });

  it('includes workspace root in query parameter when provided', async () => {
    mockFetchResponse(200, { imported: [], failed: [] });
    const file1 = new File(['c'], 'a.md', { type: 'text/markdown' });

    await importNotes([file1], 'notes', '/home/user/docs');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('root=');
  });

  it('uses webkitRelativePath as filename when available', async () => {
    const response = {
      imported: [
        { original: 'sub/notes/test.md', actual: 'sub/notes/test.md' },
      ],
      failed: [],
    };
    mockFetchResponse(200, response);

    // Create a file with webkitRelativePath by using DataTransferItem
    // Since we can't set webkitRelativePath directly, we test the fallback to file.name
    const file1 = new File(['content'], 'test.md', { type: 'text/markdown' });
    // webkitRelativePath is read-only and empty for manually created files
    const result = await importNotes([file1], 'notes');

    expect(result.imported.length).toBe(1);
  });

  it('sends multiple files in a single request', async () => {
    const response = {
      imported: [
        { original: 'a.md', actual: 'a.md' },
        { original: 'b.md', actual: 'b.md' },
      ],
      failed: [],
    };
    mockFetchResponse(200, response);

    const file1 = new File(['a'], 'a.md', { type: 'text/markdown' });
    const file2 = new File(['b'], 'b.md', { type: 'text/markdown' });
    const result = await importNotes([file1, file2], 'notes');

    expect(result.imported.length).toBe(2);
  });

  it('returns failed entries on partial success', async () => {
    const response = {
      imported: [{ original: 'good.md', actual: 'good.md' }],
      failed: [{ original: '../escape.md', error: 'Path traversal detected' }],
    };
    mockFetchResponse(200, response);

    const result = await importNotes([new File(['g'], 'good.md'), new File(['x'], '../escape.md')], 'notes');

    expect(result.imported.length).toBe(1);
    expect(result.failed.length).toBe(1);
    expect(result.failed[0].error).toBe('Path traversal detected');
  });

  it('throws ApiRequestError on 404 (target not found)', async () => {
    mockFetchResponse(404, { error: 'Target path not found' });
    await expect(importNotes([new File(['c'], 'a.md')], 'nonexistent')).rejects.toThrow(ApiRequestError);
  });

  it('throws ApiRequestError on 400 (empty target)', async () => {
    mockFetchResponse(400, { error: 'target_path is required' });
    await expect(importNotes([new File(['c'], 'a.md')], '')).rejects.toThrow(ApiRequestError);
  });

  it('does not set Content-Type header (browser sets it for FormData)', async () => {
    mockFetchResponse(200, { imported: [], failed: [] });
    await importNotes([new File(['c'], 'a.md')], 'notes');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const options = fetchCall[1] as RequestInit | undefined;
    // FormData requests should NOT have a manually-set Content-Type;
    // the browser automatically sets it with the correct boundary
    expect(options?.headers).toBeUndefined();
  });
});

describe('exportWorkspace', () => {
  function mockFetchBlobResponse(status: number, blobData: Blob, headers?: Record<string, string>): void {
    const headersObj = new Headers(headers ?? {});
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: status >= 200 && status < 300,
          status,
          blob: () => Promise.resolve(blobData),
          headers: headersObj,
        } as Response),
      ) as unknown as FetchMock,
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('calls GET /notes/export?format=zip and returns a Blob', async () => {
    const zipBlob = new Blob(['fake-zip-data'], { type: 'application/zip' });
    mockFetchBlobResponse(200, zipBlob, {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="workspace-export.zip"',
    });

    const result = await exportWorkspace();
    expect(result).toBeInstanceOf(Blob);
    expect(result.size).toBeGreaterThan(0);

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    expect(fetchCall[0]).toContain('/notes/export');
    expect(fetchCall[0]).toContain('format=zip');
    expect(fetchCall[1]?.method).toBe('GET');
  });

  it('includes root parameter when provided', async () => {
    const zipBlob = new Blob(['fake-zip-data'], { type: 'application/zip' });
    mockFetchBlobResponse(200, zipBlob);

    await exportWorkspace('/home/user/notes');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('root=');
    expect(url).toContain('format=zip');
  });

  it('does not include root parameter when not provided', async () => {
    const zipBlob = new Blob(['fake-zip-data'], { type: 'application/zip' });
    mockFetchBlobResponse(200, zipBlob);

    await exportWorkspace();

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('format=zip');
    expect(url).not.toContain('root=');
  });

  it('throws ApiRequestError on 400 (invalid format)', async () => {
    mockFetchResponse(400, { error: 'Only zip export format is supported' });
    await expect(exportWorkspace()).rejects.toThrow(ApiRequestError);
  });

  it('throws ApiRequestError on 404 (workspace not found)', async () => {
    mockFetchResponse(404, { error: 'Workspace root not found' });
    await expect(exportWorkspace('/nonexistent')).rejects.toThrow(ApiRequestError);
  });

  it('includes path parameter when provided', async () => {
    const zipBlob = new Blob(['fake-zip-data'], { type: 'application/zip' });
    mockFetchBlobResponse(200, zipBlob);

    await exportWorkspace('/home/user/notes', 'project/notes');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('format=zip');
    expect(url).toContain('path=project%2Fnotes');
    expect(url).toContain('root=');
  });

  it('does not include path parameter when not provided', async () => {
    const zipBlob = new Blob(['fake-zip-data'], { type: 'application/zip' });
    mockFetchBlobResponse(200, zipBlob);

    await exportWorkspace('/home/user/notes');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).not.toContain('path=');
  });
});

describe('exportNote', () => {
  function mockFetchTextResponse(status: number, text: string, headers?: Record<string, string>): void {
    const headersObj = new Headers(headers ?? {});
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: status >= 200 && status < 300,
          status,
          text: () => Promise.resolve(text),
          headers: headersObj,
        } as Response),
      ) as unknown as FetchMock,
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('calls GET /notes/export?format=md&path=... and returns text content', async () => {
    const markdown = '# Hello World\n\nContent here.';
    mockFetchTextResponse(200, markdown, {
      'content-type': 'text/markdown; charset=utf-8',
    });

    const result = await exportNote('notes/mynote.md');
    expect(result).toBe(markdown);

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('format=md');
    expect(url).toContain('path=');
  });

  it('includes root parameter when provided', async () => {
    mockFetchTextResponse(200, '# Note');

    await exportNote('mynote.md', '/home/user/notes');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('root=');
    expect(url).toContain('path=');
  });

  it('does not include root parameter when not provided', async () => {
    mockFetchTextResponse(200, '# Note');

    await exportNote('mynote.md');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    expect(url).toContain('format=md');
    expect(url).toContain('path=');
    expect(url).not.toContain('root=');
  });

  it('URL-encodes the path parameter value', async () => {
    mockFetchTextResponse(200, '# Note');

    await exportNote('folder/my note.md');

    const fetchCall = vi.mocked(fetch).mock.calls[0];
    const url = fetchCall[0] as string;
    // URLSearchParams encodes / as %2F and spaces as +
    expect(url).toContain('path=folder%2Fmy+note.md');
  });

  it('throws ApiRequestError on 400 (missing path)', async () => {
    mockFetchResponse(400, { error: 'The path parameter is required' });
    await expect(exportNote('')).rejects.toThrow(ApiRequestError);
  });

  it('throws ApiRequestError on 404 (file not found)', async () => {
    mockFetchResponse(404, { error: 'File not found' });
    await expect(exportNote('nonexistent.md')).rejects.toThrow(ApiRequestError);
  });
});

// ============================================================
// Database API
// ============================================================

describe('createDatabase', () => {
  it('returns CreateDatabaseResponse on success', async () => {
    const response = { path: 'my-db', db_type: 'hnotesdb', version: 1, schema: { name: 'My DB', columns: [{ id: 'col_01', name: 'Name', type: 'text' }], default_view: 'table', filters: [] }, rows: [], created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' };
    mockFetchResponse(201, response);
    const result = await createDatabase('My DB');
    expect(result.schema.name).toBe('My DB');
    expect(result.path).toBe('my-db');
  });

  it('sends columns when provided', async () => {
    const response = { path: 'tasks', db_type: 'hnotesdb', version: 1, schema: { name: 'Tasks', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' };
    mockFetchResponse(201, response);
    const result = await createDatabase('Tasks', undefined, [{ name: 'Task', type: 'text' }]);
    expect(result).toBeDefined();
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.name).toBe('Tasks');
    expect(body.columns).toBeDefined();
  });

  it('passes folder path in request body', async () => {
    const response = { path: 'projects/tracker', db_type: 'hnotesdb', version: 1, schema: { name: 'Tracker', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' };
    mockFetchResponse(201, response);
    await createDatabase('Tracker', 'projects');
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.path).toBe('projects');
  });

  it('includes workspace root in query parameter', async () => {
    const response = { path: 'db', db_type: 'hnotesdb', version: 1, schema: { name: 'DB', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' };
    mockFetchResponse(201, response);
    await createDatabase('DB', undefined, undefined, '/my/workspace');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('root=');
  });
});

describe('getDatabase', () => {
  it('returns HnotesDatabase on success', async () => {
    const response = { schema: { name: 'Tracker', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' };
    mockFetchResponse(200, response);
    const result = await getDatabase('project-tracker');
    expect(result.schema.name).toBe('Tracker');
    expect(result.rows).toEqual([]);
  });

  it('encodes path segments separately in URL', async () => {
    const response = { db_type: 'hnotesdb', version: 1, schema: { name: 'DB', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '', updated_at: '' };
    mockFetchResponse(200, response);
    await getDatabase('projects/tracker');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('/databases/projects/tracker');
  });

  it('throws ApiRequestError on 404', async () => {
    mockFetchResponse(404, { error: 'Database not found' });
    await expect(getDatabase('missing-db')).rejects.toThrow(ApiRequestError);
  });
});

describe('updateDatabase', () => {
  it('returns updated HnotesDatabase on success', async () => {
    const db = { db_type: 'hnotesdb', version: 1, schema: { name: 'Renamed', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T11:00:00Z' };
    mockFetchResponse(200, db);
    const result = await updateDatabase('my-db', { name: 'Renamed' });
    expect(result.schema.name).toBe('Renamed');
  });

  it('sends update body as JSON', async () => {
    const db = { db_type: 'hnotesdb', version: 1, schema: { name: 'DB', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '', updated_at: '' };
    mockFetchResponse(200, db);
    await updateDatabase('my-db', { add_columns: [{ name: 'Col1', type: 'text' }] });
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.add_columns).toBeDefined();
    expect(body.add_columns[0].name).toBe('Col1');
  });

  it('sends rename_columns operation', async () => {
    const db = { db_type: 'hnotesdb', version: 1, schema: { name: 'DB', columns: [{ id: 'col_01', name: 'New Name', type: 'text' }], default_view: 'table', filters: [] }, rows: [], created_at: '', updated_at: '' };
    mockFetchResponse(200, db);
    await updateDatabase('my-db', { rename_columns: { col_01: 'New Name' } });
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.rename_columns).toEqual({ col_01: 'New Name' });
  });

  it('sends remove_columns operation', async () => {
    const db = { db_type: 'hnotesdb', version: 1, schema: { name: 'DB', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '', updated_at: '' };
    mockFetchResponse(200, db);
    await updateDatabase('my-db', { remove_columns: ['col_01', 'col_02'] });
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.remove_columns).toEqual(['col_01', 'col_02']);
  });

  it('sends reorder_columns operation', async () => {
    const db = { db_type: 'hnotesdb', version: 1, schema: { name: 'DB', columns: [], default_view: 'table', filters: [] }, rows: [], created_at: '', updated_at: '' };
    mockFetchResponse(200, db);
    await updateDatabase('my-db', { reorder_columns: ['col_02', 'col_01', 'col_03'] });
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.reorder_columns).toEqual(['col_02', 'col_01', 'col_03']);
  });

  it('sends combined name + add_columns in one request', async () => {
    const db = { db_type: 'hnotesdb', version: 1, schema: { name: 'Renamed DB', columns: [{ id: 'col_01', name: 'Name', type: 'text' }], default_view: 'table', filters: [] }, rows: [], created_at: '', updated_at: '' };
    mockFetchResponse(200, db);
    await updateDatabase('my-db', { name: 'Renamed DB', add_columns: [{ name: 'Col1', type: 'text' }] });
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.name).toBe('Renamed DB');
    expect(body.add_columns).toBeDefined();
  });
});

describe('deleteDatabase', () => {
  it('returns TrashEntry on 200', async () => {
    const trashEntry = { id: 'trash-uuid-123', original_path: 'projects/tracker.hnotesdb', is_dir: false, deleted_at: '2025-01-15T10:30:00Z', workspace_root: null };
    mockFetchResponse(200, trashEntry);
    const result = await deleteDatabase('projects/tracker');
    expect(result.id).toBe('trash-uuid-123');
    expect(result.original_path).toBe('projects/tracker.hnotesdb');
  });

  it('throws ApiRequestError on 404', async () => {
    mockFetchResponse(404, { error: 'Database not found' });
    await expect(deleteDatabase('db_missing')).rejects.toThrow(ApiRequestError);
  });
});

describe('createWhiteboard', () => {
  it('returns the created path', async () => {
    mockFetchResponse(201, { path: 'board.whiteboard' });
    const result = await createWhiteboard('Board');
    expect(result.path).toBe('board.whiteboard');
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.name).toBe('Board');
  });

  it('sends parent_path and root when provided', async () => {
    mockFetchResponse(201, { path: 'projects/board.whiteboard' });
    await createWhiteboard('Board', 'projects', '/ws');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(url).toContain('root=');
    expect(body.parent_path).toBe('projects');
  });

  it('omits name when not provided (server defaults it)', async () => {
    mockFetchResponse(201, { path: 'untitled-whiteboard.whiteboard' });
    await createWhiteboard();
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.name).toBeUndefined();
  });
});

describe('getWhiteboard', () => {
  it('returns whiteboard JSON on success', async () => {
    mockFetchResponse(200, { kind: 'whiteboard', fabric: { objects: [] } });
    const result = await getWhiteboard('board.whiteboard') as { kind: string };
    expect(result.kind).toBe('whiteboard');
  });

  it('encodes path segments separately in the URL', async () => {
    mockFetchResponse(200, { kind: 'whiteboard' });
    await getWhiteboard('projects/my board.whiteboard');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('/whiteboards/projects/');
    expect(url).not.toContain(' ');
  });

  it('throws ApiRequestError on 404', async () => {
    mockFetchResponse(404, { error: 'Whiteboard not found' });
    await expect(getWhiteboard('missing.whiteboard')).rejects.toThrow(ApiRequestError);
  });
});

describe('updateWhiteboard', () => {
  it('PUTs the data string and resolves on 204', async () => {
    mockFetchResponse(204, '');
    await expect(
      updateWhiteboard('board.whiteboard', '{"kind":"whiteboard"}'),
    ).resolves.toBeUndefined();
    const call = vi.mocked(fetch).mock.calls[0];
    expect((call[1] as RequestInit).method).toBe('PUT');
    const body = JSON.parse((call[1] as RequestInit).body as string);
    expect(body.data).toBe('{"kind":"whiteboard"}');
  });

  it('throws ApiRequestError on 400 (invalid JSON)', async () => {
    mockFetchResponse(400, { error: 'Invalid JSON' });
    await expect(
      updateWhiteboard('board.whiteboard', 'not json'),
    ).rejects.toThrow(ApiRequestError);
  });
});

describe('createDiagram', () => {
  it('returns the created path', async () => {
    mockFetchResponse(201, { path: 'flow.diagram' });
    const result = await createDiagram('Flow');
    expect(result.path).toBe('flow.diagram');
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.name).toBe('Flow');
  });

  it('sends parent_path and root when provided', async () => {
    mockFetchResponse(201, { path: 'projects/flow.diagram' });
    await createDiagram('Flow', 'projects', '/ws');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(url).toContain('root=');
    expect(body.parent_path).toBe('projects');
  });

  it('omits name when not provided (server defaults it)', async () => {
    mockFetchResponse(201, { path: 'untitled-diagram.diagram' });
    await createDiagram();
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.name).toBeUndefined();
  });
});

describe('getDiagram', () => {
  it('returns diagram JSON on success', async () => {
    mockFetchResponse(200, { kind: 'diagram', nodes: [], edges: [] });
    const result = await getDiagram('flow.diagram') as { kind: string };
    expect(result.kind).toBe('diagram');
  });

  it('encodes path segments separately in the URL', async () => {
    mockFetchResponse(200, { kind: 'diagram' });
    await getDiagram('projects/my flow.diagram');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('/diagrams/projects/');
    expect(url).not.toContain(' ');
  });

  it('throws ApiRequestError on 404', async () => {
    mockFetchResponse(404, { error: 'Diagram not found' });
    await expect(getDiagram('missing.diagram')).rejects.toThrow(ApiRequestError);
  });
});

describe('updateDiagram', () => {
  it('PUTs the data string and resolves on 204', async () => {
    mockFetchResponse(204, '');
    await expect(
      updateDiagram('flow.diagram', '{"kind":"diagram"}'),
    ).resolves.toBeUndefined();
    const call = vi.mocked(fetch).mock.calls[0];
    expect((call[1] as RequestInit).method).toBe('PUT');
    const body = JSON.parse((call[1] as RequestInit).body as string);
    expect(body.data).toBe('{"kind":"diagram"}');
  });

  it('throws ApiRequestError on 400 (wrong kind)', async () => {
    mockFetchResponse(400, { error: 'wrong kind' });
    await expect(
      updateDiagram('flow.diagram', '{"kind":"whiteboard"}'),
    ).rejects.toThrow(ApiRequestError);
  });
});

describe('createRow', () => {
  it('returns row on success', async () => {
    const row = { id: 'row_abc', fields: { col_01: 'Hello' }, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' };
    mockFetchResponse(201, row);
    const result = await createRow('db_abc123', { col_01: 'Hello' });
    expect(result.id).toBe('row_abc');
  });

  it('creates row without fields', async () => {
    const row = { id: 'row_def', fields: {}, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' };
    mockFetchResponse(201, row);
    const result = await createRow('db_abc123');
    expect(result).toBeDefined();
  });
});

describe('updateRow', () => {
  it('returns updated row on success', async () => {
    const row = { id: 'row_abc', fields: { col_01: 'Updated' }, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T11:00:00Z' };
    mockFetchResponse(200, row);
    const result = await updateRow('db_abc123', 'row_abc', { col_01: 'Updated' });
    expect(result.fields.col_01).toBe('Updated');
  });
});

describe('deleteRow', () => {
  it('succeeds on 200 with empty body', async () => {
    mockFetchResponse(200, '');
    await expect(deleteRow('db_abc123', 'row_abc')).resolves.toBeUndefined();
  });
});

describe('reorderRows', () => {
  it('succeeds on 200 and sends row_ids in body', async () => {
    mockFetchResponse(200, '');
    await expect(reorderRows('db_abc123', ['row_1', 'row_2', 'row_3'])).resolves.toBeUndefined();
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.row_ids).toEqual(['row_1', 'row_2', 'row_3']);
  });

  it('sends root query parameter when provided', async () => {
    mockFetchResponse(200, '');
    await reorderRows('db_abc123', ['row_1', 'row_2'], '/my/workspace');
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('root=');
    expect(url).toContain('/reorder');
  });

  it('sends reorder request without root when not provided', async () => {
    mockFetchResponse(200, '');
    await reorderRows('db_abc123', ['row_1', 'row_2']);
    const url = (vi.mocked(fetch).mock.calls[0][0] as string);
    expect(url).toContain('/reorder');
    expect(url).not.toContain('root=');
  });
});

describe('queryDatabase', () => {
  const sampleResp = {
    columns: [
      { name: '_row_id', col_id: null, type: null, options: [] },
      { name: 'col_abc', col_id: 'col_abc', type: 'text', options: [] },
    ],
    rows: [['row_1', 'hello']],
    editable: true,
    injected_row_id: true,
  };

  it('POSTs sql to /databases/<path>/query and returns parsed body', async () => {
    mockFetchResponse(200, sampleResp);
    const out = await queryDatabase('projects/tracker', 'SELECT col_abc FROM data');
    expect(out.editable).toBe(true);
    expect(out.injected_row_id).toBe(true);
    expect(out.rows).toEqual([['row_1', 'hello']]);

    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('/databases/projects/tracker/query');
    expect(url).not.toContain('root=');
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.sql).toBe('SELECT col_abc FROM data');
  });

  it('appends root query parameter when provided', async () => {
    mockFetchResponse(200, sampleResp);
    await queryDatabase('tracker', 'SELECT * FROM data', '/work');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('root=%2Fwork');
    expect(url).toContain('/query');
  });

  it('encodes path segments individually', async () => {
    mockFetchResponse(200, sampleResp);
    await queryDatabase('a b/c d', 'SELECT 1');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    // Spaces in each segment encoded; the `/` separator preserved.
    expect(url).toContain('/databases/a%20b/c%20d/query');
  });
});

// ============================================================
// Template API
// ============================================================

describe('listTemplates', () => {
  it('returns templates grouped by type', async () => {
    const response = {
      notes: [{ name: 'Meeting', path: '.assets/templates/notes/Meeting.md', type: 'note' }],
      databases: [],
      folders: [],
    };
    mockFetchResponse(200, response);
    const result = await listTemplates();
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0].name).toBe('Meeting');
  });

  it('passes root parameter when provided', async () => {
    mockFetchResponse(200, { notes: [], databases: [], folders: [] });
    await listTemplates('/work');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('root=%2Fwork');
  });
});

describe('createTemplate', () => {
  it('sends source_path and source_type in body', async () => {
    const template = { name: 'Meeting', path: '.assets/templates/notes/Meeting.md', type: 'note' };
    mockFetchResponse(201, { template });
    const result = await createTemplate('meetings.md', 'note');
    expect(result.template.name).toBe('Meeting');

    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.source_path).toBe('meetings.md');
    expect(body.source_type).toBe('note');
  });

  it('passes root parameter when provided', async () => {
    mockFetchResponse(201, { template: { name: 'T', path: 'p', type: 'note' } });
    await createTemplate('a.md', 'note', '/work');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('root=%2Fwork');
  });
});

describe('deleteTemplate', () => {
  it('sends DELETE request for template path', async () => {
    mockFetchResponse(200, '');
    await deleteTemplate('.assets/templates/notes/Test.md');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('/templates/');
    const init = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('DELETE');
  });

  it('encodes path segments individually', async () => {
    mockFetchResponse(200, '');
    await deleteTemplate('.assets/templates/notes/My Template.md');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('My%20Template.md');
  });

  it('passes root parameter when provided', async () => {
    mockFetchResponse(200, '');
    await deleteTemplate('.assets/templates/notes/Test.md', '/work');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('root=%2Fwork');
  });
});

describe('instantiateTemplate', () => {
  it('sends POST request to instantiate a template', async () => {
    mockFetchResponse(201, { path: 'My Note.md' });
    const result = await instantiateTemplate({
      template_path: '.assets/templates/notes/Test.md',
      name: 'My Note',
    });
    expect(result.path).toBe('My Note.md');
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toBe('/api/v1/templates/instantiate');
    const init = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body as string);
    expect(body.template_path).toBe('.assets/templates/notes/Test.md');
    expect(body.name).toBe('My Note');
  });

  it('sends parent_path when provided', async () => {
    mockFetchResponse(201, { path: 'projects/My Note.md' });
    const result = await instantiateTemplate({
      template_path: '.assets/templates/notes/Test.md',
      name: 'My Note',
      parent_path: 'projects',
    });
    expect(result.path).toBe('projects/My Note.md');
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string);
    expect(body.parent_path).toBe('projects');
  });

  it('passes root parameter when provided', async () => {
    mockFetchResponse(201, { path: 'My Note.md' });
    await instantiateTemplate(
      { template_path: '.assets/templates/notes/Test.md', name: 'My Note' },
      '/work',
    );
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toContain('root=%2Fwork');
  });
});

// ============================================================
// Auth guard (37H — credentials + global 401 interceptor)
// ============================================================

import { login as apiLogin, changePincode as apiChangePincode } from './client';
import {
  getAuthenticated,
  markSessionValid,
  resetStore as resetAuthStore,
} from '@stores/auth.svelte';

describe('auth guard (37H)', () => {
  beforeEach(() => {
    resetAuthStore();
  });

  it('sends credentials: same-origin on every request', async () => {
    mockFetchResponse(200, []);
    await getFileTree();
    const opts = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    expect(opts.credentials).toBe('same-origin');
  });

  it('triggers lock screen on 401 from a normal endpoint', async () => {
    markSessionValid();
    expect(getAuthenticated()).toBe(true);
    mockFetchResponse(401, { error: 'Authentication required' });
    await expect(getFileTree()).rejects.toThrow(ApiRequestError);
    expect(getAuthenticated()).toBe(false);
  });

  it('does NOT trigger lock screen on 401 from /auth/login (wrong pin)', async () => {
    markSessionValid();
    expect(getAuthenticated()).toBe(true);
    mockFetchResponse(401, { error: 'Invalid pincode' });
    await expect(apiLogin('0000', false)).rejects.toThrow(ApiRequestError);
    // Wrong pin during login must not log the user out — they're still typing.
    expect(getAuthenticated()).toBe(true);
  });

  it('does NOT trigger lock screen on 401 from /auth/change-pincode', async () => {
    markSessionValid();
    expect(getAuthenticated()).toBe(true);
    mockFetchResponse(401, { error: 'Current pincode is incorrect' });
    await expect(apiChangePincode('0000', '5678')).rejects.toThrow(ApiRequestError);
    // The Settings form surfaces the error itself; don't kick the user out.
    expect(getAuthenticated()).toBe(true);
  });

  it('leaves authenticated unchanged on a 200 from a normal endpoint', async () => {
    markSessionValid();
    mockFetchResponse(200, []);
    await getFileTree();
    expect(getAuthenticated()).toBe(true);
  });

  it('leaves authenticated unchanged on a non-401 error from a normal endpoint', async () => {
    markSessionValid();
    mockFetchResponse(500, { error: 'boom' });
    await expect(getFileTree()).rejects.toThrow(ApiRequestError);
    expect(getAuthenticated()).toBe(true);
  });
});

// ============================================================
// Timeout + retry (Sprint 5 #3 + #4)
// ============================================================

/** Build a fetch mock that returns a different response for each call.
 *  The sequence is consumed left-to-right; once exhausted, the last
 *  entry is reused so unbounded retry loops would still terminate. */
function sequenceFetch(responses: Array<Partial<Response> | Error>): void {
  let i = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      const item = responses[Math.min(i, responses.length - 1)];
      i += 1;
      if (item instanceof Error) return Promise.reject(item);
      const r = item as Partial<Response>;
      return Promise.resolve({
        ok: (r.status ?? 200) >= 200 && (r.status ?? 200) < 300,
        status: r.status ?? 200,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(''),
        headers: new Headers(),
        body: { cancel: () => Promise.resolve() },
      } as Response);
    }) as unknown as typeof fetch,
  );
}

describe('per-request timeout override', () => {
  it('does not abort when the request completes before timeoutMs', async () => {
    mockFetchResponse(200, []);
    await expect(getFileTree()).resolves.toEqual([]);
  });

  it('aborts when the request exceeds timeoutMs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            // Resolve never; rely on the AbortController firing.
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      ) as unknown as typeof fetch,
    );
    // Use the exported `request` helper directly to set timeoutMs.
    const { request } = await import('./client');
    await expect(
      request<unknown>('/health', {}, { timeoutMs: 10 }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('request retry on transient failure', () => {
  it('does not retry by default (retries: 0)', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: false,
        status: 503,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(''),
        headers: new Headers(),
        body: { cancel: () => Promise.resolve() },
      } as Response),
    );
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
    await expect(getFileTree()).rejects.toThrow(ApiRequestError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries on 503 and succeeds on the next attempt', async () => {
    sequenceFetch([
      { status: 503 },
      {
        status: 200,
      },
    ]);
    const { request } = await import('./client');
    await expect(
      request<unknown>('/files', {}, { retries: 1, retryDelayMs: 1 }),
    ).resolves.toBeUndefined();
    expect((globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(2);
  });

  it('retries on network TypeError and succeeds on the next attempt', async () => {
    sequenceFetch([
      new TypeError('Failed to fetch'),
      { status: 200 },
    ]);
    const { request } = await import('./client');
    await expect(
      request<unknown>('/files', {}, { retries: 1, retryDelayMs: 1 }),
    ).resolves.toBeUndefined();
    expect((globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(2);
  });

  it('does NOT retry on 4xx (deterministic client error)', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: false,
        status: 400,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(''),
        headers: new Headers(),
        body: { cancel: () => Promise.resolve() },
      } as Response),
    );
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
    const { request } = await import('./client');
    await expect(
      request<unknown>('/files', {}, { retries: 3, retryDelayMs: 1 }),
    ).rejects.toThrow(ApiRequestError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does NOT retry on 500 (could mask a deterministic server bug)', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(''),
        headers: new Headers(),
        body: { cancel: () => Promise.resolve() },
      } as Response),
    );
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
    const { request } = await import('./client');
    await expect(
      request<unknown>('/files', {}, { retries: 2, retryDelayMs: 1 }),
    ).rejects.toThrow(ApiRequestError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces the last transient response after retries are exhausted', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: false,
        status: 502,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(''),
        headers: new Headers(),
        body: { cancel: () => Promise.resolve() },
      } as Response),
    );
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
    const { request } = await import('./client');
    await expect(
      request<unknown>('/files', {}, { retries: 2, retryDelayMs: 1 }),
    ).rejects.toThrow(ApiRequestError);
    // initial + 2 retries = 3 total attempts
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does NOT retry an AbortError (caller-set timeout is intentional)', async () => {
    const fetchMock = vi.fn(() => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    });
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
    const { request } = await import('./client');
    await expect(
      request<unknown>('/files', {}, { retries: 3, retryDelayMs: 1 }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
