/**
 * AI Config store — manages AI provider configuration state.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * Provides actions for loading/saving config, fetching available models,
 * and testing the connection.
 */

import type { AiConfig, ModelInfo } from '@app-types/index';
import { getAiConfig, updateAiConfig, listModels } from '@api/ai';

let config = $state<AiConfig | null>(null);
let availableModels = $state<ModelInfo[]>([]);
let isLoading = $state<boolean>(false);
let error = $state<string | null>(null);

/** Get the current AI config */
export function getConfig(): AiConfig | null {
  return config;
}

/** Get available models from the configured provider */
export function getAvailableModels(): ModelInfo[] {
  return availableModels;
}

/** Whether a config load/save/fetch is in progress */
export function getIsLoading(): boolean {
  return isLoading;
}

/** Get the last error, if any */
export function getError(): string | null {
  return error;
}

/** Whether AI is configured (provider is set and non-empty) */
export function getIsConfigured(): boolean {
  return config !== null && config.provider !== null && config.provider !== '';
}

/** Load the current AI config from the backend */
export async function loadConfig(): Promise<void> {
  isLoading = true;
  error = null;
  try {
    config = await getAiConfig();
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to load AI config';
  } finally {
    isLoading = false;
  }
}

/** Save updated AI config to the backend */
export async function saveConfig(newConfig: AiConfig): Promise<boolean> {
  isLoading = true;
  error = null;
  try {
    config = await updateAiConfig(newConfig);
    return true;
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to save AI config';
    return false;
  } finally {
    isLoading = false;
  }
}

/** Fetch available models from the configured provider */
export async function fetchModels(): Promise<ModelInfo[]> {
  isLoading = true;
  error = null;
  try {
    availableModels = await listModels();
    return availableModels;
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to fetch models';
    availableModels = [];
    return [];
  } finally {
    isLoading = false;
  }
}

/** Save config and then refresh model list */
export async function saveAndFetchModels(newConfig: AiConfig): Promise<boolean> {
  const saved = await saveConfig(newConfig);
  if (saved) {
    await fetchModels();
  }
  return saved;
}

/** Test connection by attempting to fetch models */
export async function testConnection(): Promise<boolean> {
  try {
    await fetchModels();
    return availableModels.length > 0;
  } catch {
    return false;
  }
}

/** Clear current error */
export function clearError(): void {
  error = null;
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  config = null;
  availableModels = [];
  isLoading = false;
  error = null;
}