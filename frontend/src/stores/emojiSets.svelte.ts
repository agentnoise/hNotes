/**
 * Emoji sets store — manages emoji set data for the emoji picker.
 * Uses Svelte 5 runes for shared reactive state.
 */

import { listEmojiSets, getEmojiSet } from '@api/client';
import type { EmojiSet, EmojiSetSummary } from '@app-types/index';
import { getCurrentRootPath } from './fileTree.svelte';

/** List of emoji set summaries (lightweight) */
let summaries = $state<EmojiSetSummary[]>([]);

/** Cache of full emoji sets by ID */
let setsCache = $state<Record<string, EmojiSet>>({});

/** Whether at least one load has occurred */
let loaded = $state<boolean>(false);

/** Get emoji set summaries */
export function getEmojiSetSummaries(): EmojiSetSummary[] {
  return summaries;
}

/** Get a full emoji set by ID. Loads from cache or fetches from backend. */
export async function getFullEmojiSet(id: string): Promise<EmojiSet> {
  if (setsCache[id]) {
    return setsCache[id];
  }
  const root = getCurrentRootPath() || undefined;
  const set = await getEmojiSet(id, root);
  setsCache[id] = set;
  return set;
}

/** Load emoji set summaries from the backend. Also pre-loads the default set. */
export async function loadEmojiSets(): Promise<void> {
  const root = getCurrentRootPath() || undefined;
  try {
    summaries = await listEmojiSets(root);
    loaded = true;
    const defaultSummary = summaries.find((s) => s.id === 'default');
    if (defaultSummary && !setsCache['default']) {
      await getFullEmojiSet('default');
    }
  } catch (err) {
    console.error('Failed to load emoji sets:', err);
  }
}

/** Check if emoji sets have been loaded */
export function isEmojiSetsLoaded(): boolean {
  return loaded;
}

/** Clear cache and reload summaries from the backend (use after creating/deleting packs) */
export async function refreshEmojiSets(): Promise<void> {
  setsCache = {};
  await loadEmojiSets();
}

/** Reset store state (for testing) */
export function resetEmojiSetsStore(): void {
  summaries = [];
  setsCache = {};
  loaded = false;
}