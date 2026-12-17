/**
 * Workspace config — the user's own settings (AI prompts and actions, Auto
 * Attributes rules, editor and whiteboard prefs…), stored per workspace by
 * the backend at `<root>/.hnotes/config/<name>.json`. That directory is
 * tracked by git, so settings travel with the vault and are backed up.
 *
 * Each settings store registers a *binding*: a document name, an `apply`
 * callback that installs a loaded value (`undefined` = use defaults), and an
 * optional `readLegacy` that returns the value this browser kept in
 * localStorage before settings moved into the workspace. When a workspace
 * has no document yet but the browser has a legacy value, that value is
 * imported into the workspace (once — afterwards the document exists).
 *
 * Writes (`setConfigDoc`) update the in-memory document immediately and save
 * after SAVE_DEBOUNCE_MS, to the workspace that was active when the change
 * was made.
 */

import { getWorkspaceConfig, putWorkspaceConfig } from '@api/workspaceConfig';
import { safeGetItem } from '@utils/storage';

export const SAVE_DEBOUNCE_MS = 400;

export interface ConfigBinding {
  /** Document name: `[a-z0-9][a-z0-9-]{0,63}`. */
  name: string;
  /** Install a loaded value; `undefined` means "no value — use defaults". */
  apply: (value: unknown) => void;
  /** This browser's pre-workspace (localStorage) value, if any. */
  readLegacy?: () => unknown;
}

const bindings = new Map<string, ConfigBinding>();
let docs: Record<string, unknown> = {};
/** Root the current `docs` belong to (null = no workspace). */
let currentRoot: string | null = null;
/** True once a load for `currentRoot` has completed successfully. */
let loaded = false;
/** Bumped per load so a slower, older load can't overwrite a newer one. */
let loadSeq = 0;
let loadPromise: Promise<void> = Promise.resolve();

interface PendingSave {
  root: string;
  value: unknown;
  timer: ReturnType<typeof setTimeout>;
}
/** Pending debounced saves, keyed by `${root}\n${name}`. */
const pending = new Map<string, PendingSave>();

/** Give a binding its value: the workspace's, else an imported legacy value,
 *  else undefined (defaults). */
function applyBinding(b: ConfigBinding): void {
  if (!(b.name in docs) && currentRoot && b.readLegacy) {
    const legacy = b.readLegacy();
    if (legacy !== undefined) {
      docs[b.name] = legacy;
      void save(currentRoot, b.name, legacy);
    }
  }
  b.apply(docs[b.name]);
}

/** Legacy-reader helper: the parsed JSON a store kept under a localStorage
 *  key before settings moved into the workspace (undefined if absent or
 *  unparseable). */
export function readLegacyJson(key: string): unknown {
  const raw = safeGetItem(key);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Register a settings store. Applied at once if config is already loaded. */
export function registerConfigBinding(b: ConfigBinding): void {
  bindings.set(b.name, b);
  if (loaded) applyBinding(b);
}

/** Load the config for a workspace root (null = no workspace → defaults). */
export function loadWorkspaceConfig(root: string | null): Promise<void> {
  const seq = ++loadSeq;
  currentRoot = root;
  loaded = false;
  loadPromise = (async () => {
    if (!root) {
      docs = {};
      loaded = true;
      for (const b of bindings.values()) b.apply(undefined);
      return;
    }
    let fetched: Record<string, unknown>;
    try {
      fetched = await getWorkspaceConfig(root);
    } catch (err) {
      // Keep whatever values the stores hold; don't import legacy values into
      // a workspace whose real config we couldn't read.
      if (seq === loadSeq) console.warn('[workspaceConfig] Failed to load workspace config:', err);
      return;
    }
    if (seq !== loadSeq) return; // a newer load superseded this one
    docs = { ...fetched };
    loaded = true;
    for (const b of bindings.values()) applyBinding(b);
  })();
  return loadPromise;
}

/** Resolves when the most recently started load settles. */
export function whenConfigLoaded(): Promise<void> {
  return loadPromise;
}

/** The active workspace's value for a document (undefined if none). */
export function getConfigDoc(name: string): unknown {
  return docs[name];
}

/** Set a document for the active workspace; saved after a short debounce. */
export function setConfigDoc(name: string, value: unknown): void {
  // Skip no-op writes (e.g. an editor re-saving the prefs it just loaded).
  if (name in docs && JSON.stringify(docs[name]) === JSON.stringify(value)) return;
  docs[name] = value;
  const root = currentRoot;
  if (!root) return; // no workspace: in-memory only
  const key = `${root}\n${name}`;
  const prev = pending.get(key);
  if (prev) clearTimeout(prev.timer);
  const timer = setTimeout(() => {
    pending.delete(key);
    void save(root, name, value);
  }, SAVE_DEBOUNCE_MS);
  pending.set(key, { root, value, timer });
}

/** Write every pending save now. */
export async function flushWorkspaceConfig(): Promise<void> {
  const saves = [...pending.entries()].map(([key, p]) => {
    clearTimeout(p.timer);
    pending.delete(key);
    return save(p.root, key.slice(p.root.length + 1), p.value);
  });
  await Promise.all(saves);
}

// Don't lose a change made just before the tab closes or is backgrounded.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => void flushWorkspaceConfig());
}

async function save(root: string, name: string, value: unknown): Promise<void> {
  try {
    await putWorkspaceConfig(name, value, root);
  } catch (err) {
    console.warn(`[workspaceConfig] Failed to save "${name}":`, err);
  }
}

/** Forget all registered bindings (for this store's own tests only — real
 *  stores register once at module load). */
export function resetBindings(): void {
  bindings.clear();
}

/** Reset store state (for testing). Bindings are kept: stores register once
 *  at module load. */
export function resetStore(): void {
  for (const p of pending.values()) clearTimeout(p.timer);
  pending.clear();
  docs = {};
  currentRoot = null;
  loaded = false;
  loadSeq = 0;
  loadPromise = Promise.resolve();
}
