import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getWorkspaces,
  getActiveWorkspace,
  setActiveWorkspace,
  createWorkspace,
  updateWorkspace,
  deleteWorkspace,
} from './workspace';
import { ApiRequestError } from './client';

const fetchMock = vi.fn();

describe('workspace API client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  function mockResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
      headers: {
        get: (name: string) => headers?.[name] ?? null,
      },
    } as Response;
  }

  describe('getWorkspaces', () => {
    it('returns array of workspaces', async () => {
      const workspaces = [
        {
          id: 'ws-1',
          name: 'Personal',
          root_path: '/Documents',
          settings: { theme: 'dark' },
          created_at: 1713945600,
        },
        {
          id: 'ws-2',
          name: 'Work',
          root_path: '/Work',
          settings: {},
          created_at: 1713945700,
        },
      ];
      fetchMock.mockResolvedValueOnce(mockResponse(workspaces));
      const result = await getWorkspaces();
      expect(result).toEqual(workspaces);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/workspaces'),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it('returns empty array when no workspaces exist', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse([]));
      const result = await getWorkspaces();
      expect(result).toEqual([]);
    });

    it('throws ApiRequestError on server error', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Internal Server Error' }, 500));
      await expect(getWorkspaces()).rejects.toThrow(ApiRequestError);
    });
  });

  describe('getActiveWorkspace', () => {
    it('returns active workspace preference', async () => {
      const active = { workspace_id: 'ws-1' };
      fetchMock.mockResolvedValueOnce(mockResponse(active));
      const result = await getActiveWorkspace();
      expect(result).toEqual(active);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/workspaces/active'),
        expect.any(Object),
      );
    });

    it('returns null workspace_id when no preference set', async () => {
      const active = { workspace_id: null };
      fetchMock.mockResolvedValueOnce(mockResponse(active));
      const result = await getActiveWorkspace();
      expect(result).toEqual({ workspace_id: null });
    });

    it('throws ApiRequestError with status 404 when no active workspace', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Not found' }, 404));
      try {
        await getActiveWorkspace();
        expect.unreachable('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ApiRequestError);
        expect((err as ApiRequestError).status).toBe(404);
      }
    });
  });

  describe('setActiveWorkspace', () => {
    it('PUTs workspace ID to set active workspace', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(undefined, 204));
      await setActiveWorkspace('ws-1');
      const [, options] = fetchMock.mock.calls[0];
      expect(options).toMatchObject({
        method: 'PUT',
        body: JSON.stringify({ workspace_id: 'ws-1' }),
      });
    });

    it('sends correct URL', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(undefined, 204));
      await setActiveWorkspace('ws-1');
      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain('/workspaces/active');
    });

    it('sends Content-Type header', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(undefined, 204));
      await setActiveWorkspace('ws-1');
      const [, options] = fetchMock.mock.calls[0];
      expect(options.headers).toMatchObject({
        'Content-Type': 'application/json',
      });
    });

    it('throws ApiRequestError on 400 for invalid workspace_id', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Invalid workspace ID' }, 400));
      await expect(setActiveWorkspace('invalid-id')).rejects.toThrow(ApiRequestError);
    });
  });

  describe('createWorkspace', () => {
    it('sends POST /workspaces with name and root_path', async () => {
      const created = {
        id: 'ws-new',
        name: 'My Notes',
        root_path: 'my-notes',
        settings: {},
        created_at: 1713945800,
      };
      fetchMock.mockResolvedValueOnce(mockResponse(created, 201));
      const result = await createWorkspace('My Notes', 'my-notes');
      expect(result).toEqual(created);
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toContain('/workspaces');
      expect(options).toMatchObject({
        method: 'POST',
        body: JSON.stringify({ name: 'My Notes', root_path: 'my-notes' }),
      });
    });

    it('sends POST /workspaces with settings when provided', async () => {
      const created = {
        id: 'ws-new',
        name: 'My Notes',
        root_path: 'my-notes',
        settings: { theme: 'dark' },
        created_at: 1713945800,
      };
      fetchMock.mockResolvedValueOnce(mockResponse(created, 201));
      const result = await createWorkspace('My Notes', 'my-notes', { settings: { theme: 'dark' } });
      expect(result).toEqual(created);
      const [, options] = fetchMock.mock.calls[0];
      expect(options).toMatchObject({
        method: 'POST',
        body: JSON.stringify({ name: 'My Notes', root_path: 'my-notes', settings: { theme: 'dark' } }),
      });
    });

    it('sends Content-Type header', async () => {
      const created = {
        id: 'ws-new',
        name: 'My Notes',
        root_path: 'my-notes',
        settings: {},
        created_at: 1713945800,
      };
      fetchMock.mockResolvedValueOnce(mockResponse(created, 201));
      await createWorkspace('My Notes', 'my-notes');
      const [, options] = fetchMock.mock.calls[0];
      expect(options.headers).toMatchObject({
        'Content-Type': 'application/json',
      });
    });

    it('throws ApiRequestError on 400 for empty name', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Name cannot be empty' }, 400));
      await expect(createWorkspace('', 'path')).rejects.toThrow(ApiRequestError);
    });

    it('throws ApiRequestError on 409 for duplicate name', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Workspace name already exists' }, 409));
      await expect(createWorkspace('Personal', 'personal')).rejects.toThrow(ApiRequestError);
    });
  });

  describe('updateWorkspace', () => {
    it('sends PUT /workspaces/:id with partial update', async () => {
      const updated = {
        id: 'ws-1',
        name: 'Renamed',
        root_path: '/Documents',
        settings: {},
        created_at: 1713945600,
      };
      fetchMock.mockResolvedValueOnce(mockResponse(updated));
      const result = await updateWorkspace('ws-1', { name: 'Renamed' });
      expect(result).toEqual(updated);
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toContain('/workspaces/ws-1');
      expect(options).toMatchObject({
        method: 'PUT',
        body: JSON.stringify({ name: 'Renamed' }),
      });
    });

    it('sends PUT /workspaces/:id with URL-encoded id', async () => {
      const updated = {
        id: 'ws-special/id',
        name: 'Updated',
        root_path: '/path',
        settings: {},
        created_at: 1713945600,
      };
      fetchMock.mockResolvedValueOnce(mockResponse(updated));
      await updateWorkspace('ws-special/id', { name: 'Updated' });
      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain('/workspaces/ws-special%2Fid');
    });

    it('sends PUT with multiple fields', async () => {
      const updated = {
        id: 'ws-1',
        name: 'Renamed',
        root_path: '/new-path',
        settings: { theme: 'light' },
        created_at: 1713945600,
      };
      fetchMock.mockResolvedValueOnce(mockResponse(updated));
      const result = await updateWorkspace('ws-1', {
        name: 'Renamed',
        root_path: '/new-path',
        settings: { theme: 'light' },
      });
      expect(result).toEqual(updated);
      const [, options] = fetchMock.mock.calls[0];
      const body = JSON.parse(options.body as string);
      expect(body).toEqual({
        name: 'Renamed',
        root_path: '/new-path',
        settings: { theme: 'light' },
      });
    });

    it('sends Content-Type header', async () => {
      const updated = {
        id: 'ws-1',
        name: 'Renamed',
        root_path: '/Documents',
        settings: {},
        created_at: 1713945600,
      };
      fetchMock.mockResolvedValueOnce(mockResponse(updated));
      await updateWorkspace('ws-1', { name: 'Renamed' });
      const [, options] = fetchMock.mock.calls[0];
      expect(options.headers).toMatchObject({
        'Content-Type': 'application/json',
      });
    });

    it('throws ApiRequestError on 404 for non-existent workspace', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Workspace not found' }, 404));
      await expect(updateWorkspace('ws-missing', { name: 'X' })).rejects.toThrow(ApiRequestError);
    });

    it('throws ApiRequestError on 409 for duplicate name', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Workspace name already exists' }, 409));
      await expect(updateWorkspace('ws-1', { name: 'Personal' })).rejects.toThrow(ApiRequestError);
    });
  });

  describe('deleteWorkspace', () => {
    it('sends DELETE /workspaces/:id and resolves on 204', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(undefined, 204));
      await expect(deleteWorkspace('ws-1')).resolves.toBeUndefined();
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toContain('/workspaces/ws-1');
      expect(options).toMatchObject({ method: 'DELETE' });
    });

    it('sends DELETE with URL-encoded id', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(undefined, 204));
      await deleteWorkspace('ws-special/id');
      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain('/workspaces/ws-special%2Fid');
    });

    it('does not send Content-Type header (no body)', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(undefined, 204));
      await deleteWorkspace('ws-1');
      const [, options] = fetchMock.mock.calls[0];
      expect(options.headers).not.toHaveProperty('Content-Type');
    });

    it('throws ApiRequestError on 404 for non-existent workspace', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Workspace not found' }, 404));
      await expect(deleteWorkspace('ws-missing')).rejects.toThrow(ApiRequestError);
    });

    it('throws ApiRequestError on 400 for invalid id', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ error: 'Invalid workspace ID' }, 400));
      await expect(deleteWorkspace('')).rejects.toThrow(ApiRequestError);
    });
  });
});
