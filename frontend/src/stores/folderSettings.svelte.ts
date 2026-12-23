/**
 * How the user has arranged their folders: their order, which ones have a tab
 * in the Notebook layout, and their pictures. Saved per workspace in the
 * `folders` config doc (`.hnotes/config/folders.json`, git-tracked). Colors
 * are not here: they are part of a folder's icon (`@stores/icons.svelte`).
 */
import type { FileNode } from '@app-types/index';
import { registerConfigBinding, setConfigDoc } from './workspaceConfig.svelte';
import { pathAfterMove } from '@utils/overviewNote';

export const FOLDERS_CONFIG_NAME = 'folders';

/** Folder names in order, by the folder they are in ('' = top level). Names
 *  left out come after these, A to Z. */
export type FolderOrder = Record<string, string[]>;

let order = $state.raw<FolderOrder>({});
let tabs = $state.raw<Record<string, boolean>>({});
let pictures = $state.raw<Record<string, string>>({});

function record<T>(value: unknown, ok: (v: unknown) => v is T): Record<string, T> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, T] => ok(e[1])));
}

registerConfigBinding({
  name: FOLDERS_CONFIG_NAME,
  apply: (value) => {
    const doc = (value ?? {}) as { order?: unknown; tabs?: unknown; pictures?: unknown };
    order = record(doc.order, (v): v is string[] => Array.isArray(v) && v.every((n) => typeof n === 'string'));
    tabs = record(doc.tabs, (v): v is boolean => typeof v === 'boolean');
    pictures = record(doc.pictures, (v): v is string => typeof v === 'string' && v !== '');
  },
});

function persist(): void {
  setConfigDoc(FOLDERS_CONFIG_NAME, { order, tabs, pictures });
}

export function getFolderOrder(): FolderOrder {
  return order;
}

/** Which folders have a tab, where that differs from the usual (top-level
 *  folders do, others don't). */
export function getFolderTabs(): Record<string, boolean> {
  return tabs;
}

export function getFolderPictures(): Record<string, string> {
  return pictures;
}

/** Sort the folders of a tree by the user's order; files keep their place
 *  after them. Returns the same tree when there is no order. */
export function orderFolders(nodes: FileNode[], by: FolderOrder, parent = ''): FileNode[] {
  if (Object.keys(by).length === 0) return nodes;
  const names = by[parent];
  const inside = nodes.map((n) =>
    n.is_dir && n.children ? { ...n, children: orderFolders(n.children, by, n.path) } : n,
  );
  if (!names) return inside;
  const place = (n: FileNode): number => {
    const at = names.indexOf(n.name);
    return at === -1 ? names.length : at;
  };
  // The sort is stable, so folders without a place stay A to Z.
  const folders = inside.filter((n) => n.is_dir).sort((a, b) => place(a) - place(b));
  return [...folders, ...inside.filter((n) => !n.is_dir)];
}

/** Put a folder before or after another one in the same parent. `siblings`
 *  are the parent's folders as they are shown now. */
export function placeFolder(
  parent: string,
  siblings: string[],
  name: string,
  beside: string,
  side: 'before' | 'after',
): void {
  if (name === beside) return;
  const next = siblings.filter((n) => n !== name);
  const at = next.indexOf(beside);
  if (at === -1) return;
  next.splice(side === 'before' ? at : at + 1, 0, name);
  order = { ...order, [parent]: next };
  persist();
}

/** Forget the user's order everywhere: back to A to Z. */
export function resetFolderOrder(): void {
  order = {};
  persist();
}

function without<T>(from: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(from).filter(([k]) => k !== key));
}

export function setFolderTab(path: string, on: boolean): void {
  const usual = !path.includes('/');
  const rest = without(tabs, path);
  tabs = on === usual ? rest : { ...rest, [path]: on };
  persist();
}

/** Set a folder's picture; null goes back to the usual one. */
export function setFolderPicture(path: string, picture: string | null): void {
  const rest = without(pictures, path);
  pictures = picture === null ? rest : { ...rest, [path]: picture };
  persist();
}

/** Keep the settings with a moved or renamed folder (`oldPath` and below). */
export function renameFolderSettings(oldPath: string, newPath: string): void {
  const before = JSON.stringify([order, tabs, pictures]);
  const split = (p: string): [string, string] => [p.slice(0, Math.max(0, p.lastIndexOf('/'))), p.split('/').pop() ?? p];
  const [oldParent, oldName] = split(oldPath);
  const [newParent, newName] = split(newPath);

  const siblings = order[oldParent];
  let next = order;
  if (siblings?.includes(oldName)) {
    next = {
      ...order,
      [oldParent]:
        oldParent === newParent
          ? siblings.map((n) => (n === oldName ? newName : n))
          : siblings.filter((n) => n !== oldName),
    };
  }
  const moved = <T>(from: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(from).map(([p, v]) => [pathAfterMove(p, oldPath, newPath) ?? p, v]));
  order = moved(next);
  tabs = moved(tabs);
  pictures = moved(pictures);
  if (JSON.stringify([order, tabs, pictures]) !== before) persist();
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  order = {};
  tabs = {};
  pictures = {};
}
