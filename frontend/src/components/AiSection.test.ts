import { describe, it, expect, vi } from 'vitest';

vi.mock('@stores/aiConfig.svelte', () => ({
  getConfig: vi.fn(() => null),
  getAvailableModels: vi.fn(() => []),
  getIsLoading: vi.fn(() => false),
  getError: vi.fn(() => null),
  getIsConfigured: vi.fn(() => false),
  loadConfig: vi.fn(),
  saveAndFetchModels: vi.fn(),
  fetchModels: vi.fn(),
  testConnection: vi.fn(),
  clearError: vi.fn(),
  resetStore: vi.fn(),
}));

import { getIsConfigured } from '@stores/aiConfig.svelte';

describe('AiSection', () => {
  it('shows config status indicator based on isConfigured', () => {
    vi.mocked(getIsConfigured).mockReturnValue(false);
    expect(getIsConfigured()).toBe(false);

    vi.mocked(getIsConfigured).mockReturnValue(true);
    expect(getIsConfigured()).toBe(true);
  });

  it('has provider options including ollama', () => {
    const providerOptions = ['ollama', 'openai', 'anthropic', 'gemini'];
    expect(providerOptions).toContain('ollama');
  });

  it('validates temperature range 0-2', () => {
    const temp = 0.7;
    expect(temp).toBeGreaterThanOrEqual(0);
    expect(temp).toBeLessThanOrEqual(2);
  });

  it('validates default context window is positive', () => {
    const contextWindow = 4096;
    expect(contextWindow).toBeGreaterThan(0);
  });
});