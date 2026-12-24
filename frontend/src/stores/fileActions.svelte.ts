/**
 * Looking after pages and folders from the lists and tabs of the Notebook: the
 * menu for one, and the questions and small windows it opens. `FileActions.svelte`
 * shows them.
 */

import type { PageMenuItem } from '@components/notebook/PageMenu.svelte';
import { hasSideTabs } from './layout.svelte';
import { getTree } from './fileTree.svelte';
import { getFolderTabs, placeFolder, setFolderTab } from './folderSettings.svelte';
import { folderContents } from '@utils/notebookPages';

export interface FileQuestion {
  ask: 'rename' | 'trash';
  path: string;
  folder: boolean;
}

/** Something open beside a tab or a line for `folder`. */
export interface FolderPopup {
  show: 'menu' | 'look';
  folder: string;
  anchor: HTMLElement | null;
}

let question = $state<FileQuestion | null>(null);
let popup = $state.raw<FolderPopup | null>(null);

export function getFileQuestion(): FileQuestion | null {
  return question;
}

export function askRename(path: string, folder: boolean): void {
  question = { ask: 'rename', path, folder };
}

export function askTrash(path: string, folder: boolean): void {
  question = { ask: 'trash', path, folder };
}

export function closeFileQuestion(): void {
  question = null;
}

export function getFolderPopup(): FolderPopup | null {
  return popup;
}

export function openFolderPopup(show: FolderPopup['show'], folder: string, anchor: HTMLElement | null): void {
  popup = { show, folder, anchor };
}

export function closeFolderPopup(): void {
  popup = null;
}

const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** The folders beside a folder, itself included, in the order shown. */
export function foldersBeside(path: string): string[] {
  return folderContents(getTree(), parentOf(path)).filter((n) => n.is_dir).map((n) => n.path);
}

/** Put a folder before or after another one in the same folder. */
export function moveFolder(path: string, beside: string, side: 'before' | 'after'): void {
  const name = (p: string): string => p.split('/').pop() ?? p;
  if (parentOf(path) !== parentOf(beside)) return;
  placeFolder(parentOf(path), foldersBeside(path).map(name), name(path), name(beside), side);
}

/** The menu for a page or folder. `anchor` is what it was opened on, and
 *  `shown` the folders it moves among: on the edge, only those with a tab. */
export function fileMenu(path: string, folder: boolean, anchor: () => HTMLElement | null = () => null, shown?: string[]): PageMenuItem[] {
  const rename = { label: 'Rename', run: () => askRename(path, folder) };
  const trash = { label: 'Move to trash', run: () => askTrash(path, folder) };
  if (!folder) return [rename, trash];
  const all = foldersBeside(path);
  const among = shown ? all.filter((p) => shown.includes(p)) : all;
  const at = among.indexOf(path);
  const above = at > 0 ? among[at - 1] : undefined;
  const below = at >= 0 ? among[at + 1] : undefined;
  const tab = getFolderTabs()[path] ?? !path.includes('/');
  return [
    { label: 'Color, icon and picture', run: () => openFolderPopup('look', path, anchor()) },
    rename,
    { label: 'Move up', run: () => above && moveFolder(path, above, 'before'), disabled: !above, apart: true },
    { label: 'Move down', run: () => below && moveFolder(path, below, 'after'), disabled: !below },
    ...(hasSideTabs() ? [{ label: 'Tab on the edge', run: () => setFolderTab(path, !tab), on: tab }] : []),
    { ...trash, apart: true },
  ];
}
