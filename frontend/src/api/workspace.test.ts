import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getWorkspaces, getActiveWorkspace, setActiveWorkspace } from './workspace';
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
});
