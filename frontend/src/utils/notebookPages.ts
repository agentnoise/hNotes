/**
 * What the Notebook layout shows where: which folder the left page is about,
 * what that folder holds, and which pages come before and after this one.
 * Pure functions over the file tree.
 */
import type { FileNode } from '@app-types/index';
import type { IconColor } from '@constants/iconGlyphs';
import { overviewFolderOf } from '@utils/overviewNote';
import { isVirtualTab, tabKind, tabName } from '@stores/tabs.svelte';

/** Folders without a color of their own take these in turn, so neighbouring
 *  tabs always differ. */
const AUTO_COLORS: readonly IconColor[] = ['blue', 'pink', 'green', 'violet', 'neutral', 'amber'];

/** Views that open across both pages. Notes and lists take the right page. */
export function opensAcross(tab: string | null): boolean {
  if (!tab) return false;
  return ['database', 'whiteboard', 'writtenNote', 'pdf', 'pluginFile'].includes(tabKind(tab));
}

/** The folder an open tab belongs to; '' for the workspace itself. A folder's
 *  overview note belongs to that folder. */
export function folderOfTab(tab: string | null): string {
  if (!tab || isVirtualTab(tab)) return '';
  const own = overviewFolderOf(tab);
  if (own !== null) return own;
  const slash = tab.lastIndexOf('/');
  return slash === -1 ? '' : tab.slice(0, slash);
}

/** The node of a folder path, or null when it doesn't exist. */
export function findFolder(tree: FileNode[], path: string): FileNode | null {
  let level = tree;
  let found: FileNode | null = null;
  for (const part of path.split('/')) {
    found = level.find((n) => n.is_dir && n.name === part) ?? null;
    if (!found) return null;
    level = found.children ?? [];
  }
  return found;
}

/** What a folder holds, in tree order; the top level for ''. */
export function folderContents(tree: FileNode[], folder: string): FileNode[] {
  return folder === '' ? tree : (findFolder(tree, folder)?.children ?? []);
}

/** The top-level folder a path is in ('' when it is in none). */
export function topFolder(path: string): string {
  return path.split('/')[0];
}

/** The color of a folder: that of its top-level folder, so everything inside
 *  Projects looks like Projects. */
export function folderColor(tree: FileNode[], folder: string): IconColor {
  const top = topFolder(folder);
  const folders = tree.filter((n) => n.is_dir);
  const index = folders.findIndex((n) => n.name === top);
  if (index === -1) return 'neutral';
  return (folders[index].icon?.color as IconColor | null | undefined) ?? AUTO_COLORS[index % AUTO_COLORS.length];
}

export interface PagePlace {
  previous: string | null;
  next: string | null;
  /** Place in the folder from 1, or 0 on the folder's own page. */
  number: number;
  total: number;
}

/** The pages before and after `tab` in its folder. The folder's own page
 *  (its overview note) comes before the first one. */
export function pagePlace(tree: FileNode[], tab: string | null): PagePlace | null {
  if (!tab || isVirtualTab(tab)) return null;
  const folder = folderOfTab(tab);
  const files = folderContents(tree, folder).filter((n) => !n.is_dir);
  const overview = overviewFolderOf(tab) !== null;
  const index = files.findIndex((n) => n.path === tab);
  if (index === -1 && !overview) return null;
  const folderPage = folder === '' ? null : (findFolder(tree, folder)?.overview_path ?? null);
  return {
    previous: overview ? null : (files[index - 1]?.path ?? folderPage),
    next: files[index + 1]?.path ?? null,
    number: index + 1,
    total: files.length,
  };
}

/** A few words on what a file is; '' for notes. */
export function kindLabel(path: string): string {
  switch (tabKind(path)) {
    case 'database':
      return 'Database';
    case 'whiteboard':
      return 'Whiteboard';
    case 'writtenNote':
      return 'Handwritten';
    case 'pdf':
      return 'PDF';
    case 'pluginFile':
      return 'File';
    default:
      return '';
  }
}

/** A page's name without its extension, in full (tab names are shortened). */
export function pageName(path: string): string {
  const own = overviewFolderOf(path);
  if (own !== null) return own.split('/').pop() ?? own;
  if (isVirtualTab(path)) return tabName(path);
  return (path.split('/').pop() ?? path).replace(/\.(md|hnotesdb|whiteboard|wnote|pdf)$/i, '');
}

/** The pages used last, newest first, without the one on screen. */
export function recentPages(openTabs: string[], active: string | null): { path: string; name: string }[] {
  return [...openTabs]
    .reverse()
    .filter((t) => t !== active)
    .map((path) => ({ path, name: pageName(path) }));
}
