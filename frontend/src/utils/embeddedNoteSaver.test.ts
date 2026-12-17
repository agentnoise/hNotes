import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@api/client', () => ({
  getNote: vi.fn(),
  updateNote: vi.fn(),
}));

import { getNote, updateNote } from '@api/client';
import { createEmbeddedNoteSaver, type EmbedSaveStatus } from './embeddedNoteSaver';

const getMock = vi.mocked(getNote);
const updateMock = vi.mocked(updateNote);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  updateMock.mockResolvedValue({ path: 'Daily/x.md', modified: 200 });
});
afterEach(() => vi.useRealTimers());

function saver(over: Partial<Parameters<typeof createEmbeddedNoteSaver>[0]> = {}) {
  const statuses: EmbedSaveStatus[] = [];
  const create = vi.fn(async (_body: string): Promise<string | null> => 'Daily/x.md');
  const s = createEmbeddedNoteSaver({
    path: 'Daily/x.md',
    root: '/ws',
    exists: true,
    frontmatter: null,
    modified: 100,
    create,
    onStatus: (st) => statuses.push(st),
    delayMs: 50,
    ...over,
  });
  return { s, statuses, create };
}

describe('embeddedNoteSaver', () => {
  it('saves nothing until there is a change', async () => {
    const { s } = saver();
    await s.flush();
    expect(updateMock).not.toHaveBeenCalled();
    expect(s.getStatus()).toBe('idle');
  });

  it('debounces changes into one save with OCC', async () => {
    const { s, statuses } = saver();
    s.change('a');
    s.change('ab');
    await vi.advanceTimersByTimeAsync(60);
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock).toHaveBeenCalledWith('Daily/x.md', { content: 'ab', expected_modified: 100 }, '/ws');
    expect(statuses.at(-1)).toBe('saved');
  });

  it('puts the frontmatter back and uses the new modified time next', async () => {
    const { s } = saver({ frontmatter: '---\ntags: [daily]\n---' });
    s.change('body 1');
    await s.flush();
    s.change('body 2');
    await s.flush();
    expect(updateMock.mock.calls[0][1]).toEqual({ content: '---\ntags: [daily]\n---\nbody 1', expected_modified: 100 });
    expect(updateMock.mock.calls[1][1]).toEqual({ content: '---\ntags: [daily]\n---\nbody 2', expected_modified: 200 });
  });

  it('creates a missing note on the first save, then updates it', async () => {
    getMock.mockResolvedValue({ content: '---\nType: daily\n---\nfirst', modified: 150, banner: null });
    const { s, create } = saver({ exists: false, modified: null });
    s.change('first');
    await s.flush();
    expect(create).toHaveBeenCalledWith('first');
    expect(updateMock).not.toHaveBeenCalled();
    s.change('first, then more');
    await s.flush();
    expect(updateMock).toHaveBeenCalledWith(
      'Daily/x.md',
      { content: '---\nType: daily\n---\nfirst, then more', expected_modified: 150 },
      '/ws',
    );
  });

  it('stops on a conflict and ignores later edits', async () => {
    updateMock.mockRejectedValueOnce(Object.assign(new Error('conflict'), { status: 409 }));
    const { s } = saver();
    s.change('a');
    await s.flush();
    expect(s.getStatus()).toBe('conflict');
    s.change('b');
    await s.flush();
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the edit after a network error and retries on flush', async () => {
    updateMock.mockRejectedValueOnce(new Error('offline'));
    const { s } = saver();
    s.change('a');
    await s.flush();
    expect(s.getStatus()).toBe('error');
    await s.flush();
    expect(updateMock).toHaveBeenCalledTimes(2);
    expect(s.getStatus()).toBe('saved');
  });

  it('reports a failed create as an error', async () => {
    const { s, create } = saver({ exists: false });
    create.mockResolvedValueOnce(null);
    s.change('x');
    await s.flush();
    expect(s.getStatus()).toBe('error');
  });
});
