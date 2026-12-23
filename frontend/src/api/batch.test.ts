import { describe, it, expect, vi, beforeEach } from 'vitest';
import { batchTrash, batchMove } from './client';
import type { BatchTrashResponse, BatchMoveResponse } from '@app-types/index';

type FetchMock = typeof fetch;

function mockFetchResponse(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
        headers: new Headers(),
      } as Response),
    ) as unknown as FetchMock,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('batchTrash', () => {
  it('calls POST /batch/trash with paths', async () => {
    const response: BatchTrashResponse = {
      succeeded: ['a.md', 'b.md'],
      failed: [],
    };
    mockFetchResponse(200, response);

    const result = await batchTrash(['a.md', 'b.md']);

    expect(result).toEqual(response);
    expect(fetch).toHaveBeenCalledTimes(1);
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe('/api/v1/batch/trash');
    const opts = call[1];
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ paths: ['a.md', 'b.md'] });
  });

  it('sends root query param when root is provided', async () => {
    const response: BatchTrashResponse = {
      succeeded: ['projects/a.md'],
      failed: [],
    };
    mockFetchResponse(200, response);

    const result = await batchTrash(['projects/a.md'], 'projects');

    expect(result).toEqual(response);
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe('/api/v1/batch/trash?root=projects');
  });

  it('returns partial failures', async () => {
    const response: BatchTrashResponse = {
      succeeded: ['a.md'],
      failed: [{ path: 'c.md', error: 'not found' }],
    };
    mockFetchResponse(200, response);

    const result = await batchTrash(['a.md', 'c.md']);

    expect(result.succeeded).toEqual(['a.md']);
    expect(result.failed).toEqual([{ path: 'c.md', error: 'not found' }]);
  });

  it('throws on server error', async () => {
    mockFetchResponse(500, { error: 'Internal Server Error' });

    await expect(batchTrash(['a.md'])).rejects.toThrow();
  });
});

describe('batchMove', () => {
  it('calls POST /batch/move with paths and destination', async () => {
    const response: BatchMoveResponse = {
      succeeded: ['a.md', 'b.md'],
      failed: [],
      links_updated: [],
      links_broken: [],
    };
    mockFetchResponse(200, response);

    const result = await batchMove(['a.md', 'b.md'], 'archive');

    expect(result).toEqual(response);
    expect(fetch).toHaveBeenCalledTimes(1);
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe('/api/v1/batch/move');
    const opts = call[1];
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ paths: ['a.md', 'b.md'], destination: 'archive' });
  });

  it('sends root query param when root is provided', async () => {
    const response: BatchMoveResponse = {
      succeeded: ['projects/a.md'],
      failed: [],
      links_updated: [],
      links_broken: [],
    };
    mockFetchResponse(200, response);

    const result = await batchMove(['projects/a.md'], 'projects/archive', 'projects');

    expect(result).toEqual(response);
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe('/api/v1/batch/move?root=projects');
  });

  it('returns partial failures', async () => {
    const response: BatchMoveResponse = {
      succeeded: ['b.md'],
      failed: [{ path: 'a.md', error: 'circular move' }],
      links_updated: [],
      links_broken: [],
    };
    mockFetchResponse(200, response);

    const result = await batchMove(['a.md', 'b.md'], 'dest');

    expect(result.succeeded).toEqual(['b.md']);
    expect(result.failed).toEqual([{ path: 'a.md', error: 'circular move' }]);
  });

  it('throws on server error', async () => {
    mockFetchResponse(500, { error: 'Internal Server Error' });

    await expect(batchMove(['a.md'], 'dest')).rejects.toThrow();
  });
});