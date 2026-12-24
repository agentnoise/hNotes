/**
 * Layout store — which of the two looks this device uses: "classic" (the
 * sidebar, tabs and themes) or "notebook" (the open book), and whether
 * Notebook is light, dark or follows the computer.
 *
 * It also holds how large the folder pictures are in Notebook. All are per device (localStorage), like the theme. Notebook has its own
 * colors, so the Classic theme choice is never touched by switching.
 *
 * This store only holds the choice. `@stores/theme.svelte` applies it to
 * <html>: use its `switchLayout` / `setNotebookColor`, not the setters here.
 * Keep the keys and values in sync with the FOUC script in `index.html`.
 */
import { safeGetItem, safeSetItem } from '@utils/storage';

export type LayoutMode = 'classic' | 'notebook';
export type NotebookColor = 'light' | 'dark' | 'system';
/** How tall the picture at the top of the left page is. */
export type PictureSize = 'small' | 'medium' | 'large';
/** `data-theme` values used while in the Notebook layout. */
export type NotebookTheme = 'notebook-light' | 'notebook-dark';

export const LAYOUT_KEY = 'hnotes-layout';
export const NOTEBOOK_COLOR_KEY = 'hnotes-notebook-color';
export const PICTURE_SIZE_KEY = 'hnotes-notebook-picture-size';
export const SIDE_TABS_KEY = 'hnotes-notebook-side-tabs';
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

function readLayout(): LayoutMode {
  return safeGetItem(LAYOUT_KEY) === 'notebook' ? 'notebook' : 'classic';
}

function readNotebookColor(): NotebookColor {
  const stored = safeGetItem(NOTEBOOK_COLOR_KEY);
  return stored === 'light' || stored === 'dark' ? stored : 'system';
}

function readPictureSize(): PictureSize {
  const stored = safeGetItem(PICTURE_SIZE_KEY);
  return stored === 'small' || stored === 'medium' ? stored : 'large';
}

let layout = $state<LayoutMode>(readLayout());
let notebookColor = $state<NotebookColor>(readNotebookColor());
let systemDark = $state(false);
let pictureSize = $state<PictureSize>(readPictureSize());
let sideTabs = $state<boolean>(safeGetItem(SIDE_TABS_KEY) !== 'off');

export function getLayout(): LayoutMode {
  return layout;
}

export function isNotebookLayout(): boolean {
  return layout === 'notebook';
}

/** The user's choice, which may be "system". */
export function getNotebookColor(): NotebookColor {
  return notebookColor;
}

/** The Notebook color theme to show, with "system" resolved. */
export function getNotebookTheme(): NotebookTheme {
  const dark = notebookColor === 'system' ? systemDark : notebookColor === 'dark';
  return dark ? 'notebook-dark' : 'notebook-light';
}

export function storeLayout(next: LayoutMode): void {
  layout = next;
  safeSetItem(LAYOUT_KEY, next);
}

export function storeNotebookColor(next: NotebookColor): void {
  notebookColor = next;
  safeSetItem(NOTEBOOK_COLOR_KEY, next);
}

export function getPictureSize(): PictureSize {
  return pictureSize;
}

export function setPictureSize(next: PictureSize): void {
  pictureSize = next;
  safeSetItem(PICTURE_SIZE_KEY, next);
}

/** Whether the Notebook has tabs down the side of the book. */
export function hasSideTabs(): boolean {
  return sideTabs;
}

export function setSideTabs(next: boolean): void {
  sideTabs = next;
  safeSetItem(SIDE_TABS_KEY, next ? 'on' : 'off');
}

/** Follow the computer's light/dark setting. Calls `onChange` when it flips.
 *  Returns a cleanup function. */
export function watchSystemColor(onChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const query = window.matchMedia(DARK_MEDIA_QUERY);
  systemDark = query.matches;
  const handler = (e: MediaQueryListEvent): void => {
    systemDark = e.matches;
    onChange();
  };
  query.addEventListener('change', handler);
  return () => query.removeEventListener('change', handler);
}

/** Re-read the saved choice (for test isolation). */
export function resetLayoutStore(): void {
  layout = readLayout();
  notebookColor = readNotebookColor();
  systemDark = false;
  pictureSize = readPictureSize();
  sideTabs = safeGetItem(SIDE_TABS_KEY) !== 'off';
}
