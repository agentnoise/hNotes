import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@api/workspaceConfig', () => ({
  getWorkspaceConfig: vi.fn(),
  putWorkspaceConfig: vi.fn(() => Promise.resolve()),
}));

import { getWorkspaceConfig, putWorkspaceConfig } from '@api/workspaceConfig';
import {
  registerConfigBinding,
  loadWorkspaceConfig,
  getConfigDoc,
  setConfigDoc,
  flushWorkspaceConfig,
  whenConfigLoaded,
  SAVE_DEBOUNCE_MS,
  resetStore,
  resetBindings,
} from './workspaceConfig.svelte';

const getMock = vi.mocked(getWorkspaceConfig);
const putMock = vi.mocked(putWorkspaceConfig);

function binding(name: string, legacy?: unknown) {
  const applied: unknown[] = [];
  const b = {
    name,
    apply: vi.fn((v: unknown) => applied.push(v)),
    readLegacy: legacy === undefined ? undefined : vi.fn(() => legacy),
  };
  return { b, applied };
}

beforeEach(() => {
  resetStore();
  resetBindings();
  getMock.mockReset();
  putMock.mockReset();
  putMock.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('workspaceConfig store', () => {
  it('applies the workspace document to its binding', async () => {
    const { b, applied } = binding('editor');
    registerConfigBinding(b);
    getMock.mockResolvedValueOnce({ editor: { dropCap: false } });
    await loadWorkspaceConfig('/ws/a');
    expect(getMock).toHaveBeenCalledWith('/ws/a');
    expect(applied.at(-1)).toEqual({ dropCap: false });
    expect(getConfigDoc('editor')).toEqual({ dropCap: false });
    expect(putMock).not.toHaveBeenCalled();
  });

  it('imports the legacy browser value when the workspace has no document', async () => {
    const { b, applied } = binding('ai-prompts', [{ id: 'p1' }]);
    registerConfigBinding(b);
    getMock.mockResolvedValueOnce({});
    await loadWorkspaceConfig('/ws/a');
    expect(applied.at(-1)).toEqual([{ id: 'p1' }]);
    expect(putMock).toHaveBeenCalledWith('ai-prompts', [{ id: 'p1' }], '/ws/a');
  });

  it('does not import over an existing workspace document', async () => {
    const { b, applied } = binding('ai-prompts', [{ id: 'legacy' }]);
    registerConfigBinding(b);
    getMock.mockResolvedValueOnce({ 'ai-prompts': [{ id: 'server' }] });
    await loadWorkspaceConfig('/ws/a');
    expect(applied.at(-1)).toEqual([{ id: 'server' }]);
    expect(putMock).not.toHaveBeenCalled();
  });

  it('applies undefined (defaults) when neither the workspace nor the browser has a value', async () => {
    const { b, applied } = binding('editor');
    registerConfigBinding(b);
    getMock.mockResolvedValueOnce({});
    await loadWorkspaceConfig('/ws/a');
    expect(applied.at(-1)).toBeUndefined();
    expect(putMock).not.toHaveBeenCalled();
  });

  it('applies defaults without fetching when there is no workspace', async () => {
    const { b, applied } = binding('editor', { dropCap: false });
    registerConfigBinding(b);
    await loadWorkspaceConfig(null);
    expect(getMock).not.toHaveBeenCalled();
    expect(applied.at(-1)).toBeUndefined();
    expect(putMock).not.toHaveBeenCalled();
  });

  it('a binding registered after load is applied immediately (with legacy import)', async () => {
    getMock.mockResolvedValueOnce({ editor: { dropCap: false } });
    await loadWorkspaceConfig('/ws/a');
    const late = binding('editor');
    registerConfigBinding(late.b);
    expect(late.applied).toEqual([{ dropCap: false }]);

    const lateLegacy = binding('whiteboard', { width: 3 });
    registerConfigBinding(lateLegacy.b);
    expect(lateLegacy.applied).toEqual([{ width: 3 }]);
    expect(putMock).toHaveBeenCalledWith('whiteboard', { width: 3 }, '/ws/a');
  });

  it('keeps current values and imports nothing when the load fails', async () => {
    const { b } = binding('ai-prompts', [{ id: 'p1' }]);
    registerConfigBinding(b);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    getMock.mockRejectedValueOnce(new Error('offline'));
    await loadWorkspaceConfig('/ws/a');
    expect(b.apply).not.toHaveBeenCalled();
    expect(putMock).not.toHaveBeenCalled();
  });

  it('ignores a load overtaken by a newer workspace switch', async () => {
    const { b, applied } = binding('editor');
    registerConfigBinding(b);
    let resolveA!: (v: Record<string, unknown>) => void;
    getMock.mockReturnValueOnce(new Promise((r) => { resolveA = r; }));
    getMock.mockResolvedValueOnce({ editor: { dropCap: true } });
    const a = loadWorkspaceConfig('/ws/a');
    await loadWorkspaceConfig('/ws/b');
    resolveA({ editor: { dropCap: false } });
    await a;
    expect(applied.at(-1)).toEqual({ dropCap: true });
    expect(getConfigDoc('editor')).toEqual({ dropCap: true });
  });

  it('debounces saves and writes to the workspace active when the change was made', async () => {
    vi.useFakeTimers();
    getMock.mockResolvedValueOnce({});
    await loadWorkspaceConfig('/ws/a');
    setConfigDoc('editor', { dropCap: false });
    setConfigDoc('editor', { dropCap: true });
    expect(getConfigDoc('editor')).toEqual({ dropCap: true });
    expect(putMock).not.toHaveBeenCalled();

    getMock.mockResolvedValueOnce({});
    await loadWorkspaceConfig('/ws/b'); // switch before the save fires
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(putMock).toHaveBeenCalledTimes(1);
    expect(putMock).toHaveBeenCalledWith('editor', { dropCap: true }, '/ws/a');
  });

  it('skips saving a value identical to the current document', async () => {
    getMock.mockResolvedValueOnce({ editor: { dropCap: false } });
    await loadWorkspaceConfig('/ws/a');
    setConfigDoc('editor', { dropCap: false });
    await flushWorkspaceConfig();
    expect(putMock).not.toHaveBeenCalled();
  });

  it('flushWorkspaceConfig writes pending saves immediately', async () => {
    vi.useFakeTimers();
    getMock.mockResolvedValueOnce({});
    await loadWorkspaceConfig('/ws/a');
    setConfigDoc('ai-actions', { summarize: { enabled: false } });
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenCalledWith('ai-actions', { summarize: { enabled: false } }, '/ws/a');
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(putMock).toHaveBeenCalledTimes(1);
  });

  it('whenConfigLoaded resolves once the current load settles', async () => {
    let resolve!: (v: Record<string, unknown>) => void;
    getMock.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    void loadWorkspaceConfig('/ws/a');
    let done = false;
    const w = whenConfigLoaded().then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    resolve({});
    await w;
    expect(done).toBe(true);
  });
});
