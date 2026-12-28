<script lang="ts">
  /**
   * AppShell — the 3-pane layout shell: sidebar (left) + main area (center)
   * + chat panel (right, conditional). Sits inside App.svelte once the
   * app is initialized. AppRouter handles the view dispatch inside the
   * main area.
   *
   * Responsibilities (extracted from App.svelte in §49):
   *   - Sidebar collapse/expand + resize handle
   *   - Chat panel resize handle
   *   - Sidebar nav buttons (graph + trash)
   *   - Mounts the chat panel + graph overlay
   *
   * NOT responsible for:
   *   - View dispatch (AppRouter)
   *   - Active tab tracking (tabs.svelte.ts store)
   *   - Auth gating (App.svelte)
   */
  import { onMount, tick, untrack } from 'svelte';
  import FileTree from '@components/FileTree.svelte';
  import TagsPanel from '@components/TagsPanel.svelte';
  import TabBar from '@components/TabBar.svelte';
  import AiChatPanel from '@components/AiChatPanel.svelte';
  import AppRouter from '@components/AppRouter.svelte';
  import KeyboardHelp from '@components/KeyboardHelp.svelte';
  import Waypoints from 'lucide-svelte/icons/waypoints';
  import Sun from 'lucide-svelte/icons/sun';
  import BookOpen from 'lucide-svelte/icons/book-open';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import FileText from 'lucide-svelte/icons/file-text';
  import Settings from 'lucide-svelte/icons/settings';
  import ChevronsLeft from 'lucide-svelte/icons/chevrons-left';
  import Menu from 'lucide-svelte/icons/menu';
  import {
    getSidebarWidth,
    setSidebarWidth,
    getMinWidth as getSidebarMinWidth,
    getMaxWidth as getSidebarMaxWidth,
  } from '@stores/sidebarWidth.svelte';
  import {
    getChatPanelWidth,
    setChatPanelWidth,
    getChatPanelMinWidth,
    getChatPanelMaxWidth,
  } from '@stores/chatPanelWidth.svelte';
  import { expandSidebar, isSidebarCollapsed, toggleSidebar } from '@stores/sidebar.svelte';
  import {
    initCompactLayout,
    isCompactLayout,
    isDrawerOpen,
    openDrawer,
    closeDrawer,
    toggleNavigation,
  } from '@stores/compactLayout.svelte';
  import {
    getActiveTab,
    getOpenTabs,
    openTab,
    closeTab,
    tabKind,
    TAB_TRASH,
    TAB_TODAY,
    TAB_JOURNAL,
  } from '@stores/tabs.svelte';
  import { openGraph } from '@stores/globalGraph.svelte';
  import { expandPath } from '@stores/fileTree.svelte';
  import { focusNote } from '@stores/noteOutline.svelte';
  import { getWorkspaces } from '@stores/workspaceStore.svelte';
  import { getIsOpen as isChatOpen } from '@stores/aiChatPanel.svelte';
  import { isOverviewNotePath } from '@utils/overviewNote';
  import { useResize } from '@hooks/useResize';
  import { installKeyboardShortcuts } from '@hooks/useKeyboardShortcuts';
  import {
    getIsOpen as isSearchOpen,
    openSearch,
    closeSearch,
  } from '@stores/search.svelte';
  import { isFocusMode, exitFocusMode } from '@stores/focusMode.svelte';
  import { toggleCommandPalette } from '@stores/commands.svelte';
  import { toggleSwitcher as toggleQuickSwitcher } from '@stores/quickSwitcher.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import FocusIcon from 'lucide-svelte/icons/focus';

  let sidebarWidth = $derived(getSidebarWidth());
  let sidebarCollapsed = $derived(isSidebarCollapsed());
  let chatPanelWidth = $derived(getChatPanelWidth());
  let activeTab = $derived(getActiveTab());
  let activeTabKind = $derived(activeTab ? tabKind(activeTab) : null);
  let focused = $derived(isFocusMode());
  // Phone width: the sidebar is a slide-over drawer (see compactLayout store).
  let compact = $derived(isCompactLayout());
  let drawerOpen = $derived(isDrawerOpen());
  // Wide layout: the sidebar column is hidden when collapsed by the user or
  // in focus mode. (Compact layout ignores this and uses the drawer.)
  let sidebarHidden = $derived(sidebarCollapsed || focused);

  onMount(() => initCompactLayout());

  // Opening something from the drawer (a note, a database, trash…) should
  // reveal it: close the drawer whenever the active tab changes. Except a
  // folder's overview note: tapping a folder in the tree both expands it and
  // opens its overview, and closing then would make it impossible to drill
  // into folders on a phone.
  $effect(() => {
    const tab = activeTab;
    untrack(() => {
      if (tab && isOverviewNotePath(tab)) return;
      closeDrawer();
    });
  });

  /** Run a drawer nav action, closing the drawer first so the result
   *  (a modal, the graph overlay) isn't covered by it. */
  function fromDrawer(action: () => void): () => void {
    return () => {
      closeDrawer();
      action();
    };
  }

  const sidebarResize = useResize({
    direction: 1,
    getWidth: getSidebarWidth,
    setWidth: setSidebarWidth,
    setResizing: (v: boolean) => (sidebarIsResizing = v),
  });
  let sidebarIsResizing = $state(false);

  const chatResize = useResize({
    direction: -1,
    getWidth: getChatPanelWidth,
    setWidth: setChatPanelWidth,
    setResizing: (v: boolean) => (chatIsResizing = v),
  });
  let chatIsResizing = $state(false);

  /** Click handler for the trash/note toggle button. Three branches:
   *  1. Active tab is a note → do nothing (already in notes view).
   *  2. Active tab is the trash → switch to most recent note tab.
   *  3. Otherwise (databases / whiteboards / diagrams) → open trash.
   */
  function handleTrashClick(): void {
    const active = getActiveTab();
    if (active && tabKind(active) === 'trash') {
      // Find the most recent note tab to switch back to. If there are
      // none, just close the trash tab and let the empty state show.
      const tabs = getOpenTabs();
      const noteTab = [...tabs].reverse().find((t) => tabKind(t) === 'note');
      if (noteTab) {
        openTab(noteTab);
      } else {
        closeTab(TAB_TRASH);
      }
      return;
    }
    openTab(TAB_TRASH);
  }

  let sidebar: HTMLElement | null = $state(null);
  let content: HTMLElement | null = $state(null);

  /** To the open page, where the cursor was. */
  async function focusPage(): Promise<void> {
    closeDrawer();
    await tick();
    if (!focusNote()) content?.focus({ preventScroll: true });
  }

  /** From the page to its line in the file tree, and back. */
  async function toggleTree(): Promise<void> {
    if (document.querySelector('.modal-overlay, [role="dialog"], .cp-overlay')) return;
    if (document.activeElement?.closest('.app-sidebar [role="tree"]')) return focusPage();
    if (compact) openDrawer();
    else {
      exitFocusMode();
      expandSidebar();
    }
    const folders = (activeTab && !activeTab.startsWith('__') ? activeTab : '').split('/').slice(0, -1);
    folders.forEach((_, i) => expandPath(folders.slice(0, i + 1).join('/')));
    await tick();
    const line = sidebar?.querySelector<HTMLElement>('.tree-node.selected > .node-row .name-btn')
      ?? sidebar?.querySelector<HTMLElement>('[role="tree"] .name-btn');
    line?.focus();
  }

  /** Show or hide the sidebar. The cursor doesn't stay in a hidden one. */
  function toggleNav(): void {
    const inside = !!sidebar?.contains(document.activeElement);
    toggleNavigation();
    if (inside && (compact ? !isDrawerOpen() : isSidebarCollapsed())) void focusPage();
  }

  // Register global keyboard shortcuts: Ctrl+K toggles search, Ctrl+\
  // toggles the sidebar. Cleanup happens in onMount's return.
  onMount(() =>
    installKeyboardShortcuts({
      isSearchOpen,
      openSearch,
      closeSearch,
      // ⌘\: the drawer on phone width, the persisted sidebar otherwise.
      toggleSidebar: toggleNav,
      toggleList: () => void toggleTree(),
      toggleCommandPalette,
      toggleQuickSwitcher,
    }),
  );

  // Focus mode: Escape OR ⌘⏎ exits when no modal/editor element is
  // consuming the key first. We don't preventDefault so the editor's own
  // Escape handling (blur a popover, close a menu, etc.) still gets a turn.
  onMount(() => {
    function handleExit(e: KeyboardEvent): void {
      if (!isFocusMode()) return;
      const isEscape = e.key === 'Escape';
      const isCmdEnter = (e.metaKey || e.ctrlKey) && e.key === 'Enter';
      if (!isEscape && !isCmdEnter) return;
      const isModalOpen = document.querySelector(
        '.modal-overlay, .context-menu-overlay, [role="dialog"]',
      );
      if (isModalOpen) return;
      e.preventDefault();
      exitFocusMode();
    }
    window.addEventListener('keydown', handleExit);
    return () => window.removeEventListener('keydown', handleExit);
  });

  // Escape closes the compact-layout drawer.
  onMount(() => {
    function handleDrawerEscape(e: KeyboardEvent): void {
      if (e.key === 'Escape' && isDrawerOpen()) closeDrawer();
    }
    window.addEventListener('keydown', handleDrawerEscape);
    return () => window.removeEventListener('keydown', handleDrawerEscape);
  });
