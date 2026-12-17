/**
 * Today page preferences, saved per workspace in the `today` config doc
 * (`.hnotes/config/today.json`, git-tracked):
 *  - `projectsFolder` — folder whose subfolders are the active projects;
 *  - `readingFolder`  — folder shown as "Currently reading";
 *  - `taskFolders`     — Open tasks only from these folders ([] = everywhere);
 *  - `skipTaskFolders` — Open tasks never from these folders;
 *  - `skipArchivedTasks` — leave out folders named `Archived` (default on).
 * An empty folder means "pick automatically" (first of the defaults that exists).
 */
import type { FolderOverviewOptions } from '@api/folderOverview';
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
  taskFolders: string[];
  skipTaskFolders: string[];
  skipArchivedTasks: boolean;
}

const DEFAULTS: TodayPrefs = {
  projectsFolder: '',
  readingFolder: '',
  taskFolders: [],
  skipTaskFolders: [],
  skipArchivedTasks: true,
};

let prefs = $state<TodayPrefs>({ ...DEFAULTS });

function clean(v: unknown): string {
  return typeof v === 'string' ? v.trim().replace(/^\/+|\/+$/g, '') : '';
}

/** Cleaned, de-duplicated folder list; drops blanks. */
function cleanList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(clean).filter(Boolean))];
}

function save(next: TodayPrefs): void {
  prefs = next;
  setConfigDoc(TODAY_CONFIG_NAME, { ...prefs });
}

registerConfigBinding({
  name: TODAY_CONFIG_NAME,
  apply: (value) => {
    const v = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof TodayPrefs, unknown>>;
    prefs = {
      projectsFolder: clean(v.projectsFolder),
      readingFolder: clean(v.readingFolder),
      taskFolders: cleanList(v.taskFolders),
      skipTaskFolders: cleanList(v.skipTaskFolders),
      skipArchivedTasks: typeof v.skipArchivedTasks === 'boolean' ? v.skipArchivedTasks : true,
    };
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
  save({ ...prefs, projectsFolder: clean(folder) });
}

export function setReadingFolder(folder: string): void {
  save({ ...prefs, readingFolder: clean(folder) });
}

/** Folders Open tasks come from ([] = the whole workspace). */
export function getTaskFolders(): string[] {
  return prefs.taskFolders;
}

/** Folders Open tasks never come from. */
export function getSkipTaskFolders(): string[] {
  return prefs.skipTaskFolders;
}

/** Whether Open tasks leave out folders named `Archived` (default true). */
export function getSkipArchivedTasks(): boolean {
  return prefs.skipArchivedTasks;
}

export function setTaskFolders(folders: string[]): void {
  save({ ...prefs, taskFolders: cleanList(folders) });
}

export function setSkipTaskFolders(folders: string[]): void {
  save({ ...prefs, skipTaskFolders: cleanList(folders) });
}

export function setSkipArchivedTasks(skip: boolean): void {
  save({ ...prefs, skipArchivedTasks: skip });
}

/** The task filters for Today's Open tasks, as `getFolderOverview` options. */
export function todayTaskOptions(): FolderOverviewOptions {
  return {
    skipArchivedTasks: prefs.skipArchivedTasks,
    taskFolders: prefs.taskFolders,
    skipTaskFolders: prefs.skipTaskFolders,
  };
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
  prefs = { ...DEFAULTS };
}
