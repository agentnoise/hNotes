/**
 * §77 Sources: the "New source" / "Add existing notes" dialog. The Sources
 * database lives in Today's reading folder (default `Learning`); new source
 * notes go in its `Reading` subfolder when there is one.
 */
import {
  addSource,
  addExistingSources,
  listSourceCandidates,
  type NewSource,
  type SourceCandidate,
} from '@api/sources';
import { ApiRequestError } from '@api/client';
import { getActiveWorkspace } from './workspaceStore.svelte';
import { resolveReadingFolder, DEFAULT_READING_FOLDERS } from './todayPrefs.svelte';
import { refreshTree, pathExists } from './fileTree.svelte';
import { openTab } from './tabs.svelte';
import { showToast } from './toast.svelte';

type Mode = 'new' | 'existing';

let mode = $state<Mode | null>(null);
/** Bumped after a change, so lists (Today) reload. */
let version = $state(0);

export function getSourcesDialog(): Mode | null {
  return mode;
}

export function openNewSource(): void {
  mode = 'new';
}

export function openAddExistingSources(): void {
  mode = 'existing';
}

export function closeSourcesDialog(): void {
  mode = null;
}

export function getSourcesVersion(): number {
  return version;
}

/** Where the Sources database lives. */
export function sourcesFolder(): string {
  return resolveReadingFolder() ?? DEFAULT_READING_FOLDERS[0];
}

/** Where new source notes go: `<folder>/Reading` if it exists, else the folder. */
export function sourceNotesFolder(): string {
  const f = sourcesFolder();
  const reading = `${f}/Reading`;
  return pathExists(reading) ? reading : f;
}

function message(e: unknown, fallback: string): string {
  if (e instanceof ApiRequestError) return e.body?.error ?? e.message;
  return e instanceof Error ? e.message : fallback;
}

/** Add a source and open its note. Returns an error message, or null. */
export async function submitNewSource(source: NewSource, notesFolder: string): Promise<string | null> {
  if (!source.title.trim()) return 'Give the source a title';
  try {
    const r = await addSource(sourcesFolder(), notesFolder.trim().replace(/^\/+|\/+$/g, ''), source, getActiveWorkspace()?.root_path);
    mode = null;
    version++;
    await refreshTree();
    openTab(r.note_path);
    showToast(`Added ${source.title.trim()} to Sources`);
    return null;
  } catch (e) {
    return message(e, 'Could not add the source');
  }
}

export async function loadSourceCandidates(notesFolder: string): Promise<SourceCandidate[]> {
  return listSourceCandidates(sourcesFolder(), notesFolder, getActiveWorkspace()?.root_path);
}

/** Add the ticked notes. Returns an error message, or null. */
export async function submitExistingSources(notes: { path: string; status: string }[]): Promise<string | null> {
  if (!notes.length) return 'Tick at least one note';
  try {
    const r = await addExistingSources(sourcesFolder(), notes, getActiveWorkspace()?.root_path);
    mode = null;
    version++;
    await refreshTree();
    showToast(`Added ${r.added} note${r.added === 1 ? '' : 's'} to Sources`);
    return null;
  } catch (e) {
    return message(e, 'Could not add the notes');
  }
}

export function resetStore(): void {
  mode = null;
  version = 0;
}
