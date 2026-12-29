/**
 * What the Notebook layout shows where: which folder the left page is about,
 * what that folder holds, and which pages come before and after this one.
 * Pure functions over the file tree.
 */
import type { FileNode } from '@app-types/index';
import { ICON_COLORS, isIconColor, isIconGlyph, type IconColor, type IconGlyph } from '@constants/iconGlyphs';
import { FOLDER_PICTURES, STEADY_PICTURES } from '@constants/folderPictures';
import { artworkUrl } from '@utils/artwork';
import { getAssetUrl } from '@utils/assetUrls';
import { overviewFolderOf } from '@utils/overviewNote';
import { isVirtualTab, tabKind, tabName } from '@stores/tabs.svelte';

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

/** The color of a folder: its own, or else that of the nearest folder around
 *  it that has one. A top-level folder without one gets a steady color. */
export function folderColor(tree: FileNode[], folder: string): IconColor {
  const own = nearest(folder, (path) => {
    const color = findFolder(tree, path)?.icon?.color;
    return isIconColor(color) ? color : undefined;
  });
  if (own) return own;
  const slot = assignSlots(topFolderNames(tree), ICON_COLORS.length).get(topFolder(folder));
  return slot === undefined ? 'neutral' : ICON_COLORS[slot];
}

/** A folder's color for letters and lines on paper; the tabs' are deeper. */
export const folderInk = (tree: FileNode[], folder: string): string => `var(--color-icon-${folderColor(tree, folder)})`;

/** Icons for folders with a well-known name, until the user picks one. */
const USUAL_GLYPHS: [RegExp, IconGlyph][] = [
  [/^inbox$/i, 'inbox'],
  [/^(journal|diary|daily|daily notes|calendar)$/i, 'calendar-days'],
  [/^(reading|books|library)$/i, 'book'],
  [/^(learning|study|courses|school)$/i, 'graduation-cap'],
  [/^(projects?|workshop|making)$/i, 'wrench'],
  [/^(work|job)$/i, 'briefcase'],
  [/^(areas?)$/i, 'layers'],
  [/^(resources|references?)$/i, 'link'],
  [/^(recipes|cooking|food)$/i, 'utensils'],
  [/^(garden|gardening|plants|outdoors|nature)$/i, 'leaf'],
  [/^(exercise|fitness|health|training)$/i, 'dumbbell'],
  [/^(travel|trips)$/i, 'plane'],
  [/^(people|contacts|family)$/i, 'users'],
  [/^(finance|finances|money|budget)$/i, 'wallet'],
  [/^(music|songs)$/i, 'music'],
  [/^(photos|pictures|images)$/i, 'camera'],
  [/^(home|house)$/i, 'home'],
  [/^(ideas)$/i, 'zap'],
  [/^(templates)$/i, 'copy'],
  [/^archived?$/i, 'archive'],
];

/** The icon of a folder: the one the user gave it, or else one that goes with
 *  its name. Unlike a color, subfolders don't take it over. */
export function folderGlyph(tree: FileNode[], folder: string): IconGlyph {
  const own = folder ? findFolder(tree, folder)?.icon?.glyph : undefined;
  if (isIconGlyph(own)) return own;
  const name = folder.split('/').pop() ?? '';
  return USUAL_GLYPHS.find(([names]) => names.test(name))?.[1] ?? 'folder';
}

/** The picture of a folder, with the same rules: an id from FOLDER_PICTURES,
 *  `file:<path>` for the user's own, or `none`. */
export function folderPicture(tree: FileNode[], pictures: Record<string, string>, folder: string): string {
  const own = nearest(folder, (path) => pictures[path]);
  if (own) return own;
  const slot = assignSlots(['', ...topFolderNames(tree)], STEADY_PICTURES).get(topFolder(folder));
  return slot === undefined ? 'none' : FOLDER_PICTURES[slot].id;
}

const OWN = 'file:';

/** The stored form of one of the user's own images. */
export function ownPicture(path: string): string {
  return OWN + path;
}

/** Where a folder picture is served, or null for none (or one that is gone). */
export function pictureUrl(picture: string, root?: string): string | null {
  if (picture.startsWith(OWN)) return getAssetUrl(picture.slice(OWN.length), root);
  return FOLDER_PICTURES.some((p) => p.id === picture) ? artworkUrl(picture) : null;
}

/** Any shipped picture but this one. */
export function otherPicture(picture: string): string {
  const others = FOLDER_PICTURES.filter((p) => p.id !== picture);
  return others[Math.floor(Math.random() * others.length)].id;
}