</script>

<div class="app-layout" class:focus-mode={focused} class:compact>
  {#if compact && drawerOpen}
    <button
      class="app-drawer-scrim"
      onclick={closeDrawer}
      aria-label="Close navigation"
      tabindex="-1"
    ></button>
  {/if}
  <aside
    bind:this={sidebar}
    class="app-sidebar"
    class:collapsed={!compact && sidebarHidden}
    class:drawer={compact}
    class:drawer-open={compact && drawerOpen}
    inert={compact ? !drawerOpen : sidebarHidden}
    style={compact
      ? undefined
      : `width: ${sidebarHidden ? 0 : sidebarWidth}px; min-width: ${sidebarHidden ? 0 : getSidebarMinWidth()}px; max-width: ${sidebarHidden ? 0 : getSidebarMaxWidth()}px;`}
  >
    <div class="app-sidebar-inner">
      <div class="app-sidebar-header">
        <div class="app-sidebar-masthead">
          <span class="app-sidebar-title">h<b>Notes</b></span>
        </div>
        <button
          class="app-sidebar-collapse-btn"
          onclick={compact ? closeDrawer : toggleSidebar}
          title={compact ? 'Close navigation' : 'Collapse sidebar (Ctrl+\\)'}
          aria-label={compact ? 'Close navigation' : 'Collapse sidebar'}
        >
          <ChevronsLeft size={16} strokeWidth={1.75} />
        </button>
      </div>
      <div class="app-sidebar-top">
        <FileTree onLeave={() => void focusPage()} />
        <TagsPanel />
      </div>
      <div class="app-sidebar-bottom">
        <button
          class="app-nav-btn"
          class:active={activeTabKind === 'today'}
          onclick={fromDrawer(() => openTab(TAB_TODAY))}
          disabled={getWorkspaces().length === 0}
          title="Open Today"
          aria-label="Open Today"
        >
          <Sun size={15} strokeWidth={1.75} /> Today
        </button>
        <button
          class="app-nav-btn"
          class:active={activeTabKind === 'journal'}
          onclick={fromDrawer(() => openTab(TAB_JOURNAL))}
          disabled={getWorkspaces().length === 0}
          title="Open the journal: daily notes by date"
          aria-label="Open Journal"
        >
          <BookOpen size={15} strokeWidth={1.75} /> Journal
        </button>
        <button
          class="app-nav-btn"
          onclick={fromDrawer(openGraph)}
          disabled={getWorkspaces().length === 0}
          title="Open global graph"
          aria-label="Open global graph"
        >
          <Waypoints size={15} strokeWidth={1.75} /> Graph
        </button>
        <button
          class="app-nav-btn"
          onclick={fromDrawer(() => requestOpenSettings())}
          title="Open settings"
          aria-label="Open settings"
        >
          <Settings size={15} strokeWidth={1.75} /> Settings
        </button>
        <button
          class="app-nav-btn"
          class:active={activeTabKind === 'trash'}
          onclick={handleTrashClick}
          title={activeTabKind === 'trash' ? 'Back to notes' : 'Open trash'}
          aria-label={activeTabKind === 'trash' ? 'Back to notes' : 'Open trash'}
        >
          {#if activeTabKind === 'trash'}
            <FileText size={15} strokeWidth={1.75} /> Notes
          {:else}
            <Trash2 size={15} strokeWidth={1.75} /> Trash
          {/if}
        </button>
      </div>
    </div>
  </aside>
  {#if compact}
    <!-- Drawer mode: no resize handle or collapsed strip; the ☰ button in
         the tab row opens it. -->
  {:else if !sidebarHidden}
    <div
      class="app-resize-handle"
      class:active={sidebarIsResizing}
      role="separator"
      aria-orientation="vertical"
      onmousedown={sidebarResize.startResize}
    ></div>
  {:else if !focused}
    <div class="app-sidebar-collapsed-strip">
      <button
        class="app-sidebar-expand-btn"
        onclick={toggleSidebar}
        title="Expand sidebar (Ctrl+\)"
        aria-label="Expand sidebar">≫</button
      >
    </div>
  {/if}
  <div class="app-main-area">
    {#if !focused}
      <div class="app-tabrow">
        {#if compact}
          <button
            class="app-drawer-btn"
            onclick={openDrawer}
            title="Open navigation"
            aria-label="Open navigation"
            aria-expanded={drawerOpen}
          >
            <Menu size={18} strokeWidth={1.75} />
          </button>
        {/if}
        <TabBar />
      </div>
    {/if}
    <main class="app-content" bind:this={content} tabindex="-1">
      <AppRouter />
    </main>
  </div>
  {#if isChatOpen()}
    {#if !compact}
    <div
      class="app-resize-handle app-chat-resize-handle"
      class:active={chatIsResizing}
      role="separator"
      aria-orientation="vertical"
      onmousedown={chatResize.startResize}
    ></div>
    {/if}
    <!-- Compact layout: the chat panel covers the screen (theme.css). -->
    <aside
      class="app-chat-panel"
      style={compact
        ? undefined
        : `width: ${chatPanelWidth}px; min-width: ${getChatPanelMinWidth()}px; max-width: ${getChatPanelMaxWidth()}px;`}
    >
      <AiChatPanel />
    </aside>
  {/if}
</div>

<KeyboardHelp />

{#if focused}
  <!-- Almanac §14 .focusbar — top-right "Focus" (red) · "Exit" -->
  <div class="focusbar">
    <span class="focusbar-on">
      <FocusIcon size={14} strokeWidth={1.75} />
      Focus
    </span>
    <span class="focusbar-evr" aria-hidden="true"></span>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <span
      class="focusbar-exit"
      onclick={exitFocusMode}
      onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); exitFocusMode(); } }}
      role="button"
      tabindex="0"
      title="Exit focus mode (Esc or ⌘⏎)"
      aria-label="Exit focus mode"
    >
      Exit
    </span>
  </div>
  <!-- Almanac §14 .focusfoot — bottom-center mono word count + read time + shortcut -->
  <div class="focusfoot" aria-hidden="true">
    ⌘⏎ to exit · Esc to exit
  </div>
{/if}

<style>
  /* Almanac §14 .focusbar — top-right, ui small-caps, "Focus" in red. */
  .focusbar {
    position: fixed;
    top: 20px;
    right: 26px;
    display: flex;
    align-items: center;
    gap: 14px;
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
    z-index: var(--z-index-toast);
  }
  .focusbar-on {
    color: var(--color-interactive);
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .focusbar-evr {
    width: 1px;
    height: 14px;
    background: var(--color-border-primary);
  }
  .focusbar-exit {
    color: var(--color-text-secondary);
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: color 0.15s ease;
  }
  .focusbar-exit:hover {
    color: var(--color-text-primary);
  }

  /* Almanac §14 .focusfoot — bottom-center mono. */
  .focusfoot {
    position: fixed;
    bottom: 22px;
    left: 0;
    right: 0;
    text-align: center;
    font-family: var(--font-mono);
    font-size: 11px;
    letter-spacing: 0.06em;
    color: var(--color-text-tertiary);
    z-index: var(--z-index-toast);
    pointer-events: none;
  }
</style>
