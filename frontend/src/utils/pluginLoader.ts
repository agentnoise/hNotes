/**
 * Client-side plugin loader and lifecycle manager.
 *
 * Loads plugin client JS modules via dynamic import(),
 * tracks registered hooks, and provides cleanup on unload.
 */

import { getPlugins, loadPlugins } from '@stores/plugins.svelte';
import { getCurrentRootPath } from '@stores/fileTree.svelte';
import type { PluginDetailResponse } from '@app-types/index';
import type { SlashCommandItem } from '@utils/slashCommandItems';
import {
  registerPluginSlashCommands,
  unregisterPluginSlashCommands,
} from '@utils/slashCommandItems';
import {
  registerPluginFenceRenderers,
  unregisterPluginFenceRenderers,
  type PluginFenceRendererDef,
} from '@utils/pluginFenceRenderers';
import { registerCommand, unregisterCommand } from '@stores/commands.svelte';

/** §69 — a command a plugin contributes to the ⌘/ command palette (§65). */
export interface PluginCommandDef {
  /** Unique within the plugin; namespaced with the plugin id on registration. */
  id: string;
  /** Label shown in the palette. */
  title: string;
  /** Invoked when chosen. */
  run: () => void;
  /** Optional group label; defaults to the plugin id. */
  group?: string;
  /** Optional keybinding hint (display only). */
  keybinding?: string;
}

/** §79 — what a plugin's settings panel is told: the workspace it's
 *  configuring (pass it as `?root=` to the plugin's settings and endpoints). */
export interface PluginPanelContext {
  root: string;
}

export interface PluginHooks {
  slashCommands?: SlashCommandItem[];
  settingsPanel?: (container: HTMLElement, ctx: PluginPanelContext) => void;
  /** §69 — custom fenced-code-block renderers (read-only, sandboxed output). */
  fenceRenderers?: PluginFenceRendererDef[];
  /** §69 — command-palette command ids this plugin registered (for cleanup). */
  commandIds?: string[];
  cleanup?: () => void;
}

interface LoadedPlugin {
  pluginId: string;
  hooks: PluginHooks;
  module: unknown;
}

const loadedPlugins = new Map<string, LoadedPlugin>();

export function getLoadedPlugins(): Map<string, LoadedPlugin> {
  return loadedPlugins;
}

/** Get the captured hooks for a loaded plugin, or null if it isn't loaded.
 *  Used by the Settings UI to discover whether a plugin shipped a custom
 *  `registerSettingsPanel` and call it with a container element. */
export function getPluginHooks(pluginId: string): PluginHooks | null {
  return loadedPlugins.get(pluginId)?.hooks ?? null;
}

export async function loadPluginClient(pluginId: string, clientJsPath: string): Promise<boolean> {
  if (loadedPlugins.has(pluginId)) {
    return true;
  }

  try {
    const apiBase = '/api/v1/plugins';
    const encodedId = encodeURIComponent(pluginId);
    // Encode each path segment individually so `/` stays literal in the URL.
    // The backend route is `/plugins/:id/client/*filename`, so the rest of
    // the URL after `/client/` is the plugin-relative path to the JS file
    // (typically `client/index.js`).
    const encodedPath = clientJsPath
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    const moduleUrl = `${apiBase}/${encodedId}/client/${encodedPath}`;

    const module = await import(/* @vite-ignore */ moduleUrl);

    const hooks: PluginHooks = {};

    if (typeof module.registerSlashCommands === 'function') {
      const commands = module.registerSlashCommands() as SlashCommandItem[];
      if (Array.isArray(commands)) {
        const prefixed = commands.map((cmd) => ({
          ...cmd,
          id: `plugin:${pluginId}:${cmd.id}`,
          label: cmd.label,
          description: cmd.description || '',
          icon: cmd.icon || '🧩',
        }));
        hooks.slashCommands = prefixed;
        registerPluginSlashCommands(pluginId, prefixed);
      }
    }

    if (typeof module.registerSettingsPanel === 'function') {
      hooks.settingsPanel = module.registerSettingsPanel as PluginHooks['settingsPanel'];
    }

    if (typeof module.registerFenceRenderers === 'function') {
      const defs = module.registerFenceRenderers() as PluginFenceRendererDef[];
      if (Array.isArray(defs)) {
        hooks.fenceRenderers = defs;
        registerPluginFenceRenderers(pluginId, defs);
      }
    }

    if (typeof module.registerCommands === 'function') {
      const defs = module.registerCommands() as PluginCommandDef[];
      if (Array.isArray(defs)) {
        const ids: string[] = [];
        for (const def of defs) {
          if (!def || typeof def.id !== 'string' || typeof def.title !== 'string' || typeof def.run !== 'function') {
            continue;
          }
          const id = `plugin:${pluginId}:${def.id}`;
          registerCommand({
            id,
            title: def.title,
            group: def.group || pluginId,
            run: def.run,
            keybinding: def.keybinding,
          });
          ids.push(id);
        }
        hooks.commandIds = ids;
      }
    }

    if (typeof module.cleanup === 'function') {
      hooks.cleanup = module.cleanup as () => void;
    }

    loadedPlugins.set(pluginId, { pluginId, hooks, module });
    return true;
  } catch (err) {
    console.error(`Failed to load plugin client for '${pluginId}':`, err);
    return false;
  }
}

export function unloadPluginClient(pluginId: string): void {
  const loaded = loadedPlugins.get(pluginId);
  if (!loaded) return;

  if (loaded.hooks.cleanup) {
    try {
      loaded.hooks.cleanup();
    } catch (err) {
      console.error(`Plugin '${pluginId}' cleanup failed:`, err);
    }
  }

  unregisterPluginSlashCommands(pluginId);
  unregisterPluginFenceRenderers(pluginId);
  for (const id of loaded.hooks.commandIds ?? []) {
    unregisterCommand(id);
  }
  loadedPlugins.delete(pluginId);
}

export async function syncPluginClients(): Promise<void> {
  await loadPlugins();

  const plugins = getPlugins();
  const activeIds = new Set<string>();

  for (const plugin of plugins) {
    if (plugin.enabled && plugin.has_client && plugin.status === 'enabled') {
      if (!loadedPlugins.has(plugin.id)) {
        const manifest = await getPluginManifest(plugin.id);
        if (manifest?.client?.js) {
          await loadPluginClient(plugin.id, manifest.client.js);
        }
      }
      activeIds.add(plugin.id);
    }
  }

  for (const [id] of loadedPlugins) {
    if (!activeIds.has(id)) {
      unloadPluginClient(id);
    }
  }
}

async function getPluginManifest(
  pluginId: string,
): Promise<PluginDetailResponse | null> {
  try {
    const apiBase = '/api/v1/plugins';
    const encodedId = encodeURIComponent(pluginId);
    const root = getCurrentRootPath() || '';
    const query = root ? `?root=${encodeURIComponent(root)}` : '';
    const response = await fetch(`${apiBase}/${encodedId}${query}`, { cache: 'no-store' });
    if (!response.ok) return null;
    return (await response.json()) as PluginDetailResponse;
  } catch {
    return null;
  }
}

export function isPluginLoaded(pluginId: string): boolean {
  return loadedPlugins.has(pluginId);
}