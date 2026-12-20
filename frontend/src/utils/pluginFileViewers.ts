/**
 * Plugin file viewers: file types a plugin opens as a page.
 *
 * A plugin's manifest declares `client.viewers` (extensions + an HTML view).
 * While the plugin is enabled in the workspace, the file tree lists those
 * files (the server adds them) and opening one shows the plugin's view,
 * sandboxed like a fence view, given the file's workspace path
 * (`PluginFileView`). hnotes' own file types can't be taken over.
 *
 * Tabs: any file whose extension hnotes doesn't open itself is a
 * `pluginFile` tab (`tabKind` in `@stores/tabs.svelte`) whether or not its
 * viewer is registered yet, so a tab restored before the plugins load isn't
 * mistaken for a note; the page waits for the registry.
 */
import { SvelteMap } from 'svelte/reactivity';
import type { PluginFileViewerDef } from '@app-types/index';

export interface PluginFileViewer {
  pluginId: string;
  /** Lower case, no dot. */
  extension: string;
  view: string;
  label: string;
  /** The plugin's declared server endpoints (the view may call these). */
  endpoints: string[];
}

/** Extensions hnotes opens itself (or keeps out of the tree). Same list as
 *  the server's `BUILTIN_FILE_EXTENSIONS`. */
export const BUILTIN_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  'md',
  'hnotesdb',
  'whiteboard',
  'wnote',
  'pdf',
  'jsonl',
]);

const registry = new SvelteMap<string, PluginFileViewer>();

function normalize(ext: string): string {
  return ext.trim().replace(/^\.+/, '').toLowerCase();
}

/** The extension of a path (lower case, no dot), or '' when it has none. */
export function fileExtension(path: string): string {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Whether `path` is a file hnotes doesn't open itself: a plugin file. */
export function isPluginFilePath(path: string): boolean {
  const ext = fileExtension(path);
  return ext !== '' && !BUILTIN_FILE_EXTENSIONS.has(ext);
}

/** Register a plugin's viewers. An extension another plugin already opens
 *  stays with that plugin. */
export function registerPluginViewers(
  pluginId: string,
  defs: PluginFileViewerDef[],
  endpoints: string[] = [],
): void {
  for (const def of defs) {
    if (!def || typeof def.view !== 'string' || def.view === '' || !Array.isArray(def.extensions)) continue;
    for (const raw of def.extensions) {
      if (typeof raw !== 'string') continue;
      const extension = normalize(raw);
      if (!/^[a-z0-9]{1,16}$/.test(extension) || BUILTIN_FILE_EXTENSIONS.has(extension)) continue;
      const taken = registry.get(extension);
      if (taken && taken.pluginId !== pluginId) continue;
      registry.set(extension, {
        pluginId,
        extension,
        view: def.view,
        label: (def.label ?? '').trim() || `.${extension} file`,
        endpoints,
      });
    }
  }
}

/** Remove every viewer a plugin registered (on unload/disable). */
export function unregisterPluginViewers(pluginId: string): void {
  for (const [ext, entry] of registry) {
    if (entry.pluginId === pluginId) registry.delete(ext);
  }
}

/** The viewer that opens `path`, or null. Reactive. */
export function getPluginViewer(path: string): PluginFileViewer | null {
  return registry.get(fileExtension(path)) ?? null;
}

/** Every extension a viewer is registered for, sorted. Reactive. */
export function getPluginViewerExtensions(): string[] {
  return [...registry.keys()].sort();
}

/** Clear the registry (tests). */
export function resetPluginViewers(): void {
  registry.clear();
}
