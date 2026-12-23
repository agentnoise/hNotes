/**
 * Notebook store — how the open book is laid out right now: which leaf is
 * folded over the left page, whether the note uses both pages, and which page
 * a narrow window shows.
 *
 * Chat is a leaf too, but its open state stays in `@stores/aiChatPanel.svelte`
 * because the editor and commands open it from there.
 */
import { safeGetItem, safeSetItem } from '@utils/storage';
import { closeChatPanel, getIsOpen as isChatOpen, openChatPanel } from '@stores/aiChatPanel.svelte';

export type Leaf = 'contents' | 'today' | 'chat';
export type Page = 'left' | 'right';

/** Windows that show one page at a time: narrow ones, and upright tablets. */
export const ONE_PAGE_MEDIA_QUERY =
  '(max-width: 899px), (max-width: 1100px) and (orientation: portrait)';

const BOTH_PAGES_KEY = 'hnotes-notebook-both-pages';

let folded = $state<Exclude<Leaf, 'chat'> | null>(null);
let bothPages = $state(safeGetItem(BOTH_PAGES_KEY) === 'true');
let onePage = $state(false);
let page = $state<Page>('right');

/** The leaf folded over the left page, or null. */
export function getLeaf(): Leaf | null {
  return isChatOpen() ? 'chat' : folded;
}

export function openLeaf(leaf: Leaf): void {
  if (leaf === 'chat') {
    folded = null;
    openChatPanel();
    return;
  }
  closeChatPanel();
  folded = leaf;
}

export function closeLeaf(): void {
  folded = null;
  closeChatPanel();
}

export function toggleLeaf(leaf: Leaf): void {
  if (getLeaf() === leaf) closeLeaf();
  else openLeaf(leaf);
}

/** Forget the leaf under chat, so closing chat shows the page again. */
export function dropLeafUnderChat(): void {
  if (isChatOpen()) folded = null;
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
  folded = null;
  bothPages = safeGetItem(BOTH_PAGES_KEY) === 'true';
  onePage = false;
  page = 'right';
}
