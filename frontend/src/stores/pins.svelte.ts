/**
 * Pinned items for the Today page: notes, folder pages and other files the
 * user pins from their page. Saved per workspace in the `pins` config doc
 * (`.hnotes/config/pins.json`, git-tracked) as `{ paths: string[] }`, in the
 * order they were pinned.
 */
import { registerConfigBinding, setConfigDoc } from './workspaceConfig.svelte';
import { overviewNotePath } from '@utils/overviewNote';

export const PINS_CONFIG_NAME = 'pins';

let paths = $state<string[]>([]);

function fromStored(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const list = (value as { paths?: unknown }).paths;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.filter((p): p is string => typeof p === 'string' && p !== '' && !seen.has(p) && !!seen.add(p));
}

registerConfigBinding({
  name: PINS_CONFIG_NAME,
  apply: (value) => {
    paths = fromStored(value);
  },
});

function persist(): void {
  setConfigDoc(PINS_CONFIG_NAME, { paths: [...paths] });
}

/** Pinned paths, oldest pin first. */
export function getPins(): string[] {
  return paths;
}

export function isPinned(path: string): boolean {
  return paths.includes(path);
}

export function pin(path: string): void {
  if (!path || paths.includes(path)) return;
  paths = [...paths, path];
  persist();
}

export function unpin(path: string): void {
  if (!paths.includes(path)) return;
  paths = paths.filter((p) => p !== path);
  persist();
}

export function togglePin(path: string): void {
  if (isPinned(path)) unpin(path);
  else pin(path);
}

/** Keep pins pointing at a moved/renamed file or folder (`old` and below).
 *  A renamed folder's page moves with it: the backend renames `a/.a.md` to
 *  `b/.b.md`. */
export function renamePinned(oldPath: string, newPath: string): void {
  let changed = false;
  const oldOverview = overviewNotePath(oldPath);
  const next = paths.map((p) => {
    if (p === oldOverview) {
      changed = true;
      return overviewNotePath(newPath);
    }
    if (p === oldPath) {
      changed = true;
      return newPath;
    }
    if (p.startsWith(`${oldPath}/`)) {
      changed = true;
      return newPath + p.slice(oldPath.length);
    }
    return p;
  });
  if (!changed) return;
  paths = [...new Set(next)];
  persist();
}

export function resetStore(): void {
  paths = [];
}
