/**
 * Unit tests for the §63 AI action registry — built-in defaults + user
 * overrides (enable/disable, prompt edit + reset), persisted per action.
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
  BUILTIN_ACTIONS,
  getActions,
  getEnabledActions,
  getAction,
  isActionEnabled,
  setActionEnabled,
  setActionPrompt,
  resetActionPrompt,
  isPromptCustomized,
  resetStore,
} from './aiActions.svelte';

describe('aiActions registry', () => {
  beforeEach(() => {
    resetConfig();
    resetStore();
    vi.mocked(putWorkspaceConfig).mockClear();
  });

  it('applies the workspace\'s overrides and saves changes back to it', async () => {
    const id = BUILTIN_ACTIONS[0].id;
    vi.mocked(getWorkspaceConfig).mockResolvedValueOnce({ 'ai-actions': { [id]: { enabled: false } } });
    await loadWorkspaceConfig('/ws/a');
    expect(isActionEnabled(id)).toBe(false);

    setActionEnabled(id, true);
    await flushWorkspaceConfig();
    expect(putWorkspaceConfig).toHaveBeenCalledWith('ai-actions', { [id]: { enabled: true } }, '/ws/a');
  });

  it('exposes the built-in actions enabled with their default prompts', () => {
    const actions = getActions();
    expect(actions.map((a) => a.id)).toEqual(BUILTIN_ACTIONS.map((d) => d.id));
    for (const a of actions) {
      expect(a.enabled).toBe(true);
      const def = BUILTIN_ACTIONS.find((d) => d.id === a.id)!;
      expect(a.prompt).toBe(def.defaultPrompt);
    }
  });

  it('getAction returns a resolved action or null', () => {
    expect(getAction('auto-tag')?.label).toBe('Auto-tag note');
    expect(getAction('nope')).toBeNull();
  });

  it('enable/disable filters getEnabledActions', () => {
    setActionEnabled('auto-tag', false);
    expect(isActionEnabled('auto-tag')).toBe(false);
    expect(getEnabledActions().map((a) => a.id)).not.toContain('auto-tag');
    setActionEnabled('auto-tag', true);
    expect(getEnabledActions().map((a) => a.id)).toContain('auto-tag');
  });

  it('setActionPrompt overrides the prompt and flags customization', () => {
    expect(isPromptCustomized('auto-tag')).toBe(false);
    setActionPrompt('auto-tag', 'my custom prompt');
    expect(getAction('auto-tag')?.prompt).toBe('my custom prompt');
    expect(isPromptCustomized('auto-tag')).toBe(true);
  });

  it('resetActionPrompt restores the default', () => {
    setActionPrompt('auto-tag', 'x');
    resetActionPrompt('auto-tag');
    const def = BUILTIN_ACTIONS.find((d) => d.id === 'auto-tag')!;
    expect(getAction('auto-tag')?.prompt).toBe(def.defaultPrompt);
    expect(isPromptCustomized('auto-tag')).toBe(false);
  });

  it('an empty/whitespace prompt clears the override', () => {
    setActionPrompt('auto-tag', 'x');
    setActionPrompt('auto-tag', '   ');
    expect(isPromptCustomized('auto-tag')).toBe(false);
  });

  it('enabled and prompt overrides are independent', () => {
    setActionEnabled('auto-tag', false);
    setActionPrompt('auto-tag', 'fewer tags please');
    const a = getAction('auto-tag')!;
    expect(a.enabled).toBe(false);
    expect(a.prompt).toBe('fewer tags please');
  });
});