/** `find` on a folder, then on the folders around it, up to the top one. */
function nearest<T>(folder: string, find: (path: string) => T | undefined): T | undefined {
  for (let path = folder; ; path = path.slice(0, path.lastIndexOf('/'))) {
    const found = find(path);
    if (found !== undefined || !path.includes('/')) return found;
  }
}

function topFolderNames(tree: FileNode[]): string[] {
  return tree.filter((n) => n.is_dir).map((n) => n.name);
}

/** Give each name a place from 0 to `size` by its own letters, taking the next
 *  free one when two want the same. So neighbours differ, and adding or
 *  reordering folders leaves the others as they were (bar rare collisions). */
export function assignSlots(names: string[], size: number): Map<string, number> {
  const slots = new Map<string, number>();
  const taken = new Set<number>();
  for (const name of [...names].sort()) {
    let hash = 2166136261;
    for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619) >>> 0;
    let slot = hash % size;
    if (taken.size === size) taken.clear();
    while (taken.has(slot)) slot = (slot + 1) % size;
    taken.add(slot);
    slots.set(name, slot);
  }
  return slots;
}

/** The folders with a tab: top-level ones unless switched off, and any other
 *  that was switched on. In tree order. */
export function tabFolders(tree: FileNode[], tabs: Record<string, boolean>): FileNode[] {
  const out: FileNode[] = [];
  const walk = (nodes: FileNode[], top: boolean): void => {
    for (const node of nodes) {
      if (!node.is_dir) continue;
      if (tabs[node.path] ?? top) out.push(node);
      walk(node.children ?? [], false);
    }
  };
  walk(tree, true);
  return out;
}

/** The tab a folder is under: the closest folder around it that has one. */
export function tabOf(folders: FileNode[], folder: string): string | null {
  let best: string | null = null;
  for (const { path } of folders) {
    if ((folder === path || folder.startsWith(`${path}/`)) && path.length > (best?.length ?? -1)) best = path;
  }
  return best;
}

/** Whether a file is one of `paths`, or a folder has one of them inside. */
export function holdsAny(node: FileNode, paths: Set<string>): boolean {
  return paths.has(node.path) || (node.children ?? []).some((child) => holdsAny(child, paths));
}

/** Whether `path` is `folder` or somewhere inside it. */
export function isWithin(path: string, folder: string): boolean {
  return folder === '' || path === folder || path.startsWith(`${folder}/`);
}

/** The folder on the left page. That is the open page's own folder, except
 *  when the page was picked from a folder unfolded under `held`: then `held`
 *  stays, for as long as the page can be seen in it. */
export function leftFolder(own: string, held: string | null, unfolded: string[]): string {
  if (held === null || own === held || !isWithin(own, held)) return own;
  const between = own.slice(held ? held.length + 1 : 0).split('/');
  const seen = between.every((_, i) =>
    unfolded.includes([held, ...between.slice(0, i + 1)].filter(Boolean).join('/')),
  );
  return seen ? held : own;
}

/** A folder and the folders around it, outermost first. */
export function folderTrail(tree: FileNode[], folder: string): FileNode[] {
  if (!folder) return [];
  const parts = folder.split('/');
  return parts
    .map((_, i) => findFolder(tree, parts.slice(0, i + 1).join('/')))
    .filter((node): node is FileNode => node !== null);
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

/** What to call a file in a sentence: "note", "database", "PDF". */
export function kindNoun(path: string): string {
  const label = kindLabel(path);
  if (label === '') return 'note';
  if (label === 'Handwritten') return 'handwritten note';
  return label === 'PDF' ? label : label.toLowerCase();
}

/** A page's name without its extension, in full (tab names are shortened). */
export function pageName(path: string): string {
  const own = overviewFolderOf(path);
  if (own !== null) return own.split('/').pop() ?? own;
  if (isVirtualTab(path)) return tabName(path);
  return (path.split('/').pop() ?? path).replace(/\.(md|hnotesdb|whiteboard|wnote|pdf)$/i, '');
}

/** The pages used last, newest first, without the one on screen: those shown
 *  since the app was loaded, then the other open tabs. Pages that are gone are
 *  left out. */
export function recentPages(used: string[], openTabs: string[], active: string | null, exists: (path: string) => boolean): string[] {
  return [...new Set([...used, ...[...openTabs].reverse()])].filter(
    (path) => path !== active && (isVirtualTab(path) || exists(path)),
  );
}
