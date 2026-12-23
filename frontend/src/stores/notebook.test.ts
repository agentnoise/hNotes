import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import {
  closeBeside,
  getBeside,
  getOpenRow,
  openBeside,
  getUnfolded,
  getUsedPages,
  rememberPage,
  toggleUnfolded,
  getLeaf,
  openLeaf,
  closeLeaf,
  toggleLeaf,
  dropLeafUnderChat,
  usesBothPages,
  setBothPages,
  isOnePage,
  getPage,
  turnTo,
  watchWindowSize,
  resetStore,
} from './notebook.svelte';
import {
  askChat,
  getIsOpen,
  openChatPanel,
  closeChatPanel,
  resetStore as resetChat,
  takePendingQuestion,
} from './aiChatPanel.svelte';

beforeEach(() => {
  localStorage.clear();
  resetChat();
  resetStore();
});
afterEach(() => vi.unstubAllGlobals());

describe('leaves', () => {
  it('has one open at a time, chat included', () => {
    openLeaf('contents');
    openLeaf('chat');
    expect(getLeaf()).toBe('chat');
    expect(getIsOpen()).toBe(true);
    openLeaf('contents');
    expect(getLeaf()).toBe('contents');
    expect(getIsOpen()).toBe(false);
  });
  it('folds away when toggled twice', () => {
    toggleLeaf('contents');
    toggleLeaf('contents');
    expect(getLeaf()).toBeNull();
    toggleLeaf('chat');
    closeLeaf();
    expect(getIsOpen()).toBe(false);
  });
  it('shows the page, not an older leaf, after chat opened from elsewhere is closed', () => {
    openLeaf('contents');
    openChatPanel();
    dropLeafUnderChat();
    closeChatPanel();
    expect(getLeaf()).toBeNull();
  });
});

describe('questions for the chat', () => {
  it('opens the chat and hands the question over once', () => {
    askChat('Why copper?');
    expect(getLeaf()).toBe('chat');
    expect(takePendingQuestion()).toBe('Why copper?');
    expect(takePendingQuestion()).toBeNull();
  });
});

describe('pages', () => {
  it('remembers on this device whether notes use both pages', () => {
    setBothPages(true);
    resetStore();
    expect(usesBothPages()).toBe(true);
  });
  it('follows the window, turning to the note when its size changes', () => {
    let changed: (e: { matches: boolean }) => void = () => {};
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: (_: string, fn: typeof changed) => (changed = fn),
      removeEventListener: vi.fn(),
    }));
    const stop = watchWindowSize();
    expect(isOnePage()).toBe(true);
    turnTo('left');
    changed({ matches: false });
    expect(isOnePage()).toBe(false);
    expect(getPage()).toBe('right');
    stop();
  });
});

describe('the left page', () => {
  beforeEach(() => resetStore());
  it('unfolds and folds up subfolders', () => {
    toggleUnfolded('A');
    toggleUnfolded('B');
    toggleUnfolded('A');
    expect(getUnfolded()).toEqual(['B']);
  });
  it('goes to a row or the folder beside a wide view, in place of a leaf', () => {
    openLeaf('contents');
    openBeside({ show: 'row', id: 'r1' });
    expect(getLeaf()).toBeNull();
    expect(getOpenRow()).toBe('r1');
    openBeside({ show: 'folder' });
    expect(getOpenRow()).toBeNull();
    closeBeside();
    expect(getBeside()).toBeNull();
  });
  it('remembers pages by when they were last shown', () => {
    for (const page of ['a', 'b', 'c', 'a']) rememberPage(page);
    expect(getUsedPages()).toEqual(['a', 'c', 'b']);
  });
});
