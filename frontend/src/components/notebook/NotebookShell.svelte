<script lang="ts">
  /**
   * NotebookShell — the frame of the Notebook layout: an open book with tabs
   * down its edge. The left page is the folder, the right page is whatever
   * AppRouter shows. Today, Contents and Chat fold over the left page. A
   * narrow window shows one page at a time, with strips for tabs and a bar at
   * the bottom. The counterpart of AppShell (Classic).
   */
  import { onMount, tick, untrack } from 'svelte';
  import AppRouter from '@components/AppRouter.svelte';
  import FileTree from '@components/FileTree.svelte';
  import TagsPanel from '@components/TagsPanel.svelte';
  import TodayView from '@components/TodayView.svelte';
  import AiChatPanel from '@components/AiChatPanel.svelte';
  import BookLeaf from '@components/notebook/BookLeaf.svelte';
  import ArrangeFolders from '@components/notebook/ArrangeFolders.svelte';
  import FolderPage from '@components/notebook/FolderPage.svelte';
  import FindBar from '@components/notebook/FindBar.svelte';
  import {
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
  } from '@stores/notebook.svelte';
  import { getActiveTab, openTab, tabKind, TAB_JOURNAL, TAB_TODAY, TAB_TRASH } from '@stores/tabs.svelte';
  import { getTree, refreshTree, ensureOverviewNote, expandPath } from '@stores/fileTree.svelte';
  import { getFolderTabs } from '@stores/folderSettings.svelte';
  import { getDailyNotePath } from '@stores/dailyNote.svelte';
  import { getActiveWorkspaceId, getWorkspaces } from '@stores/workspaceStore.svelte';
  import { getIsConfigured, loadConfig } from '@stores/aiConfig.svelte';
  import { openGraph } from '@stores/globalGraph.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { isFocusMode, exitFocusMode } from '@stores/focusMode.svelte';
  import { toggleCommandPalette } from '@stores/commands.svelte';
  import { toggleSwitcher } from '@stores/quickSwitcher.svelte';
  import { getIsOpen as isSearchOpen, openSearch, closeSearch } from '@stores/search.svelte';
  import { installKeyboardShortcuts } from '@hooks/useKeyboardShortcuts';
  import { isOverviewNotePath } from '@utils/overviewNote';
  import { folderColor, folderOfTab, opensAcross, pageName, pagePlace, tabFolders, tabOf } from '@utils/notebookPages';
  import type { FileNode } from '@app-types/index';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import List from 'lucide-svelte/icons/list';
  import Sun from 'lucide-svelte/icons/sun';
  import Search from 'lucide-svelte/icons/search';
  import MessageCircle from 'lucide-svelte/icons/message-circle';

  /** More tabs than this don't fit the edge; the rest are in Contents. */
  const MAX_FOLDER_TABS = 14;
  /** How far a finger has to travel sideways to turn the page. */
  const SWIPE_DISTANCE = 70;

  const active = $derived(getActiveTab());
  const kind = $derived(active ? tabKind(active) : null);
  const folder = $derived(folderOfTab(active));
  const leaf = $derived(getLeaf());
  const onePage = $derived(isOnePage());
  const across = $derived(opensAcross(active));
  const ready = $derived(getWorkspaces().length > 0);
  const folders = $derived(tabFolders(getTree(), getFolderTabs()).slice(0, MAX_FOLDER_TABS));
  const tab = $derived(tabOf(folders, folder));
  const place = $derived(pagePlace(getTree(), active));
  const color = $derived(folderColor(getTree(), folder));

  /** Whether the folder is on the left page: not while a page uses both, and
   *  on a one-page window only when turned to. */
  const folderShown = $derived(onePage ? getPage() === 'left' : !(across || usesBothPages()));
  const leftShown = $derived(folderShown || leaf !== null);

  let findOpen = $state(false);
  /** Contents shows the arranging tools in place of the file tree. */
  let arranging = $state(false);

  onMount(() => {
    void refreshTree();
    void loadConfig();
    return watchWindowSize();
  });

  onMount(() =>
    installKeyboardShortcuts({
      isSearchOpen,
      openSearch,
      closeSearch,
      toggleSidebar: () => toggleLeaf('contents'),
      toggleCommandPalette,
      toggleQuickSwitcher: toggleSwitcher,
    }),
  );

  $effect(() => dropLeafUnderChat());

  // Focus mode is Classic's; here the same command gives the note both pages.
  $effect(() => {
    if (!isFocusMode()) return;
    untrack(() => {
      exitFocusMode();
      setBothPages(!usesBothPages());
    });
  });

  // Contents opens where you are.
  $effect(() => {
    if (leaf !== 'contents') {
      arranging = false;
      return;
    }
    untrack(() => {
      const parts = folder.split('/');
      if (folder) parts.forEach((_, i) => expandPath(parts.slice(0, i + 1).join('/')));
      void tick().then(() =>
        document.querySelector('.leaf .tree-content .selected')?.scrollIntoView({ block: 'nearest' }),
      );
    });
  });

  // Something was opened. A one-page window turns to it, except for a
  // folder's own page: a folder is chosen to see what's in it. Today is
  // never shown on both pages at once.
  $effect(() => {
    const tab = active;
    untrack(() => {
      if (tab === TAB_TODAY && getLeaf() === 'today') closeLeaf();
      if (!isOnePage() || !tab || isOverviewNotePath(tab)) return;
      closeLeaf();
      turnTo('right');
    });
  });

  function showToday(): void {
    if (active === TAB_TODAY) {
      closeLeaf();
      turnTo('right');
      return;
    }
    toggleLeaf('today');
  }

  function openFolder(node: FileNode): void {
    closeLeaf();
    turnTo('left');
    void ensureOverviewNote(node, { preview: true });
  }

  function openPage(tab: string): void {
    openTab(tab, { preview: true });
    // Chosen again while it was already open: the effect above won't run.
    if (onePage) {
      closeLeaf();
      turnTo('right');
    }
  }

  function turnPage(path: string | null): void {
    if (path) openTab(path, { preview: true });
  }

  /** Settings and the index are windows of their own for now. */
  function openWindow(open: () => void): void {
    if (onePage) closeLeaf();
    open();
  }

  onMount(() => {
    function onKeydown(e: KeyboardEvent): void {
      if (e.key !== 'Escape' || e.defaultPrevented || getLeaf() === null) return;
      if (document.querySelector('.modal-overlay, .context-menu-overlay, .click-overlay, [role="dialog"]')) return;
      closeLeaf();
    }
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  });

  // --- Turning the page with a finger (one-page windows) ---

  let touch: { x: number; y: number } | null = null;

  /** Whether the touch belongs to something that scrolls or draws sideways. */
  function ownsSideways(target: EventTarget | null): boolean {
    for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
      if (el.classList.contains('nb-book')) return false;
      if (el.matches('canvas, input, textarea, select, iframe')) return true;
      if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
  }

  function onTouchStart(e: TouchEvent): void {
    const single = onePage && e.touches.length === 1 && !(across && getPage() === 'right');
    touch = single && !ownsSideways(e.target) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }

  function onTouchEnd(e: TouchEvent): void {
    const from = touch;
    touch = null;
    if (!from || e.changedTouches.length !== 1) return;
    if (window.getSelection()?.isCollapsed === false) return;
    const dx = e.changedTouches[0].clientX - from.x;
    const dy = e.changedTouches[0].clientY - from.y;
    if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * 2) return;
    if (dx > 0 && leaf === null) turnTo('left');
    else if (dx < 0 && leaf !== null) closeLeaf();
    else if (dx < 0) turnTo('right');
  }
