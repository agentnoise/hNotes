/**
 * Tags store — manages tag list, selected tag, and tag notes.
 * Uses Svelte 5 runes for shared reactive state.
 */

import { getTags, getTagNotes } from '@api/client';
import type { TagCount, TagNote } from '@app-types/index';

/** Reactive state */
let tags = $state<TagCount[]>([]);
let selectedTag = $state<string | null>(null);
let tagNotes = $state<TagNote[]>([]);
let isLoading = $state<boolean>(false);
let error = $state<string | null>(null);

/** Request version counter for race condition prevention in selectTag */
let selectTagVersion = 0;

/** Current workspace root for scoping API calls */
let workspaceRoot = $state<string>('');

/** Set the workspace root (called when workspace changes) */
export function setWorkspaceRoot(root: string): void {
  workspaceRoot = root;
}

/** Get the current workspace root */
export function getWorkspaceRoot(): string {
  return workspaceRoot;
}

/** Get the current tags list */
export function getTagsList(): TagCount[] {
  return tags;
}

/** Get the currently selected tag */
export function getSelectedTag(): string | null {
  return selectedTag;
}

/** Get notes for the currently selected tag */
export function getTagNotesList(): TagNote[] {
  return tagNotes;
}

/** Get loading state */
export function isTagsLoading(): boolean {
  return isLoading;
}

/** Get error state */
export function getTagsError(): string | null {
  return error;
}

/** Fetch all tags from the backend */
export async function fetchTags(): Promise<void> {
  isLoading = true;
  error = null;
  try {
    tags = await getTags(workspaceRoot || undefined);
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to load tags';
    console.error('Failed to fetch tags:', err);
  } finally {
    isLoading = false;
  }
}

/** Select a tag and load its notes */
export async function selectTag(tag: string): Promise<void> {
  const version = ++selectTagVersion;
  selectedTag = tag;
  isLoading = true;
  error = null;
  try {
    const notes = await getTagNotes(tag, workspaceRoot || undefined);
    if (version !== selectTagVersion) return; // Stale response, discard
    tagNotes = notes;
  } catch (err) {
    if (version !== selectTagVersion) return;
    error = err instanceof Error ? err.message : 'Failed to load tag notes';
    console.error('Failed to fetch tag notes:', err);
    tagNotes = [];
  } finally {
    if (version === selectTagVersion) isLoading = false;
  }
}

/** Clear the current tag selection */
export function clearTagSelection(): void {
  selectedTag = null;
  tagNotes = [];
}

/** Refresh the tag list (call after CRUD operations) */
export async function refreshTags(): Promise<void> {
  try {
    tags = await getTags(workspaceRoot || undefined);
  } catch (err) {
    console.error('Failed to refresh tags:', err);
    // Don't update error state for background refreshes
  }
}

/** Reset store state (for testing) */
export function resetStore(): void {
  tags = [];
  selectedTag = null;
  tagNotes = [];
  isLoading = false;
  error = null;
  selectTagVersion = 0;
  workspaceRoot = '';
}
