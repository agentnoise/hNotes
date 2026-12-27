import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/client', () => ({ getNote: vi.fn(), updateNote: vi.fn() }));

import { getNote, updateNote } from '@api/client';
import { changeNote, trackOpenNote } from './openNotes';

const getMock = vi.mocked(getNote);
const updateMock = vi.mocked(updateNote);

beforeEach(() => {
  vi.clearAllMocks();
  getMock.mockResolvedValue({ content: 'a', modified: 1, banner: null });
  updateMock.mockResolvedValue({ path: 'x.md', modified: 2 });
});

describe('changeNote', () => {
  it('saves what is being typed first, and shows the change after', async () => {
    const order: string[] = [];
    getMock.mockImplementation(async () => (order.push('read'), { content: 'a', modified: 1, banner: null }));
    updateMock.mockImplementation(async () => (order.push('write'), { path: 'x.md', modified: 2 }));
    const stop = trackOpenNote('x.md', {
      flush: async () => void order.push('flush'),
      reload: async () => void order.push('reload'),
    });
    expect(await changeNote('x.md', (c) => `${c}b`, '/ws')).toBe(true);
    expect(order).toEqual(['flush', 'read', 'write', 'reload']);
    expect(updateMock).toHaveBeenCalledWith('x.md', { content: 'ab', expected_modified: 1 }, '/ws');
    stop();
    await changeNote('x.md', (c) => c);
    expect(order).toHaveLength(6);
  });

  it('tries again when someone else saved in between', async () => {
    updateMock.mockRejectedValueOnce({ status: 409 });
    getMock.mockResolvedValueOnce({ content: 'a', modified: 1, banner: null });
    getMock.mockResolvedValueOnce({ content: 'theirs', modified: 5, banner: null });
    await changeNote('x.md', (c) => `${c}+`);
    expect(updateMock).toHaveBeenLastCalledWith('x.md', { content: 'theirs+', expected_modified: 5 }, undefined);
  });

  it('writes nothing when there is nothing to change', async () => {
    expect(await changeNote('x.md', () => null)).toBe(false);
    expect(updateMock).not.toHaveBeenCalled();
  });
});
