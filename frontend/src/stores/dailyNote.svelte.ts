/**
 * Daily Note store (§50).
 *
 * Holds the per-workspace daily-note config reader and the one-click
 * `openOrCreateDailyNote()` action driven by the FileTree header button.
 *
 * Config is persisted in `Workspace.settings` (the flat `Record<string,
 * string>` bag) under three keys:
 *  - `daily_note_folder`   — relative folder path (default `"Daily"`)
 *  - `daily_note_format`   — token-based date format (default `"YYYY-MM-DD"`)
 *  - `daily_note_template` — template path string, or `"none"` (default `"none"`)
 *
 * No state is held in this store beyond an error string — the config is
 * always read live from the active workspace so switching workspaces
 * picks up the new config immediately.
 */

import { createNote, ApiRequestError } from '@api/client';
import { updateWorkspace as apiUpdateWorkspace } from '@api/workspace';
import { getActiveWorkspace, syncActiveWorkspaceSettings } from '@stores/workspaceStore.svelte';
import { getCurrentRootPath, pathExists, expandPath, refreshTree } from '@stores/fileTree.svelte';
import { openTab } from '@stores/tabs.svelte';
import { refreshTags } from '@stores/tags.svelte';
import { instantiateTemplate } from '@stores/templates.svelte';
import { seedNewNoteContent, seedAutoAttributesIntoNote } from '@stores/autoAttributesSeed';
import { showToast } from '@stores/toast.svelte';
import { formatDailyNoteName } from '@utils/format';

/** Default folder (relative to workspace root) when no setting is configured. */
const DEFAULT_FOLDER = 'Daily';
/** Default date format when no setting is configured. */
const DEFAULT_FORMAT = 'YYYY-MM-DD';
/** Sentinel template value meaning "no template". */
const NO_TEMPLATE = 'none';

/** Settings keys written into `Workspace.settings`. */
export const DAILY_NOTE_FOLDER_KEY = 'daily_note_folder';
export const DAILY_NOTE_FORMAT_KEY = 'daily_note_format';
export const DAILY_NOTE_TEMPLATE_KEY = 'daily_note_template';

export interface DailyNoteConfig {
  folder: string;
  format: string;
  template: string;
}

let error = $state<string | null>(null);

/**
 * Read the daily-note config from the active workspace's settings,
 * applying defaults for any missing keys.
 */
export function getDailyNoteConfig(): DailyNoteConfig {
  const ws = getActiveWorkspace();
  const settings = ws?.settings ?? {};
  const folder = settings[DAILY_NOTE_FOLDER_KEY];
  const format = settings[DAILY_NOTE_FORMAT_KEY];
  const template = settings[DAILY_NOTE_TEMPLATE_KEY];
  return {
    // Empty string is a valid "use root" folder config — only fall back
    // to the default when the key is genuinely absent (undefined).
    folder: folder !== undefined ? folder : DEFAULT_FOLDER,
    format: format || DEFAULT_FORMAT,
    template: template || NO_TEMPLATE,
  };
}

/**
 * Persist a single daily-note config key to the active workspace's
 * settings. Spreads existing settings first (the backend replaces
 * `settings` wholesale on PUT), updates the in-memory cache via
 * `syncActiveWorkspaceSettings` for immediate consistency, then
 * fire-and-forgets the API call. Mirrors the theme/sidebar pattern.
 */
export async function saveDailyNoteSetting(
  key: 'folder' | 'format' | 'template',
  value: string,
): Promise<void> {
  const ws = getActiveWorkspace();
  if (!ws) return;
  const settingsKey =
    key === 'folder'
      ? DAILY_NOTE_FOLDER_KEY
      : key === 'format'
        ? DAILY_NOTE_FORMAT_KEY
        : DAILY_NOTE_TEMPLATE_KEY;
  const updatedSettings = { ...ws.settings, [settingsKey]: value };
  syncActiveWorkspaceSettings(updatedSettings);
  apiUpdateWorkspace(ws.id, { settings: updatedSettings }).catch((err: unknown) => {
    console.warn('[dailyNote] Failed to persist setting:', err);
    showToast('Could not save daily note setting.');
  });
}

/** Create a note or folder; one that is already there (the file tree can be
 *  behind the disk) is fine and is used as it is. */
async function createIfMissing(
  data: Parameters<typeof createNote>[0],
  root: string | undefined,
): Promise<void> {
  try {
    await createNote(data, root);
  } catch (err: unknown) {
    if (!(err instanceof ApiRequestError && err.status === 409)) throw err;
  }
}

