/**
 * Unit tests for the §63 custom AI prompt library (CRUD + persistence).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@api/workspaceConfig', () => ({
  getWorkspaceConfig: vi.fn(),
  putWorkspaceConfig: vi.fn(() => Promise.resolve()),
}));

import { getWorkspaceConfig, putWorkspaceConfig } from '@api/workspaceConfig';
import {
  loadWorkspaceConfig,
  flushWorkspaceConfig,
  resetStore as resetConfig,
} from './workspaceConfig.svelte';
import {
  getChatPrompts,
  getUsableChatPrompts,
  addChatPrompt,
  updateChatPrompt,
  deleteChatPrompt,
  resetChatPromptsToDefaults,
  resetStore,
} from './aiPrompts.svelte';

describe('aiPrompts', () => {
  beforeEach(() => {
    resetConfig();
    resetStore();
    vi.mocked(putWorkspaceConfig).mockClear();
  });

  it('loads the workspace\'s prompts and saves edits back to that workspace', async () => {
    vi.mocked(getWorkspaceConfig).mockResolvedValueOnce({
      'ai-prompts': [{ id: 'w1', label: 'Mine', prompt: 'Do it' }, { bogus: true }],
    });
    await loadWorkspaceConfig('/ws/a');
    expect(getChatPrompts()).toEqual([{ id: 'w1', label: 'Mine', prompt: 'Do it' }]);

    updateChatPrompt('w1', { label: 'Renamed' });
    await flushWorkspaceConfig();
    expect(putWorkspaceConfig).toHaveBeenCalledWith(
      'ai-prompts',
      [{ id: 'w1', label: 'Renamed', prompt: 'Do it' }],
      '/ws/a',
    );
  });

  it('falls back to the starter prompts in a workspace with none saved', async () => {
    vi.mocked(getWorkspaceConfig).mockResolvedValueOnce({ 'ai-prompts': [{ id: 'w1', label: 'x', prompt: 'y' }] });
    await loadWorkspaceConfig('/ws/a');
    vi.mocked(getWorkspaceConfig).mockResolvedValueOnce({});
    await loadWorkspaceConfig('/ws/b');
    expect(getChatPrompts().map((p) => p.id)).toContain('summarize');
  });

  it('seeds starter prompts', () => {
    const ids = getChatPrompts().map((p) => p.id);
    expect(ids).toContain('summarize');
    expect(ids).toContain('improve');
    expect(ids).toContain('explain');
  });

  it('adds a prompt with a generated id', () => {
    const before = getChatPrompts().length;
    const created = addChatPrompt('Translate', 'Translate the following to French.');
    expect(created.id).toBeTruthy();
    expect(getChatPrompts()).toHaveLength(before + 1);
    expect(getChatPrompts().at(-1)).toMatchObject({ label: 'Translate' });
  });

  it('updates a prompt', () => {
    updateChatPrompt('summarize', { label: 'TL;DR', prompt: 'One sentence only.' });
    const p = getChatPrompts().find((x) => x.id === 'summarize');
    expect(p?.label).toBe('TL;DR');
    expect(p?.prompt).toBe('One sentence only.');
  });

  it('deletes a prompt', () => {
    deleteChatPrompt('explain');
    expect(getChatPrompts().some((p) => p.id === 'explain')).toBe(false);
  });

  it('getUsableChatPrompts excludes blank label/prompt', () => {
    const created = addChatPrompt('', '');
    expect(getUsableChatPrompts().some((p) => p.id === created.id)).toBe(false);
    updateChatPrompt(created.id, { label: 'X', prompt: 'do x' });
    expect(getUsableChatPrompts().some((p) => p.id === created.id)).toBe(true);
  });

  it('resetChatPromptsToDefaults restores the seeds', () => {
    deleteChatPrompt('summarize');
    deleteChatPrompt('improve');
    resetChatPromptsToDefaults();
    expect(getChatPrompts().map((p) => p.id)).toEqual(['summarize', 'improve', 'explain']);
  });
});
