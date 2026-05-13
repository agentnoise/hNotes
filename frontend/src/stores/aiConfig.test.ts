import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@api/ai', () => ({
  getAiConfig: vi.fn(),
  updateAiConfig: vi.fn(),
  listModels: vi.fn(),
}));

import {
  getConfig,
  getAvailableModels,
  getIsLoading,
  getError,
  getIsConfigured,
  loadConfig,
  saveConfig,
  fetchModels,
  saveAndFetchModels,
  testConnection,
  clearError,
  resetStore,
} from './aiConfig.svelte';
import {
  getAiConfig,
  updateAiConfig,
  listModels,
} from '@api/ai';
import type { AiConfig, ModelInfo } from '@app-types/index';

const mockGetAiConfig = vi.mocked(getAiConfig);
const mockUpdateAiConfig = vi.mocked(updateAiConfig);
const mockListModels = vi.mocked(listModels);

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
});

describe('aiConfig store', () => {
  describe('initial state', () => {
    it('starts with null config', () => {
      expect(getConfig()).toBeNull();
    });

    it('starts with empty models list', () => {
      expect(getAvailableModels()).toEqual([]);
    });

    it('starts not loading', () => {
      expect(getIsLoading()).toBe(false);
    });

    it('starts with no error', () => {
      expect(getError()).toBeNull();
    });

    it('starts as not configured', () => {
      expect(getIsConfigured()).toBe(false);
    });
  });

  describe('loadConfig', () => {
    it('loads config from backend', async () => {
      const testConfig: AiConfig = {
        provider: 'ollama',
        endpoint: 'http://localhost:11434',
        model: 'llama3.2',
        options: { temperature: 0.7, num_ctx: 4096 },
      };
      mockGetAiConfig.mockResolvedValue(testConfig);

      await loadConfig();

      expect(getConfig()).toEqual(testConfig);
      expect(getIsConfigured()).toBe(true);
      expect(getIsLoading()).toBe(false);
    });

    it('sets error on failure', async () => {
      mockGetAiConfig.mockRejectedValue(new Error('Network error'));

      await loadConfig();

      expect(getConfig()).toBeNull();
      expect(getError()).toBe('Network error');
      expect(getIsLoading()).toBe(false);
    });

    it('sets loading state during request', async () => {
      let resolve!: (val: AiConfig) => void;
      mockGetAiConfig.mockImplementation(() => new Promise<AiConfig>((r) => { resolve = r; }));

      const promise = loadConfig();
      expect(getIsLoading()).toBe(true);

      resolve({ provider: 'ollama', endpoint: null, model: null, options: null });
      await promise;

      expect(getIsLoading()).toBe(false);
    });
  });

  describe('saveConfig', () => {
    it('saves config and updates state', async () => {
      const newConfig: AiConfig = {
        provider: 'ollama',
        endpoint: 'http://localhost:11434',
        model: 'llama3.2',
        options: { temperature: 0.7 },
      };
      mockUpdateAiConfig.mockResolvedValue(newConfig);

      const result = await saveConfig(newConfig);

      expect(result).toBe(true);
      expect(getConfig()).toEqual(newConfig);
      expect(getIsConfigured()).toBe(true);
    });

    it('returns false on failure', async () => {
      mockUpdateAiConfig.mockRejectedValue(new Error('Save failed'));

      const result = await saveConfig({ provider: 'ollama', endpoint: null, model: null, options: null });

      expect(result).toBe(false);
      expect(getError()).toBe('Save failed');
    });
  });

  describe('fetchModels', () => {
    it('fetches models from provider', async () => {
      const models: ModelInfo[] = [
        { name: 'llama3.2', size: 2000000000, modified_at: '2024-01-01' },
        { name: 'mistral', size: 4100000000 },
      ];
      mockListModels.mockResolvedValue(models);

      const result = await fetchModels();

      expect(result).toEqual(models);
      expect(getAvailableModels()).toEqual(models);
    });

    it('clears models on failure', async () => {
      mockListModels.mockRejectedValue(new Error('Connection refused'));

      const result = await fetchModels();

      expect(result).toEqual([]);
      expect(getAvailableModels()).toEqual([]);
      expect(getError()).toBe('Connection refused');
    });
  });

  describe('saveAndFetchModels', () => {
    it('saves config then fetches models', async () => {
      const newConfig: AiConfig = {
        provider: 'ollama',
        endpoint: 'http://localhost:11434',
        model: 'llama3.2',
        options: null,
      };
      mockUpdateAiConfig.mockResolvedValue(newConfig);
      mockListModels.mockResolvedValue([{ name: 'llama3.2' }]);

      const result = await saveAndFetchModels(newConfig);

      expect(result).toBe(true);
      expect(mockUpdateAiConfig).toHaveBeenCalledWith(newConfig);
      expect(mockListModels).toHaveBeenCalled();
    });

    it('does not fetch models if save fails', async () => {
      mockUpdateAiConfig.mockRejectedValue(new Error('Fail'));

      const result = await saveAndFetchModels({ provider: 'ollama', endpoint: null, model: null, options: null });

      expect(result).toBe(false);
      expect(mockListModels).not.toHaveBeenCalled();
    });
  });

  describe('testConnection', () => {
    it('returns true when models are available', async () => {
      mockListModels.mockResolvedValue([{ name: 'llama3.2' }]);

      const result = await testConnection();

      expect(result).toBe(true);
    });

    it('returns false when no models found', async () => {
      mockListModels.mockResolvedValue([]);

      const result = await testConnection();

      expect(result).toBe(false);
    });

    it('returns false on error', async () => {
      mockListModels.mockRejectedValue(new Error('No connection'));

      const result = await testConnection();

      expect(result).toBe(false);
    });
  });

  describe('clearError', () => {
    it('clears the error state', async () => {
      mockGetAiConfig.mockRejectedValue(new Error('Test error'));
      await loadConfig();
      expect(getError()).toBe('Test error');

      clearError();
      expect(getError()).toBeNull();
    });
  });

  describe('resetStore', () => {
    it('resets all state to defaults', async () => {
      const config: AiConfig = {
        provider: 'ollama',
        endpoint: 'http://localhost:11434',
        model: 'llama3.2',
        options: null,
      };
      mockGetAiConfig.mockResolvedValue(config);
      await loadConfig();
      expect(getConfig()).not.toBeNull();

      resetStore();

      expect(getConfig()).toBeNull();
      expect(getAvailableModels()).toEqual([]);
      expect(getIsLoading()).toBe(false);
      expect(getError()).toBeNull();
      expect(getIsConfigured()).toBe(false);
    });
  });
});