</script>

{#snippet edgeTab(label: string, background: string, on: boolean, onclick: () => void, extra: string)}
  <button
    type="button"
    class="tab {extra}"
    class:tab--on={on}
    style:--tab-bg={background}
    aria-pressed={on}
    title={label}
    disabled={!ready && extra !== 'tab--settings'}
    {onclick}
  >
    <span class="tab__label">{label}</span>
  </button>
{/snippet}

<div class="nb" class:nb--one={onePage}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="nb-book" ontouchstart={onTouchStart} ontouchend={onTouchEnd} ontouchcancel={() => (touch = null)}>
    <!-- Always there, so a leaf can fold in and out of it. -->
    <div class="nb-left" class:nb-left--shown={leftShown}>
      {#if folderShown}
        <div class="nb-under" inert={leaf !== null}>
          <FolderPage {folder} {active} onOpenPage={() => turnTo('right')} />
        </div>
      {/if}
      {#if leaf === 'contents'}
        <BookLeaf label={arranging ? 'Arrange folders' : 'Contents'}>
          {#if arranging}
            <ArrangeFolders />
          {:else}
            <div class="nb-contents">
              <FileTree showSearch={false} />
              <TagsPanel />
            </div>
          {/if}
          <div class="nb-more">
            <button type="button" aria-pressed={arranging} onclick={() => (arranging = !arranging)} disabled={!ready}>
              {arranging ? 'Done' : 'Arrange'}
            </button>
            <button type="button" onclick={() => openPage(TAB_JOURNAL)} disabled={!ready}>Days of the journal</button>
            <button type="button" onclick={() => openPage(TAB_TRASH)} disabled={!ready}>Trash</button>
            {#if onePage}
              <button type="button" onclick={() => openWindow(openGraph)} disabled={!ready}>Index</button>
              <button type="button" onclick={() => openWindow(requestOpenSettings)}>Settings</button>
            {/if}
          </div>
        </BookLeaf>
      {:else if leaf === 'today'}
        <BookLeaf label="Today">
          {#key getActiveWorkspaceId()}
            <TodayView noteOpenBeside={active === getDailyNotePath()} />
          {/key}
        </BookLeaf>
      {:else if leaf === 'chat'}
        <BookLeaf label="Chat" bare={getIsConfigured()}>
          <AiChatPanel />
        </BookLeaf>
      {/if}
    </div>

    <div class="nb-right" class:nb-right--seam={leftShown && !onePage} inert={onePage && leftShown}>
      <div class="nb-head">
        {#if onePage}
          <button type="button" class="nb-back" onclick={() => turnTo('left')}>
            <ChevronLeft size={18} strokeWidth={2.4} aria-hidden="true" />
            <span class="nb-chip" style:background="var(--nb-tab-{color})"></span>
            {folder ? pageName(`${folder}.md`) : 'Folders'}
          </button>
        {:else}
          <button type="button" class="nb-link" onclick={() => openLeaf('contents')} title="Show where this is in Contents">
            {folder ? folder.split('/').join(', ') : 'Contents'}
          </button>
          {#if !across}
            <button type="button" class="nb-link" aria-pressed={usesBothPages()} onclick={() => setBothPages(!usesBothPages())}>
              {usesBothPages() ? 'Use one page' : 'Use both pages'}
            </button>
          {/if}
        {/if}
      </div>
      <main class="app-content nb-page">
        <AppRouter />
      </main>
      {#if kind === 'note' && place && !onePage}
        <nav class="nb-foot" aria-label="Pages in this folder">
          <button type="button" class="nb-link" disabled={!place.previous} onclick={() => turnPage(place.previous)}>Previous page</button>
          <span>{place.number ? `${place.number} of ${place.total}` : place.total === 1 ? '1 page' : `${place.total} pages`}</span>
          <button type="button" class="nb-link" disabled={!place.next} onclick={() => turnPage(place.next)}>Next page</button>
        </nav>
      {/if}
    </div>
  </div>

  <nav class="nb-tabs" aria-label="Notebook tabs">
    {#if !onePage}
      {@render edgeTab('Today', 'var(--nb-today)', leaf === 'today' || active === TAB_TODAY, showToday, 'tab--today')}
      {@render edgeTab('Contents', 'var(--nb-tab-plain)', leaf === 'contents', () => toggleLeaf('contents'), 'tab--plain')}
      <span class="nb-gap"></span>
    {/if}
    {#each folders as f (f.path)}
      {@render edgeTab(f.name, `var(--nb-tab-${folderColor(getTree(), f.path)})`, tab === f.path, () => openFolder(f), 'tab--folder')}
    {/each}
    {#if !onePage}
      <span class="nb-fill"></span>
      {@render edgeTab('Index', 'var(--nb-tab-plain)', false, openGraph, 'tab--plain')}
      {@render edgeTab('Settings', 'var(--nb-tab-plain)', false, () => requestOpenSettings(), 'tab--plain tab--settings')}
    {/if}
  </nav>

  {#if onePage}
    {#if findOpen}
      <div class="nb-findsheet"><FindBar autofocus onDone={() => (findOpen = false)} /></div>
    {/if}
    <nav class="nb-bar" aria-label="Notebook">
      <button type="button" aria-pressed={leaf === 'contents'} onclick={() => toggleLeaf('contents')}>
        <List size={20} strokeWidth={2} aria-hidden="true" /> Contents
      </button>
      <button type="button" aria-pressed={leaf === 'today' || active === TAB_TODAY} onclick={showToday} disabled={!ready}>
        <Sun size={20} strokeWidth={2} aria-hidden="true" /> Today
      </button>
      <button type="button" aria-pressed={findOpen} onclick={() => (findOpen = !findOpen)} disabled={!ready}>
        <Search size={20} strokeWidth={2} aria-hidden="true" /> Find
      </button>
      <button type="button" aria-pressed={leaf === 'chat'} onclick={() => toggleLeaf('chat')}>
        <MessageCircle size={20} strokeWidth={2} aria-hidden="true" /> Chat
      </button>
    </nav>
  {:else}
    <div class="nb-bottom">
      <FindBar />
      <button type="button" class="nb-chat" aria-pressed={leaf === 'chat'} onclick={() => toggleLeaf('chat')}>
        {leaf === 'chat' ? 'Fold chat away' : 'Open chat'}
      </button>
    </div>
  {/if}
</div>

<style>
  .nb {
    box-sizing: border-box;
    display: grid;
    grid-template: minmax(0, 1fr) auto / minmax(0, 1fr) 132px;
    height: 100vh;
    height: 100dvh;
    padding: 20px 0 0 24px;
    overflow: hidden;
    background: var(--nb-cover);
    color: var(--color-text-primary);
    font-family: var(--font-ui);
    font-size: 16px;
    line-height: 1.4;
  }

  .nb :global(:focus-visible) {
    outline: 3px solid var(--nb-focus);
    outline-offset: 2px;
  }
  .nb :global(.ProseMirror:focus-visible),
  .nb :global(.leaf:focus-visible) {
    outline: none;
  }

  /* --- The book --- */

  .nb-book {
    position: relative;
    display: flex;
    min-width: 0;
    border-radius: 6px;
    background: var(--color-surface-primary);
    overflow: hidden;
  }

  .nb-left {
    position: relative;
    flex: 0 0 42%;
    max-width: 560px;
    min-width: 0;
    background: var(--color-surface-primary);
    overflow: hidden;
  }

  .nb-left:not(.nb-left--shown) {
    display: none;
  }

  .nb-under {
    position: absolute;
    inset: 0;
    background: var(--color-surface-primary);
  }

  .nb-right {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  /* The fold between the pages. */
  .nb-right--seam {
    box-shadow:
      inset 1px 0 0 var(--color-border-primary),
      inset 24px 0 24px -24px var(--nb-seam);
  }

  .nb-page {
    background: none;
  }

  .nb-head,
  .nb-foot {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 28px;
    color: var(--color-text-secondary);
    font-size: 15px;
  }

  .nb-foot {
    margin: 0 28px;
    padding: 10px 0 12px;
    border-top: 1px solid var(--color-border-primary);
  }

  .nb-link {
    min-width: 0;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font-size: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nb-link:hover:not(:disabled) {
    color: var(--color-text-primary);
  }

  .nb-link:disabled {
    visibility: hidden;
  }

  /* --- Contents --- */

  .nb-contents {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 0 12px;
  }

  .nb-more {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 12px 28px 20px;
    border-top: 1px solid var(--color-border-primary);
  }

  .nb-more button {
    padding: 7px 13px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  .nb-more button:hover {
    background: var(--color-surface-hover);
  }

  /* --- Tabs down the edge --- */

  .nb-tabs {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 20px 0;
    min-height: 0;
  }

  .tab {
    flex: 0 1 56px;
    min-height: 26px;
    width: 116px;
    padding: 0 14px;
    border: none;
    border-radius: 0 8px 8px 0;
    background: var(--tab-bg);
    color: var(--nb-on-tab);
    font-size: 16px;
    font-weight: 700;
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    transition: width 0.15s ease;
  }

  .tab:hover:not(:disabled) {
    width: 122px;
  }

  .tab--on,
  .tab--on:hover:not(:disabled) {
    width: 132px;
  }

  .tab--today {
    flex: 0 1 50px;
    color: var(--nb-on-today);
    font-weight: 800;
  }

  .tab--plain {
    flex: 0 1 42px;
    color: var(--color-text-primary);
  }

  .tab:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .tab__label {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nb-gap {
    flex: 0 1 10px;
  }

  .nb-fill {
    flex: 1 1 0;
  }

  /* --- Under the book --- */

  .nb-bottom {
    grid-column: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 14px 0 16px;
  }

  .nb-chat {
    height: 42px;
    padding: 0 16px;
    border: 1px solid var(--nb-on-cover);
    border-radius: 6px;
    background: none;
    color: var(--nb-on-cover);
    font-size: 16px;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }

  .nb-chat:hover {
    background: var(--nb-cover-hover);
  }

  /* --- One page at a time --- */

  .nb--one {
    grid-template: minmax(0, 1fr) auto / minmax(0, 1fr) 20px;
    padding: 8px 0 0;
  }

  .nb--one .nb-book {
    border-radius: 0 8px 8px 0;
  }

  .nb--one .nb-left {
    position: absolute;
    inset: 0;
    z-index: 2;
    max-width: none;
    background: none;
  }

  /* Kept while a leaf slides out of the way, letting touches through. */
  .nb--one .nb-left:not(.nb-left--shown) {
    display: block;
    pointer-events: none;
  }

  .nb--one .nb-head {
    padding: 0 12px;
  }

  .nb-back {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 46px;
    min-width: 0;
    padding: 0 8px;
    border: none;
    background: none;
    color: var(--color-text-primary);
    font-size: 17px;
    font-weight: 700;
    cursor: pointer;
  }

  .nb-chip {
    flex: none;
    width: 13px;
    height: 13px;
    border-radius: 3px;
  }

  .nb--one .nb-tabs {
    padding: 48px 0 0;
    gap: 6px;
  }

  /* Strips: the color says which folder, the name is for screen readers. */
  .nb--one .tab {
    flex: 0 1 64px;
    width: 15px;
    padding: 0;
  }

  .nb--one .tab--on {
    width: 20px;
  }

  .nb--one .tab__label {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
  }

  .nb-bar {
    grid-column: 1 / -1;
    display: flex;
    padding: 4px 8px max(6px, env(safe-area-inset-bottom));
  }

  .nb-bar button {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-height: 52px;
    border: none;
    border-radius: 8px;
    background: none;
    color: var(--nb-on-cover);
    font-size: 14.5px;
    font-weight: 700;
    cursor: pointer;
  }

  .nb-bar button[aria-pressed='true'] {
    background: var(--nb-cover-hover);
  }

  .nb-findsheet {
    grid-column: 1 / -1;
    padding: 12px 16px 6px;
  }

  .nb-findsheet :global(.find) {
    max-width: none;
  }

  .nb-findsheet :global(.find__label) {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
  }

  @media (prefers-reduced-motion: reduce) {
    .tab {
      transition: none;
    }
  }
</style>
