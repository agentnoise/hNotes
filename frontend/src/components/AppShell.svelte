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
  import GitFork from 'lucide-svelte/icons/git-fork';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import FileText from 'lucide-svelte/icons/file-text';
  import Settings from 'lucide-svelte/icons/settings';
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
  import { isFocusMode, exitFocusMode } from '@stores/focusMode.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import FocusIcon from 'lucide-svelte/icons/focus';

  let sidebarWidth = $derived(getSidebarWidth());
  let sidebarCollapsed = $derived(isSidebarCollapsed());
  let chatPanelWidth = $derived(getChatPanelWidth());
  let activeTab = $derived(getActiveTab());
  let activeTabKind = $derived(activeTab ? tabKind(activeTab) : null);
  let focused = $derived(isFocusMode());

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

  // Focus mode: Escape exits when no modal/editor element is consuming
  // Escape first. We don't preventDefault so the editor's own Escape
  // handling (blur a popover, close a menu, etc.) still gets a turn.
  onMount(() => {
    function handleEscape(e: KeyboardEvent): void {
      if (e.key !== 'Escape') return;
      if (!isFocusMode()) return;
      const isModalOpen = document.querySelector(
        '.modal-overlay, .context-menu-overlay, [role="dialog"]',
      );
      if (isModalOpen) return;
      exitFocusMode();
    }
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  });
</script>

<div class="app-layout" class:focus-mode={focused}>
  <aside
    class="app-sidebar"
    class:collapsed={sidebarCollapsed || focused}
    style="width: {sidebarCollapsed || focused
      ? 0
      : sidebarWidth}px; min-width: {sidebarCollapsed || focused ? 0 : getSidebarMinWidth()}px; max-width: {sidebarCollapsed || focused ? 0 : getSidebarMaxWidth()}px;"
  >
    <div class="app-sidebar-inner">
      <div class="app-sidebar-header">
        <div class="app-sidebar-masthead">
          <span class="app-sidebar-title">h<b>Notes</b></span>
          <span class="app-sidebar-tag">A Field Notebook</span>
        </div>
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
          <GitFork size={15} strokeWidth={1.75} /> Mindmap
        </button>
        <button
          class="app-nav-btn"
          onclick={() => requestOpenSettings()}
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
  {#if !sidebarCollapsed && !focused}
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
        title="Expand sidebar (Ctrl+B)"
        aria-label="Expand sidebar">≫</button
      >
    </div>
  {/if}
  <div class="app-main-area">
    {#if !focused}
      <TabBar />
    {/if}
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

{#if focused}
  <button
    type="button"
    class="focus-exit"
    onclick={exitFocusMode}
    title="Exit focus mode (Esc)"
    aria-label="Exit focus mode"
  >
    <FocusIcon size={14} strokeWidth={1.75} />
  </button>
{/if}

<style>
  .focus-exit {
    position: fixed;
    top: 14px;
    right: 14px;
    width: 30px;
    height: 30px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--color-surface-secondary);
    color: var(--color-text-tertiary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    z-index: var(--z-index-toast);
    opacity: 0.5;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .focus-exit:hover {
    opacity: 1;
    color: var(--color-text-primary);
  }
</style>