/**
 * Ensure every segment of `folderPath` exists as a folder under the
 * workspace root, creating any missing segments via `createNote({
 * is_folder: true })`. Refreshes the tree after each creation so
 * `pathExists` reflects reality for the next segment check.
 */
async function ensureFolderSegments(folderPath: string, root: string | undefined): Promise<void> {
  const segments = folderPath.split('/').filter(Boolean);
  let currentPath = '';
  for (const segment of segments) {
    currentPath = currentPath ? `${currentPath}/${segment}` : segment;
    if (!pathExists(currentPath)) {
      await createIfMissing({ path: currentPath, is_folder: true }, root);
      await refreshTree();
    }
  }
}

/**
 * The one-click daily-note action. Creates (or opens) today's note in
 * the configured folder, named by the configured date format, optionally
 * seeded from the configured template.
 *
 * Returns the full path on success, or `null` on failure (with a toast).
 */
export async function openOrCreateDailyNote(): Promise<string | null> {
  const path = await ensureDailyNote();
  if (path) openTab(path);
  return path;
}

/** Workspace-relative path of the daily note for `date` (default today),
 *  from the configured folder and date format. Pure: creates nothing. */
export function getDailyNotePath(date: Date = new Date()): string {
  const cfg = getDailyNoteConfig();
  const name = formatDailyNoteName(cfg.format, date);
  const folderPath = cfg.folder.replace(/^\/+|\/+$/g, '');
  return folderPath ? `${folderPath}/${name}.md` : `${name}.md`;
}

/** True when a template is configured for daily notes. */
export function hasDailyNoteTemplate(): boolean {
  return getDailyNoteConfig().template !== NO_TEMPLATE;
}

/**
 * Make sure today's daily note exists, creating it (and any missing folders)
 * from the configured template, or blank with `body` as its text. Does not
 * open it. Returns the path, or null on failure (with a toast).
 */
export async function ensureDailyNote(body = ''): Promise<string | null> {
  error = null;

  // Defense-in-depth: the FileTree button is disabled when no workspace
  // is active, but guard anyway in case this is called from elsewhere.
  const ws = getActiveWorkspace();
  if (!ws) {
    error = 'No active workspace';
    return null;
  }
  const root = getCurrentRootPath() || undefined;

  const cfg = getDailyNoteConfig();
  const name = formatDailyNoteName(cfg.format);
  const folderPath = cfg.folder.replace(/^\/+|\/+$/g, '');
  const fullPath = getDailyNotePath();

  // 1. If today's note already exists, use it — no duplicate.
  if (pathExists(fullPath)) return fullPath;

  try {
    // 2. Ensure every folder segment in the full path exists. This covers
    //    both the configured folder (e.g. `Daily`) AND any `/`-separated
    //    segments introduced by the date format (e.g. `YYYY/MM/DD`
    //    produces `2026/06/` parent folders for the `18.md` leaf).
    const fullDir = fullPath.includes('/') ? fullPath.slice(0, fullPath.lastIndexOf('/')) : '';
    if (fullDir) {
      await ensureFolderSegments(fullDir, root);
    }

    // 3a. Template path — backend copies the template file verbatim.
    if (cfg.template !== NO_TEMPLATE) {
      // For template instantiation, parentPath is the configured folder
      // only — the backend creates the note as `<parent>/<name>.md`. When
      // the date format contains slashes, the name itself carries the
      // nesting (e.g. name=`2026/06/18`), so we pass the configured
      // folder as parent and let the backend build the full path.
      const templateParent = folderPath || undefined;
      const result = await instantiateTemplate(cfg.template, name, templateParent);
      if (!result) {
        throw new Error('Template instantiation failed');
      }
      // §58 — seed auto-attributes non-destructively (template values win).
      await seedAutoAttributesIntoNote(result.path, root);
      await refreshTree();
      return result.path;
    }

    // 3b. No template — create a note at the full computed path.
    await createIfMissing({ path: fullPath, content: seedNewNoteContent(body, fullPath) }, root);
    if (fullDir) expandPath(fullDir);
    await refreshTree();
    refreshTags();
    return fullPath;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    error = `Could not create daily note: ${message}`;
    showToast(error);
    console.error('[dailyNote] ensureDailyNote failed:', err);
    return null;
  }
}

/** Current error string (null when no error). For test/UI inspection. */
export function getError(): string | null {
  return error;
}

/** Reset store state — test isolation. */
export function resetDailyNoteStore(): void {
  error = null;
}