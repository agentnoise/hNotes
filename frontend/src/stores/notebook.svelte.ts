/**
 * Notebook store — how the open book is laid out right now: whether
 * Contents is open, what is folded over the left page, whether the note uses both pages, and which page
 * a narrow window shows.
 *
 * A conversation is a leaf over the left page. Its open state stays in `@stores/aiChatPanel.svelte`
 * because the editor and commands open it from there.
 */
import { safeGetItem, safeSetItem } from '@utils/storage';
import { closeChatPanel, getIsOpen as isChatOpen, openChatPanel } from '@stores/aiChatPanel.svelte';

export type Leaf = 'chat';
/** Contents on the left page: its list of folders, or every file in a tree. */
export type ContentsView = 'list' | 'files';
export type Page = 'left' | 'right';

/** What a view that takes both pages has given its left page to: the folder,
 *  a database row, or the marks made in a PDF. */
export type Beside = { show: 'folder' } | { show: 'row'; id: string } | { show: 'marks' };

/** Windows that show one page at a time: narrow ones, and upright tablets. */
export const ONE_PAGE_MEDIA_QUERY =
  '(max-width: 899px), (max-width: 1100px) and (orientation: portrait)';

const MAX_USED = 20;
const BOTH_PAGES_KEY = 'hnotes-notebook-both-pages';

let contents = $state<ContentsView | null>(null);
let chapter = $state<string | null>(null);
let whole = $state(false);
let bothPages = $state(safeGetItem(BOTH_PAGES_KEY) === 'true');
let onePage = $state(false);
let page = $state<Page>('right');
let unfolded = $state<string[]>([]);
let held = $state<string | null>(null);
let beside = $state.raw<Beside | null>(null);
let writing = $state(false);
let used = $state<string[]>([]);
let bookOpen = $state(false);
let askAction = $state.raw<((passage?: string) => void) | null>(null);
let bannerAction = $state.raw<(() => void) | null>(null);

/** The leaf folded over the left page, or null. */
export function getLeaf(): Leaf | null {
  return isChatOpen() ? 'chat' : null;
}

export function openLeaf(leaf: Leaf): void {
  contents = null;
  if (leaf === 'chat') openChatPanel();
}

export function closeLeaf(): void {
  closeChatPanel();
}

/** What Contents shows, or null while it is closed. */
export function getContents(): ContentsView | null {
  return contents;
}

export function openContents(view: ContentsView = 'list'): void {
  closeChatPanel();
  contents = view;
}

export function closeContents(): void {
  contents = null;
  chapter = null;
  whole = false;
}

export function toggleContents(): void {
  if (contents) closeContents();
  else openContents();
}

/** The folder unfolded in Contents, one at a time; '' for the loose pages. */
export function getOpenChapter(): string | null {
  return chapter;
}

/** Whether that folder shows all it has, however long. */
export function isWholeChapter(): boolean {
  return whole;
}

export function toggleChapter(folder: string): void {
  chapter = chapter === folder ? null : folder;
  whole = false;
}

export function showWholeChapter(): void {
  whole = true;
}

/** Whether notes take both pages (this device's choice). */
export function usesBothPages(): boolean {
  return bothPages;
}

export function setBothPages(next: boolean): void {
  bothPages = next;
  safeSetItem(BOTH_PAGES_KEY, String(next));
}

/** Whether the window shows one page at a time. */
export function isOnePage(): boolean {
  return onePage;
}

/** The page a one-page window shows. */
export function getPage(): Page {
  return page;
}

export function turnTo(next: Page): void {
  page = next;
}

/** Subfolders unfolded in place on the left page, until the app is reloaded. */
export function getUnfolded(): string[] {
  return unfolded;
}

export function toggleUnfolded(folder: string): void {
  unfolded = unfolded.includes(folder) ? unfolded.filter((f) => f !== folder) : [...unfolded, folder];
}

/** The folder to keep on the left page although the open page is in one
 *  unfolded under it (see `leftFolder`), or null. */
export function getHeldFolder(): string | null {
  return held;
}

export function holdFolder(folder: string | null): void {
  held = folder;
}

/** What is on the left of a view that takes both pages, or null when it has
 *  them both. */
export function getBeside(): Beside | null {
  return beside;
}

/** Fold something out beside the open view, over whatever leaf is there. */
export function openBeside(next: Beside): void {
  closeLeaf();
  closeContents();
  beside = next;
}

export function closeBeside(): void {
  beside = null;
}

/** The database row on the left page, or null. */
export function getOpenRow(): string | null {
  return beside?.show === 'row' ? beside.id : null;
}

/** The pages shown so far, the last one first. Tabs can't tell: they keep the
 *  order they were opened in, and turning a page replaces its tab. */
export function getUsedPages(): string[] {
  return used;
}

export function rememberPage(page: string): void {
  used = [page, ...used.filter((p) => p !== page)].slice(0, MAX_USED);
}

/** Whether the note is being written in: its tools show instead of the page
 *  turner at the foot. Opening a note is not writing yet. */
export function isWriting(): boolean {
  return writing;
}

export function setWriting(next: boolean): void {
  writing = next;
}

/** Choose a picture for the top of the open note: the editor's own window for
 *  it, called from the menu at the top of the page. */
export function getBannerAction(): (() => void) | null {
  return bannerAction;
}

export function setBannerAction(action: (() => void) | null): void {
  bannerAction = action;
}

/** Ask something in the margin of the open note, about a passage or else the
 *  paragraph the cursor is in. Null when it can't be asked there. */
export function getAskAction(): ((passage?: string) => void) | null {
  return askAction;
}

export function setAskAction(action: ((passage?: string) => void) | null): void {
  askAction = action;
}

/** Whether the book is on screen. It then shows the Index and Settings on its
 *  pages, and their Classic windows stay away. */
export function isBookOpen(): boolean {
  return bookOpen;
}

export function setBookOpen(next: boolean): void {
  bookOpen = next;
}

/** Start following the window's size. Returns a cleanup function. */
export function watchWindowSize(): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(ONE_PAGE_MEDIA_QUERY);
  onePage = query.matches;
  const handler = (e: MediaQueryListEvent): void => {
    onePage = e.matches;
    page = 'right';
  };
  query.addEventListener('change', handler);
  return () => query.removeEventListener('change', handler);
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  contents = null;
  chapter = null;
  whole = false;
  bothPages = safeGetItem(BOTH_PAGES_KEY) === 'true';
  onePage = false;
  page = 'right';
  unfolded = [];
  held = null;
  beside = null;
  writing = false;
  used = [];
  bookOpen = false;
  bannerAction = null;
  askAction = null;
}
