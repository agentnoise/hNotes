/**
 * Today page preferences, saved per workspace in the `today` config doc
 * (`.hnotes/config/today.json`, git-tracked):
 *  - `projectsFolder` — folder whose subfolders are the active projects;
 *  - `readingFolder`  — folder shown as "Currently reading".
 * An empty value means "pick automatically" (first of the defaults that exists).
 */
import { registerConfigBinding, setConfigDoc } from './workspaceConfig.svelte';
import { pathExists } from './fileTree.svelte';

export const TODAY_CONFIG_NAME = 'today';

/** Tried in order when no projects folder is set. */
export const DEFAULT_PROJECTS_FOLDERS = ['Projects/Active', 'Projects'];
/** Tried in order when no reading folder is set. */
export const DEFAULT_READING_FOLDERS = ['Learning', 'Reading'];

interface TodayPrefs {
  projectsFolder: string;
  readingFolder: string;
}

let prefs = $state<TodayPrefs>({ projectsFolder: '', readingFolder: '' });

function clean(v: unknown): string {
  return typeof v === 'string' ? v.trim().replace(/^\/+|\/+$/g, '') : '';
}

registerConfigBinding({
  name: TODAY_CONFIG_NAME,
  apply: (value) => {
    const v = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof TodayPrefs, unknown>>;
    prefs = { projectsFolder: clean(v.projectsFolder), readingFolder: clean(v.readingFolder) };
  },
});

/** The configured projects folder ('' = automatic). */
export function getProjectsFolderSetting(): string {
  return prefs.projectsFolder;
}

/** The configured reading folder ('' = automatic). */
export function getReadingFolderSetting(): string {
  return prefs.readingFolder;
}

export function setProjectsFolder(folder: string): void {
  prefs = { ...prefs, projectsFolder: clean(folder) };
  setConfigDoc(TODAY_CONFIG_NAME, { ...prefs });
}

export function setReadingFolder(folder: string): void {
  prefs = { ...prefs, readingFolder: clean(folder) };
  setConfigDoc(TODAY_CONFIG_NAME, { ...prefs });
}

function resolve(setting: string, defaults: string[]): string | null {
  if (setting) return setting;
  return defaults.find((f) => pathExists(f)) ?? null;
}

/** The projects folder to show: the setting, else the first default that
 *  exists, else null (the section explains how to set one). */
export function resolveProjectsFolder(): string | null {
  return resolve(prefs.projectsFolder, DEFAULT_PROJECTS_FOLDERS);
}

/** The reading folder to show, resolved like {@link resolveProjectsFolder}. */
export function resolveReadingFolder(): string | null {
  return resolve(prefs.readingFolder, DEFAULT_READING_FOLDERS);
}

export function resetStore(): void {
  prefs = { projectsFolder: '', readingFolder: '' };
}
