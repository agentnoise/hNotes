/**
 * §81 client model A — registers what each enabled plugin declares.
 *
 * No plugin code runs in the app page. For every plugin enabled in the
 * current workspace, the manifest's declarations (from the plugin detail
 * response) become:
 *
 *   - `/` slash commands and ⌘/ palette commands, which call the plugin's
 *     server endpoint and apply its reply (`@utils/pluginCommands`);
 *   - fence languages, rendered from the plugin's server or in a sandboxed
 *     view (`@utils/pluginFenceRenderers`, `PluginFenceEmbed`);
 *   - file viewers: file types opened as a page in a sandboxed view
 *     (`@utils/pluginFileViewers`, `PluginFileView`).
 *
 * The settings view (`client.settings_view`) is shown by `PluginsSection`.
 * An install from before §81 that relies on client JS (`legacy_client`),
 * or whose server was built for the pre-v1 host interface (`legacy_server`,
 * §82: its endpoints don't answer), registers nothing: it needs an update.
 */

import { getPlugins, loadPlugins } from '@stores/plugins.svelte';
import { getCurrentRootPath, refreshTree } from '@stores/fileTree.svelte';
import { getPluginDetail } from '@api/client';
import type { PluginDetailResponse } from '@app-types/index';
import type { SlashCommandItem } from '@utils/slashCommandItems';
import {
  registerPluginSlashCommands,
  unregisterPluginSlashCommands,
} from '@utils/slashCommandItems';
import { registerPluginFences, unregisterPluginFences } from '@utils/pluginFenceRenderers';
import {
  getPluginViewerExtensions,
  registerPluginViewers,
  unregisterPluginViewers,
} from '@utils/pluginFileViewers';
import { runPluginCommand } from '@utils/pluginCommands';
import { registerCommand, unregisterCommand } from '@stores/commands.svelte';
import { getLastFocusedEditor } from '@stores/logToProject.svelte';
import { getSelectedPath } from '@stores/selectedNote.svelte';

interface LoadedPlugin {
  pluginId: string;
  /** Palette command ids registered for this plugin (for cleanup). */
  commandIds: string[];
}

const loadedPlugins = new Map<string, LoadedPlugin>();

export function getLoadedPlugins(): Map<string, LoadedPlugin> {
  return loadedPlugins;
}

export function isPluginLoaded(pluginId: string): boolean {
  return loadedPlugins.has(pluginId);
}

/** Register a plugin's declared commands and fences. Returns false when
 *  there's nothing to register (no client part, or a pre-§81 install). */
export function registerPluginClient(detail: PluginDetailResponse): boolean {
  const client = detail.client;
  if (!client || detail.legacy_client || detail.legacy_server || client.js) return false;
  const pluginId = detail.id;
  unloadPluginClient(pluginId);

  const slash: SlashCommandItem[] = (client.slash_commands ?? [])
    .filter((c) => c && c.id && c.label && c.endpoint)
    .map((c) => ({
      id: `plugin:${pluginId}:${c.id}`,
      label: c.label,
      description: c.description || '',
      icon: c.icon || '🧩',
      action: ({ editor, range }) => {
        void runPluginCommand(pluginId, { id: c.id, endpoint: c.endpoint, label: c.label }, 'slash', {
          editor,
          range,
          notePath: getSelectedPath(),
        });
      },
    }));
  if (slash.length > 0) registerPluginSlashCommands(pluginId, slash);

  const commandIds: string[] = [];
  for (const c of client.commands ?? []) {
    if (!c || !c.id || !c.title || !c.endpoint) continue;
    const id = `plugin:${pluginId}:${c.id}`;
    registerCommand({
      id,
      title: c.title,
      group: detail.name || pluginId,
      run: () => {
        const focused = getLastFocusedEditor();
        void runPluginCommand(pluginId, { id: c.id, endpoint: c.endpoint, label: c.title }, 'command', {
          editor: focused?.editor ?? null,
          notePath: focused?.path ?? getSelectedPath(),
        });
      },
    });
    commandIds.push(id);
  }

  registerPluginFences(pluginId, client.fences ?? [], detail.server?.endpoints ?? []);
  registerPluginViewers(pluginId, client.viewers ?? [], detail.server?.endpoints ?? []);

  loadedPlugins.set(pluginId, { pluginId, commandIds });
  return true;
}

export function unloadPluginClient(pluginId: string): void {
  const loaded = loadedPlugins.get(pluginId);
  if (!loaded) return;
  unregisterPluginSlashCommands(pluginId);
  unregisterPluginFences(pluginId);
  unregisterPluginViewers(pluginId);
  for (const id of loaded.commandIds) unregisterCommand(id);
  loadedPlugins.delete(pluginId);
}

/** Bring the registered commands and fences in line with the plugins enabled
 *  in the current workspace. Re-reads each enabled plugin's declarations, so
 *  an updated plugin takes effect. */
export async function syncPluginClients(): Promise<void> {
  const viewersBefore = getPluginViewerExtensions().join(',');
  await loadPlugins();
  const root = getCurrentRootPath() || undefined;
  const active = new Set<string>();

  for (const plugin of getPlugins()) {
    if (!plugin.enabled || plugin.status !== 'enabled' || !plugin.has_client || plugin.legacy_client || plugin.legacy_server) {
      continue;
    }
    try {
      const detail = await getPluginDetail(plugin.id, root);
      if (registerPluginClient(detail)) active.add(plugin.id);
    } catch (err) {
      console.error(`Failed to load plugin '${plugin.id}':`, err);
    }
  }

  for (const id of [...loadedPlugins.keys()]) {
    if (!active.has(id)) unloadPluginClient(id);
  }
  // The server lists files a plugin opens only while it's enabled: when the
  // set of viewers changed, the tree shows (or hides) those files.
  if (getPluginViewerExtensions().join(',') !== viewersBefore) await refreshTree();
}
