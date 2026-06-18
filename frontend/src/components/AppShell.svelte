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
   *   - Sidebar nav buttons (mindmap + trash)
   *   - Mounts the chat panel + mindmap overlay
   *
   * NOT responsible for:
   *   - View dispatch (AppRouter)
   *   - Active tab tracking (tabs.svelte.ts store)
   *   - Auth gating (App.svelte)
   */
  import { onMount } from 'svelte';
  import FileTree from '@components/FileTree.svelte';
  import TagsPanel from '@components/TagsPanel.svelte';
  import TabBar from '@components/TabBar.svelte';
  import AiChatPanel from '@components/AiChatPanel.svelte';
  import AppRouter from '@components/AppRouter.svelte';
  import Brain from 'lucide-svelte/icons/brain';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import FileText from 'lucide-svelte/icons/file-text';
  import ChevronsLeft from 'lucide-svelte/icons/chevrons-left';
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
  import { isSidebarCollapsed, toggleSidebar } from '@stores/sidebar.svelte';
  import {
    getActiveTab,
    getOpenTabs,
    openTab,
    closeTab,
    tabKind,
    TAB_TRASH,
  } from '@stores/tabs.svelte';
  import { openMindmap } from '@stores/mindmap.svelte';
  import { getWorkspaces } from '@stores/workspaceStore.svelte';
  import { getIsOpen as isChatOpen } from '@stores/aiChatPanel.svelte';
  import { useResize } from '@hooks/useResize';
  import { installKeyboardShortcuts } from '@hooks/useKeyboardShortcuts';
  import {
    getIsOpen as isSearchOpen,
    openSearch,
    closeSearch,
  } from '@stores/search.svelte';

  let sidebarWidth = $derived(getSidebarWidth());
  let sidebarCollapsed = $derived(isSidebarCollapsed());
  let chatPanelWidth = $derived(getChatPanelWidth());
  let activeTab = $derived(getActiveTab());
  let activeTabKind = $derived(activeTab ? tabKind(activeTab) : null);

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
    if (active && tabKind(active) === 'note') {
      return;
    }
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

  // Register global keyboard shortcuts: Ctrl+K toggles search, Ctrl+B
  // toggles the sidebar. Cleanup happens in onMount's return.
  onMount(() =>
    installKeyboardShortcuts({
      isSearchOpen,
      openSearch,
      closeSearch,
      toggleSidebar,
    }),
  );
</script>

<div class="app-layout">
  <aside
    class="app-sidebar"
    class:collapsed={sidebarCollapsed}
    style="width: {sidebarCollapsed
      ? 0
      : sidebarWidth}px; min-width: {sidebarCollapsed ? 0 : getSidebarMinWidth()}px; max-width: {sidebarCollapsed ? 0 : getSidebarMaxWidth()}px;"
  >
    <div class="app-sidebar-inner">
      <div class="app-sidebar-header">
        <span class="app-sidebar-title">hnotes</span>
        <button
          class="app-sidebar-collapse-btn"
          onclick={toggleSidebar}
          title="Collapse sidebar (Ctrl+B)"
          aria-label="Collapse sidebar"
        >
          <ChevronsLeft size={16} strokeWidth={1.75} />
        </button>
      </div>
      <div class="app-sidebar-top">
        <FileTree />
        <TagsPanel />
      </div>
      <div class="app-sidebar-bottom">
        <button
          class="app-nav-btn"
          onclick={openMindmap}
          disabled={getWorkspaces().length === 0}
          title="Open workspace mindmap"
          aria-label="Open workspace mindmap"
        >
          <Brain size={15} strokeWidth={1.75} /> Mindmap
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
  {#if !sidebarCollapsed}
    <div
      class="app-resize-handle"
      class:active={sidebarIsResizing}
      role="separator"
      aria-orientation="vertical"
      onmousedown={sidebarResize.startResize}
    ></div>
  {:else}
    <div class="app-sidebar-collapsed-strip">
      <button
        class="app-sidebar-expand-btn"
        onclick={toggleSidebar}
        title="Expand sidebar (Ctrl+B)"
        aria-label="Expand sidebar">≫</button
      >
    </div>
  {/if}
  <div class="app-main-area">
    <TabBar />
    <main class="app-content">
      <AppRouter />
    </main>
  </div>
  {#if isChatOpen()}
    <div
      class="app-resize-handle app-chat-resize-handle"
      class:active={chatIsResizing}
      role="separator"
      aria-orientation="vertical"
      onmousedown={chatResize.startResize}
    ></div>
    <aside
      class="app-chat-panel"
      style="width: {chatPanelWidth}px; min-width: {getChatPanelMinWidth()}px; max-width: {getChatPanelMaxWidth()}px;"
    >
      <AiChatPanel />
    </aside>
  {/if}
</div>
