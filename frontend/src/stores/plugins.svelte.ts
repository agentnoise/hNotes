import {
  listPlugins,
  uploadPlugin as uploadPluginApi,
  enablePlugin as enablePluginApi,
  disablePlugin as disablePluginApi,
  deletePlugin as deletePluginApi,
  getPluginSettings,
  updatePluginSettings as updatePluginSettingsApi,
} from '@api/client';
import type { PluginSummary } from '@app-types/index';
import { getCurrentRootPath } from './fileTree.svelte';

let plugins = $state<PluginSummary[]>([]);
let loaded = $state<boolean>(false);

export function getPlugins(): PluginSummary[] {
  return plugins;
}

export function isPluginsLoaded(): boolean {
  return loaded;
}

export async function loadPlugins(): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    const response = await listPlugins(root);
    plugins = response.plugins;
    loaded = true;
  } catch (err) {
    console.error('Failed to load plugins:', err);
  }
}

export async function installPlugin(file: File): Promise<PluginSummary | null> {
  const root = getCurrentRootPath() || undefined;
  try {
    const result = await uploadPluginApi(file, root);
    await loadPlugins();
    return result;
  } catch (err) {
    console.error('Failed to install plugin:', err);
    throw err;
  }
}

export async function togglePlugin(id: string, enabled: boolean): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    if (enabled) {
      await enablePluginApi(id, root);
    } else {
      await disablePluginApi(id, root);
    }
    await loadPlugins();
  } catch (err) {
    console.error('Failed to toggle plugin:', err);
    throw err;
  }
}

export async function removePlugin(id: string): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    await deletePluginApi(id, root);
    plugins = plugins.filter((p) => p.id !== id);
  } catch (err) {
    console.error('Failed to remove plugin:', err);
    throw err;
  }
}

export async function loadPluginSettings(id: string): Promise<Record<string, string>> {
  const root = getCurrentRootPath() || undefined;
  return getPluginSettings(id, root);
}

/** Save a plugin's settings for the current workspace; `secrets` are kept
 *  on the server (string sets, null clears). */
export async function savePluginSettings(
  id: string,
  settings: Record<string, string>,
  secrets: Record<string, string | null> = {},
): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  return updatePluginSettingsApi(id, settings, root, secrets);
}

export function resetPluginsStore(): void {
  plugins = [];
  loaded = false;
}